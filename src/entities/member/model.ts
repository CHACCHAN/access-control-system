import { extractRecords } from "@/shared/lib/apiResponseTemplate";

/** 在室管理サーバーと画面全体で共有するメンバーモデル。 */
export const ATTENDANCE_STATUSES = ["在室", "外出", "帰宅"] as const;

export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export interface Member {
  username: string;
  name: string;
  status: AttendanceStatus;
  /** アイコン画像のURL(テンプレートに {{iconUrl}} があり値が取れた場合のみ) */
  iconUrl?: string;
  /** ArcFace embedding。旧データなど512次元以外はRust側で照合対象外になる。 */
  descriptor?: number[];
  /**
   * レスポンステンプレートで取り出した値(キーはプレースホルダー名)。
   * メンバーカードのどのスロットに何を出すかの割り当てはこの名前で指定する。
   */
  fields: Record<string, unknown>;
}

/**
 * メンバー取得(GET)のレスポンスの読み取り方。通常のJSONの、読み取りたい値の
 * 位置へ `{{key}}` を置く(送信側テンプレートと同じ書き方)。配列は要素1件分
 * だけ書き、その位置が一覧本体を表す。
 */
export const DEFAULT_MEMBER_RESPONSE_TEMPLATE = JSON.stringify(
  [
    {
      username: "{{username}}",
      name: "{{name}}",
      status: "{{status}}",
      iconUrl: "{{iconUrl}}",
      descriptor: "{{descriptor}}",
    },
  ],
  null,
  2,
);

/** メンバー取得テンプレートに必ず必要なプレースホルダー */
export const REQUIRED_MEMBER_PLACEHOLDERS = ["username", "name", "status"];

export function isAttendanceStatus(value: unknown): value is AttendanceStatus {
  return typeof value === "string" && (ATTENDANCE_STATUSES as readonly string[]).includes(value);
}

/** カード表示用に、任意の値を人間が読める文字列へ落とす。 */
export function formatFieldValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  // 配列・オブジェクトはカードへそのまま出しても意味を成さないため出さない。
  return "";
}

/**
 * アイコンとして読み込んでよいURLか。外部サイトの画像(http/https)と
 * data URL のみ許可し、`javascript:` 等のスキームを描画層へ通さない。
 */
export function isDisplayableImageUrl(value: unknown): value is string {
  if (typeof value !== "string" || value === "") return false;
  if (value.startsWith("data:image/")) return true;
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * 外部APIのJSONをランタイムでも検証する。
 * TypeScriptの型注釈だけでは不正なstatus等を防げず、描画時のクラッシュに
 * つながるため、信頼境界でMemberへ変換する。
 *
 * template でレスポンスの読み取り方を差し替えられるため、バックエンドの
 * フィールド名や構造が変わってもアプリを再ビルドせず設定画面で追従できる。
 */
export function parseMembers(
  payload: unknown,
  template: string = DEFAULT_MEMBER_RESPONSE_TEMPLATE,
): Member[] {
  let records: Record<string, unknown>[];
  try {
    records = extractRecords(template, payload);
  } catch (err) {
    throw new Error(
      `メンバー一覧APIの応答をテンプレートで読み取れません: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }

  if (records.length > 10_000) {
    throw new Error("メンバー一覧APIの件数が上限(10000件)を超えています");
  }

  const usernames = new Set<string>();

  return records.map((fields, index) => {
    const { username, name, status, iconUrl, descriptor } = fields;

    if (typeof username !== "string" || username.trim() === "") {
      throw new Error(`メンバー一覧APIの ${index + 1} 件目に有効な username がありません`);
    }
    // Set.add() は Set 自身(常に truthy)を返すため、重複判定には has() を使う。
    if (usernames.has(username)) {
      throw new Error(`メンバー一覧APIに username の重複があります: ${username}`);
    }
    usernames.add(username);
    if (typeof name !== "string" || name.trim() === "") {
      throw new Error(`メンバー一覧APIの ${index + 1} 件目に有効な name がありません`);
    }
    if (!isAttendanceStatus(status)) {
      throw new Error(
        `メンバー一覧APIの ${index + 1} 件目に不正な status があります: ${String(status)}`,
      );
    }

    if (
      descriptor !== undefined &&
      descriptor !== null &&
      (!Array.isArray(descriptor) ||
        !descriptor.every((item) => typeof item === "number" && Number.isFinite(item)))
    ) {
      throw new Error(`メンバー一覧APIの ${index + 1} 件目に不正な descriptor があります`);
    }
    if (Array.isArray(descriptor) && descriptor.length > 4096) {
      throw new Error(`メンバー一覧APIの ${index + 1} 件目の descriptor が長すぎます`);
    }

    // アイコンURLは表示にしか使わないため、不正な値はエラーにせず「無し」にする
    // (画像が出ないだけで一覧全体が読めなくなる方が実害が大きい)。
    return {
      username,
      name,
      status,
      ...(isDisplayableImageUrl(iconUrl) ? { iconUrl } : {}),
      ...(Array.isArray(descriptor) ? { descriptor: descriptor as number[] } : {}),
      fields,
    };
  });
}
