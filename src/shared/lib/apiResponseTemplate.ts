// 受信JSON(メンバー取得のレスポンス・Socket.IO の更新通知)から値を取り出す
// ための JSON テンプレート。
//
// 送信側(apiBodyTemplate.ts)のテンプレートが「送る JSON の形を書き、
// {{key}} の位置へ実値を埋める」のに対し、こちらは向きが逆で
// **「受け取る JSON の形を書き、{{key}} を置いた位置の値を読み取る」**。
// 書き方(通常の JSON に {{key}} を置く)は送信側と同じにしてあるため、
// 設定画面では POST と同じ感覚で編集できる。
//
// 例) レスポンスが下記のとき
//   { "data": { "members": [ { "id": "alice", "profile": { "fullName": "Alice" } } ] } }
// テンプレートを
//   { "data": { "members": [ { "id": "{{username}}", "profile": { "fullName": "{{name}}" } } ] } }
// と書くと、各要素から username="alice", name="Alice" が取り出せる。
//
// 配列はテンプレート側に**要素1件分だけ**書く。その配列がメンバー一覧の位置を表し、
// 実データの各要素へ同じ要素テンプレートを適用する。
const PLACEHOLDER_PATTERN = /^\{\{(\w+)\}\}$/;

/** テンプレート中に現れるプレースホルダー名を出現順・重複なしで集める。 */
export function collectPlaceholders(template: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(template);
  } catch {
    return [];
  }

  const found: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === "string") {
      const match = PLACEHOLDER_PATTERN.exec(node);
      if (match && !found.includes(match[1]!)) found.push(match[1]!);
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node && typeof node === "object") {
      Object.values(node as Record<string, unknown>).forEach(walk);
    }
  };
  walk(parsed);
  return found;
}

/**
 * テンプレートと実データを同じ形で辿り、{{key}} の位置にある値を集める。
 * テンプレートに書かれていないキーは無視する(実データに余分な項目があっても良い)。
 */
function extractInto(
  templateNode: unknown,
  payloadNode: unknown,
  into: Record<string, unknown>,
): void {
  if (typeof templateNode === "string") {
    const match = PLACEHOLDER_PATTERN.exec(templateNode);
    if (match) into[match[1]!] = payloadNode;
    return;
  }
  if (Array.isArray(templateNode) || !templateNode || typeof templateNode !== "object") {
    // 要素テンプレートの内側にさらに配列がある形は扱わない(一覧の配列は1階層のみ)。
    return;
  }
  const source =
    payloadNode && typeof payloadNode === "object"
      ? (payloadNode as Record<string, unknown>)
      : undefined;
  for (const [key, child] of Object.entries(templateNode as Record<string, unknown>)) {
    extractInto(child, source?.[key], into);
  }
}

/** テンプレート1件分(オブジェクト)を実データへ当てて値を取り出す。 */
export function extractValues(template: string, payload: unknown): Record<string, unknown> {
  const parsed: unknown = JSON.parse(template);
  const values: Record<string, unknown> = {};
  extractInto(parsed, payload, values);
  return values;
}

/**
 * テンプレート中の配列位置を、実データを辿りながら探す。
 * 見つかった配列が一覧本体、その要素テンプレートが1件分の読み取り方になる。
 */
function findList(
  templateNode: unknown,
  payloadNode: unknown,
  path: string[],
): { itemTemplate: unknown; items: unknown[] } {
  if (Array.isArray(templateNode)) {
    if (templateNode.length === 0) {
      throw new Error("テンプレートの配列に要素1件分の形を書いてください");
    }
    if (!Array.isArray(payloadNode)) {
      throw new Error(
        path.length === 0
          ? "応答が配列ではありません"
          : `応答の ${path.join(".")} が配列ではありません`,
      );
    }
    return { itemTemplate: templateNode[0], items: payloadNode };
  }
  if (templateNode && typeof templateNode === "object") {
    const source =
      payloadNode && typeof payloadNode === "object"
        ? (payloadNode as Record<string, unknown>)
        : undefined;
    for (const [key, child] of Object.entries(templateNode as Record<string, unknown>)) {
      // 配列を含む枝だけを辿る(プレースホルダーだけの枝は一覧ではない)。
      if (!containsArray(child)) continue;
      return findList(child, source?.[key], [...path, key]);
    }
  }
  throw new Error("テンプレートに一覧の配列([ ... ])がありません");
}

function containsArray(node: unknown): boolean {
  if (Array.isArray(node)) return true;
  if (node && typeof node === "object") {
    return Object.values(node as Record<string, unknown>).some(containsArray);
  }
  return false;
}

/**
 * 一覧レスポンスから、要素ごとの値を取り出す。
 * テンプレートの配列位置が一覧本体を表す。
 */
export function extractRecords(template: string, payload: unknown): Record<string, unknown>[] {
  const parsed: unknown = JSON.parse(template);
  const { itemTemplate, items } = findList(parsed, payload, []);
  return items.map((item) => {
    const values: Record<string, unknown> = {};
    extractInto(itemTemplate, item, values);
    return values;
  });
}

/**
 * テンプレートが正しい JSON か、必要なプレースホルダーが揃っているかを検証する
 * (設定画面の入力検証用)。問題なければ null、あればメッセージを返す。
 */
export function validateResponseTemplate(
  template: string,
  requiredKeys: string[],
  options: { requireList?: boolean } = {},
): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(template);
  } catch {
    return "正しいJSONではありません";
  }
  if (options.requireList && !containsArray(parsed)) {
    return "一覧の配列([ ... ])が必要です";
  }
  const placeholders = collectPlaceholders(template);
  const missing = requiredKeys.filter((key) => !placeholders.includes(key));
  if (missing.length > 0) {
    return `${missing.map((key) => `{{${key}}}`).join(" ")} が必要です`;
  }
  return null;
}
