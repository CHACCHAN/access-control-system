import { describe, expect, test } from "bun:test";
import {
  applyTemplate,
  checkTemplate,
  collectPlaceholders,
  extractRecords,
  extractValues,
} from "./json-template";

describe("applyTemplate", () => {
  test("{{key}} の位置を値で置き換える(配列やオブジェクトもそのまま入る)", () => {
    const body = applyTemplate('{"user":{"id":"{{username}}"},"v":"{{descriptor}}","fixed":"x"}', {
      username: "24g3102",
      descriptor: [0.1, 0.2],
    });
    expect(body).toEqual({ user: { id: "24g3102" }, v: [0.1, 0.2], fixed: "x" });
  });

  test("値がない {{key}} はそのまま残す", () => {
    expect(applyTemplate('{"a":"{{missing}}"}', {})).toEqual({ a: "{{missing}}" });
  });
});

describe("extractRecords", () => {
  test("入れ子の一覧から 1 件ごとの値と元の JSON を読む", () => {
    const template =
      '{"data":{"members":[{"id":"{{username}}","profile":{"fullName":"{{name}}"}}]}}';
    const payload = {
      data: { members: [{ id: "a", profile: { fullName: "A" }, extra: 1 }, { id: "b" }] },
    };
    const records = extractRecords(template, payload);
    expect(records.map((r) => r.values)).toEqual([
      { username: "a", name: "A" },
      { username: "b", name: undefined },
    ]);
    expect(records[0]?.raw).toEqual({ id: "a", profile: { fullName: "A" }, extra: 1 });
  });

  test("一覧の位置が配列でなければ、どこが違うかを言う", () => {
    expect(() => extractRecords('{"data":[{"id":"{{username}}"}]}', { data: {} })).toThrow(
      "応答の data が配列ではありません",
    );
    expect(() => extractRecords('[{"id":"{{username}}"}]', {})).toThrow("応答が配列ではありません");
  });
});

test("extractValues は 1 件分を読む", () => {
  expect(
    extractValues('{"userName":"{{username}}","newStatus":"{{status}}"}', {
      userName: "x",
      newStatus: "在室",
    }),
  ).toEqual({ username: "x", status: "在室" });
});

test("collectPlaceholders と checkTemplate", () => {
  expect(collectPlaceholders('[{"a":"{{x}}","b":{"c":"{{y}}","d":"{{x}}"}}]')).toEqual(["x", "y"]);
  expect(checkTemplate("{", [])).toBe("JSON として読めません");
  expect(checkTemplate('{"a":"{{x}}"}', ["x"], { list: true })).toBe(
    "一覧の配列([ ... ])が要ります",
  );
  expect(checkTemplate('[{"a":"{{x}}"}]', ["x", "y", "z"], { list: true })).toBe(
    "{{y}} {{z}} が要ります",
  );
  expect(checkTemplate('[{"a":"{{x}}"}]', ["x"], { list: true })).toBeNull();
});
