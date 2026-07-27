import { describe, expect, test } from "bun:test";
import { isDisplayableImageUrl, parseMembers } from "../src/entities/member/model";
import {
  collectPlaceholders,
  extractRecords,
  extractValues,
  validateResponseTemplate,
} from "../src/shared/lib/apiResponseTemplate";

const NESTED_TEMPLATE = JSON.stringify({
  data: {
    members: [
      {
        id: "{{username}}",
        profile: { fullName: "{{name}}" },
        state: "{{status}}",
        avatar: "{{iconUrl}}",
        team: "{{team}}",
      },
    ],
  },
});

describe("parseMembers", () => {
  test("有効なAPI応答をMemberへ変換する", () => {
    expect(
      parseMembers([
        { username: "alice", name: "Alice", status: "在室", descriptor: [0.1, 0.2] },
      ]),
    ).toEqual([
      {
        username: "alice",
        name: "Alice",
        status: "在室",
        descriptor: [0.1, 0.2],
        fields: {
          username: "alice",
          name: "Alice",
          status: "在室",
          iconUrl: undefined,
          descriptor: [0.1, 0.2],
        },
      },
    ]);
  });

  test("不正なstatusを描画層へ通さない", () => {
    expect(() => parseMembers([{ username: "alice", name: "Alice", status: "不明" }])).toThrow(
      "不正な status",
    );
  });

  test("非有限または非数値のdescriptorを拒否する", () => {
    expect(() =>
      parseMembers([{ username: "alice", name: "Alice", status: "在室", descriptor: ["0.1"] }]),
    ).toThrow("不正な descriptor");
    expect(() =>
      parseMembers([{ username: "alice", name: "Alice", status: "在室", descriptor: [NaN] }]),
    ).toThrow("不正な descriptor");
  });

  test("usernameの重複を拒否する", () => {
    expect(() =>
      parseMembers([
        { username: "alice", name: "Alice", status: "在室" },
        { username: "alice", name: "Alice2", status: "外出" },
      ]),
    ).toThrow("重複");
  });

  test("テンプレートで入れ子のレスポンスを読み替える", () => {
    const members = parseMembers(
      {
        data: {
          members: [
            {
              id: "alice",
              profile: { fullName: "Alice" },
              state: "在室",
              avatar: "https://e.test/a.png",
              team: "研究室A",
            },
          ],
        },
      },
      NESTED_TEMPLATE,
    );

    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({
      username: "alice",
      name: "Alice",
      status: "在室",
      iconUrl: "https://e.test/a.png",
    });
    // カードのスロット割当で選べるよう、独自の値も取り出しておく
    expect(members[0]!.fields.team).toBe("研究室A");
  });

  test("テンプレートの配列位置に配列が無ければ場所を示して失敗する", () => {
    expect(() => parseMembers({ data: {} }, NESTED_TEMPLATE)).toThrow("data.members");
  });

  test("表示できないアイコンURLは無視する(一覧全体は読める)", () => {
    const members = parseMembers([
      { username: "alice", name: "Alice", status: "在室", iconUrl: "javascript:alert(1)" },
    ]);
    expect(members[0]!.iconUrl).toBeUndefined();
  });
});

describe("extractRecords / extractValues", () => {
  test("テンプレートに書いていないキーは無視する", () => {
    const values = extractValues(JSON.stringify({ a: "{{x}}" }), { a: 1, b: 2 });
    expect(values).toEqual({ x: 1 });
  });

  test("実データが欠けていても例外にせず undefined を返す", () => {
    const values = extractValues(JSON.stringify({ a: { b: "{{x}}" } }), null);
    expect(values).toEqual({ x: undefined });
  });

  test("配列の位置が一覧本体になる", () => {
    const records = extractRecords(JSON.stringify([{ n: "{{name}}" }]), [{ n: "A" }, { n: "B" }]);
    expect(records).toEqual([{ name: "A" }, { name: "B" }]);
  });
});

describe("collectPlaceholders", () => {
  test("出現順・重複なしで集める", () => {
    expect(collectPlaceholders(NESTED_TEMPLATE)).toEqual([
      "username",
      "name",
      "status",
      "iconUrl",
      "team",
    ]);
  });

  test("不正なJSONでは空配列を返す(入力途中でも落ちない)", () => {
    expect(collectPlaceholders("{ broken")).toEqual([]);
  });
});

describe("validateResponseTemplate", () => {
  test("不正なJSON・配列なし・必須プレースホルダー不足を検出する", () => {
    expect(validateResponseTemplate("{ broken", [])).toBe("正しいJSONではありません");
    expect(validateResponseTemplate("{}", [], { requireList: true })).toContain("配列");
    expect(validateResponseTemplate(JSON.stringify([{ a: "{{username}}" }]), ["username", "status"]))
      .toContain("{{status}}");
  });

  test("条件を満たすテンプレートは null", () => {
    expect(
      validateResponseTemplate(
        JSON.stringify([{ a: "{{username}}", b: "{{name}}", c: "{{status}}" }]),
        ["username", "name", "status"],
        { requireList: true },
      ),
    ).toBeNull();
  });
});

describe("isDisplayableImageUrl", () => {
  test("http/https と data:image のみ許可する", () => {
    expect(isDisplayableImageUrl("https://example.com/a.png")).toBe(true);
    expect(isDisplayableImageUrl("data:image/png;base64,AAAA")).toBe(true);
  });

  test("スクリプト実行につながるスキームや空値を拒否する", () => {
    expect(isDisplayableImageUrl("javascript:alert(1)")).toBe(false);
    expect(isDisplayableImageUrl("file:///etc/passwd")).toBe(false);
    expect(isDisplayableImageUrl("")).toBe(false);
    expect(isDisplayableImageUrl(undefined)).toBe(false);
  });
});
