import type { SettingKey } from "@acs/contracts";
import { type LayoutCategory, type LayoutPage, pageKeys, settingsLayout } from "./layout";
import type { FieldNode } from "./schemaForm";

/** さがすときの比べ方: 全角・半角と大文字・小文字の違い、空白を無視する */
export const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

/** 項目の名前・説明・選択肢・中の項目の名前を 1 つの文にする */
export function nodeText(node: FieldNode): string {
  const parts = [node.title, node.description ?? ""];
  if (node.kind === "enum") parts.push(...node.options.map((option) => option.label));
  if (node.kind === "object") parts.push(...node.children.map((child) => nodeText(child.node)));
  if (node.kind === "array") parts.push(nodeText(node.item));
  return parts.join(" ");
}

export interface SearchHit {
  category: LayoutCategory;
  page: LayoutPage;
  keys: SettingKey[];
}

/**
 * 設定をさがす。空白で区切った言葉がすべて入っている項目を、画面の並び順で返す。
 * 比べる文は、項目の名前・説明・選択肢・キーと、置いてあるページ・まとまりの名前
 */
export function searchSettings(
  query: string,
  nodeOf: (key: SettingKey) => FieldNode | undefined,
  layout: LayoutCategory[] = settingsLayout,
): SearchHit[] {
  const terms = query.split(/\s+/).map(normalize).filter(Boolean);
  if (terms.length === 0) return [];
  const hits: SearchHit[] = [];
  for (const category of layout) {
    for (const page of category.pages) {
      const groupOf = (key: SettingKey) =>
        page.groups.find((g) => g.keys.includes(key) || g.advanced?.includes(key));
      const keys = pageKeys(page).filter((key) => {
        const node = nodeOf(key);
        const text = normalize(
          [
            category.title,
            page.title,
            groupOf(key)?.title ?? "",
            key,
            node ? nodeText(node) : "",
          ].join(" "),
        );
        return terms.every((term) => text.includes(term));
      });
      if (keys.length > 0) hits.push({ category, page, keys });
    }
  }
  return hits;
}
