/**
 * 上流 API とやり取りする JSON の形を、設定画面から書き換えられるようにするテンプレート。
 * 旧実装(legacy ブランチの apiBodyTemplate.ts / apiResponseTemplate.ts)と同じ書き方にしている。
 *
 * テンプレートはふつうの JSON で、値の位置に "{{key}}" という文字列を置く。
 * - 送るとき(applyTemplate): "{{key}}" の位置を値で置き換える。文字列・配列・オブジェクトのどれでも入る
 * - 受け取るとき(extractRecords / extractValues): 受け取る JSON の形を書き、"{{key}}" の位置の値を読む。
 *   一覧は配列に要素 1 件分だけ書く。その配列の位置が一覧になる
 */

const PLACEHOLDER = /^\{\{(\w+)\}\}$/;

type Json = unknown;

const isObject = (node: unknown): node is Record<string, unknown> =>
  typeof node === "object" && node !== null && !Array.isArray(node);

function substitute(node: Json, values: Record<string, unknown>): Json {
  if (typeof node === "string") {
    const key = PLACEHOLDER.exec(node)?.[1];
    return key !== undefined && key in values ? values[key] : node;
  }
  if (Array.isArray(node)) return node.map((item) => substitute(item, values));
  if (isObject(node)) {
    return Object.fromEntries(
      Object.entries(node).map(([key, child]) => [key, substitute(child, values)]),
    );
  }
  return node;
}

/** テンプレートの "{{key}}" を values で置き換えた値を返す。テンプレートが JSON でなければ例外 */
export function applyTemplate(template: string, values: Record<string, unknown>): Json {
  return substitute(JSON.parse(template), values);
}

/** テンプレートに出てくる "{{key}}" の名前(出てくる順、重複なし)。JSON でなければ空 */
export function collectPlaceholders(template: string): string[] {
  let parsed: Json;
  try {
    parsed = JSON.parse(template);
  } catch {
    return [];
  }
  const found: string[] = [];
  const walk = (node: Json): void => {
    if (typeof node === "string") {
      const key = PLACEHOLDER.exec(node)?.[1];
      if (key !== undefined && !found.includes(key)) found.push(key);
    } else if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (isObject(node)) {
      Object.values(node).forEach(walk);
    }
  };
  walk(parsed);
  return found;
}

function containsArray(node: Json): boolean {
  if (Array.isArray(node)) return true;
  return isObject(node) && Object.values(node).some(containsArray);
}

/**
 * テンプレートを確かめる(設定の検証に使う)。問題がなければ null、あれば理由の文。
 * list なら、一覧の配列([ ... ])があることも確かめる
 */
export function checkTemplate(
  template: string,
  required: readonly string[],
  options: { list?: boolean } = {},
): string | null {
  let parsed: Json;
  try {
    parsed = JSON.parse(template);
  } catch {
    return "JSON として読めません";
  }
  if (options.list && !containsArray(parsed)) return "一覧の配列([ ... ])が要ります";
  const placeholders = collectPlaceholders(template);
  const missing = required.filter((key) => !placeholders.includes(key));
  return missing.length > 0 ? `${missing.map((key) => `{{${key}}}`).join(" ")} が要ります` : null;
}

/** テンプレートと受け取った JSON を同じ形でたどり、"{{key}}" の位置の値を集める */
function extractInto(templateNode: Json, node: Json, into: Record<string, unknown>): void {
  if (typeof templateNode === "string") {
    const key = PLACEHOLDER.exec(templateNode)?.[1];
    if (key !== undefined) into[key] = node;
    return;
  }
  // 1 件分の中にさらに配列がある形は扱わない(一覧の配列は 1 段だけ)
  if (!isObject(templateNode)) return;
  const source = isObject(node) ? node : undefined;
  for (const [key, child] of Object.entries(templateNode)) {
    extractInto(child, source?.[key], into);
  }
}

/** 1 件分のテンプレート(オブジェクト)を受け取った JSON に当てて値を読む */
export function extractValues(template: string, payload: Json): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  extractInto(JSON.parse(template), payload, values);
  return values;
}

/** テンプレートの中の一覧の配列の位置を、受け取った JSON をたどりながら探す */
function findList(
  templateNode: Json,
  node: Json,
  path: string[],
): { itemTemplate: Json; items: unknown[] } {
  if (Array.isArray(templateNode)) {
    if (templateNode.length === 0)
      throw new Error("テンプレートの配列に 1 件分の形を書いてください");
    if (!Array.isArray(node)) {
      throw new Error(
        path.length === 0
          ? "応答が配列ではありません"
          : `応答の ${path.join(".")} が配列ではありません`,
      );
    }
    return { itemTemplate: templateNode[0], items: node };
  }
  if (isObject(templateNode)) {
    const source = isObject(node) ? node : undefined;
    for (const [key, child] of Object.entries(templateNode)) {
      if (containsArray(child)) return findList(child, source?.[key], [...path, key]);
    }
  }
  throw new Error("テンプレートに一覧の配列([ ... ])がありません");
}

/**
 * 一覧の応答から、1 件ごとの値を読む。raw にはその 1 件の JSON をそのまま入れる。
 * 形が合わなければ理由を付けて例外を投げる
 */
export function extractRecords(
  template: string,
  payload: Json,
): { values: Record<string, unknown>; raw: unknown }[] {
  const { itemTemplate, items } = findList(JSON.parse(template), payload, []);
  return items.map((item) => {
    const values: Record<string, unknown> = {};
    extractInto(itemTemplate, item, values);
    return { values, raw: item };
  });
}
