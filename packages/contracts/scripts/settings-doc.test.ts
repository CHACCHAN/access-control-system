import { expect, test } from "bun:test";
import { DOC_PATH, renderDoc } from "./settings-doc";

test("docs/settings/settings.md の設定項目の一覧がスキーマと合っている(違えば bun run docs:settings)", async () => {
  const current = await Bun.file(DOC_PATH).text();
  expect(await renderDoc(current)).toBe(current);
});
