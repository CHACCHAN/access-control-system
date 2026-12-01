import { describe, expect, test } from "bun:test";
import { pageKeys, settingsLayout } from "./layout";
import { formSections } from "./schemaForm";

const allKeys = formSections.flatMap((section) => section.fields.map((field) => field.key));
const nodeOf = (key: string) =>
  formSections.flatMap((s) => s.fields).find((field) => field.key === key)?.node;

describe("設定画面の並べ方", () => {
  const placed = settingsLayout.flatMap((category) => category.pages.flatMap(pageKeys));

  test("すべての設定項目を、ちょうど 1 か所に置いている", () => {
    const missing = allKeys.filter((key) => !placed.includes(key));
    const duplicated = placed.filter((key, i) => placed.indexOf(key) !== i);
    expect({ missing, duplicated }).toEqual({ missing: [], duplicated: [] });
  });

  test("存在しない項目を置いていない", () => {
    expect(placed.filter((key) => !allKeys.includes(key))).toEqual([]);
  });

  test("enabledBy はオン / オフの項目", () => {
    const switches = settingsLayout.flatMap((c) =>
      c.pages.flatMap((p) => p.groups.flatMap((g) => (g.enabledBy ? [g.enabledBy] : []))),
    );
    for (const key of switches) expect(`${key}: ${nodeOf(key)?.kind}`).toBe(`${key}: boolean`);
  });

  test("ページの名前は重ならず、空のまとまりはない", () => {
    const ids = settingsLayout.flatMap((c) => c.pages.map((p) => p.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const page of settingsLayout.flatMap((c) => c.pages)) {
      for (const group of page.groups) {
        expect(group.keys.length + (group.advanced?.length ?? 0)).toBeGreaterThan(0);
      }
    }
  });
});
