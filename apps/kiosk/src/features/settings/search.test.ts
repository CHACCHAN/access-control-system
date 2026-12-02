import { describe, expect, test } from "bun:test";
import type { SettingKey } from "@acs/contracts";
import { formSections } from "./schemaForm";
import { normalize, searchSettings } from "./search";

const nodes = new Map(formSections.flatMap((s) => s.fields.map((f) => [f.key, f.node] as const)));
const search = (query: string) =>
  searchSettings(query, (key: SettingKey) => nodes.get(key)).flatMap((hit) => hit.keys);

describe("searchSettings", () => {
  test("項目の名前でさがせる", () => {
    expect(search("API トークン")).toEqual(["upstream.apiToken"]);
  });

  test("まとまりの名前でもさがせる(まとまりの項目がすべて出る)", () => {
    expect(search("粒子")).toEqual([
      "appearance.particlesEnabled",
      "appearance.particleCount",
      "appearance.particleSpeed",
    ]);
  });

  test("キーでもさがせ、全角・半角や大文字・小文字の違いは無視する", () => {
    expect(search("ＧＥＳＴＵＲＥ.PALM")).toEqual(["gesture.palmScore"]);
  });

  test("空白で区切ると、すべての言葉が入っている項目だけ", () => {
    const both = search("カメラ 開き直す");
    expect(both).toContain("camera.retrySeconds");
    expect(both).not.toContain("appearance.cameraTreatment");
  });

  test("選択肢の名前でもさがせる", () => {
    expect(search("そのまま")).toContain("appearance.cameraTreatment");
  });

  test("空の言葉と見つからない言葉は空", () => {
    expect(search("  ")).toEqual([]);
    expect(search("存在しない言葉xyz")).toEqual([]);
  });
});

test("normalize", () => {
  expect(normalize(" Ａ b\tC ")).toBe("abc");
});
