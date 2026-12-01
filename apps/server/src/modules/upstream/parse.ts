import {
  ATTENDANCE_STATUSES,
  type AttendanceStatus,
  extractRecords,
  FACE_VECTOR_LENGTH,
  MIN_FACE_VECTOR_NORM,
  type Settings,
} from "@acs/contracts";

/** 上流の一覧の 1 人分を、手元で使える形にしたもの */
export interface UpstreamRecord {
  /** 上流での ID(Member.upstreamId に入れる) */
  username: string;
  name: string;
  /** 上流の値を設定の status.upstreamValues で読み替えたもの。読めなければ null */
  status: AttendanceStatus | null;
  iconUrl: string | null;
  /** 長さ 1 にそろえた 512 次元の顔ベクトル。なければ null */
  vector: number[] | null;
  /** 上流から受け取った 1 件分の JSON そのもの */
  raw: unknown;
}

export interface ParsedMembers {
  records: UpstreamRecord[];
  /** 一覧に出てきたすべての ID。読めずに飛ばした人も入れる(上流にいるのに消さないため) */
  seen: Set<string>;
  skipped: number;
  notes: string[];
}

/** 上流での状態の値を、手元の状態に読み替える(前後の空白は無視)。どれとも合わなければ null */
export function statusFromUpstream(
  value: unknown,
  upstreamValues: Settings["status"]["upstreamValues"],
): AttendanceStatus | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return ATTENDANCE_STATUSES.find((status) => upstreamValues[status].trim() === text) ?? null;
}

/** 画面に出してよい写真の URL か(http・https・data:image だけ)。だめなら null */
export function displayableImageUrl(value: unknown): string | null {
  if (typeof value !== "string" || value === "") return null;
  if (value.startsWith("data:image/")) return value;
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

/** 長さを 1 にそろえる。0 に近すぎて向きが決まらなければ null */
export function unitVector(vector: readonly number[]): number[] | null {
  const norm = Math.hypot(...vector);
  return norm > MIN_FACE_VECTOR_NORM ? vector.map((v) => v / norm) : null;
}

/** 上流の顔ベクトルを読む。なければ null、あっても使えなければ "invalid" */
function readVector(value: unknown): number[] | null | "invalid" {
  if (value === undefined || value === null) return null;
  if (
    !Array.isArray(value) ||
    value.length !== FACE_VECTOR_LENGTH ||
    !value.every((v) => typeof v === "number" && Number.isFinite(v))
  ) {
    return "invalid";
  }
  return unitVector(value as number[]) ?? "invalid";
}

/** ID は文字列か数値を受ける(数値は文字列にする) */
function readId(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return null;
  const id = value.trim();
  return id === "" ? null : id;
}

/** 1 件分の JSON の項目名(読めなかったときに、どこを直せばよいか分かるように出す)。値は出さない */
function keysOf(raw: unknown) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "オブジェクトではない";
  const keys = Object.keys(raw);
  return keys.length > 0 ? `項目: ${keys.slice(0, 12).join(", ")}` : "項目なし";
}

/**
 * メンバー一覧の応答を、設定のテンプレート(upstream.membersTemplate)で読む。
 * 一覧の位置が違うなど、全体が読めなければ例外。1 件ごとに読めないものは飛ばして notes に書く
 */
export function parseMembers(
  payload: unknown,
  template: string,
  upstreamValues: Settings["status"]["upstreamValues"],
): ParsedMembers {
  const records: UpstreamRecord[] = [];
  const seen = new Set<string>();
  const notes: string[] = [];
  let skipped = 0;

  const missing: { index: number; raw: unknown }[] = [];
  const duplicated: string[] = [];
  const unknownStatus = new Set<string>();
  let unknownStatusCount = 0;
  let invalidVectors = 0;

  extractRecords(template, payload).forEach(({ values, raw }, index) => {
    const username = readId(values.username);
    const name = typeof values.name === "string" ? values.name.trim() : "";
    if (username === null || name === "") {
      if (username !== null) seen.add(username);
      missing.push({ index, raw });
      skipped += 1;
      return;
    }
    if (seen.has(username)) {
      duplicated.push(username);
      skipped += 1;
      return;
    }
    seen.add(username);

    const status = statusFromUpstream(values.status, upstreamValues);
    if (status === null) {
      unknownStatusCount += 1;
      unknownStatus.add(String(values.status));
    }
    const vector = readVector(values.descriptor);
    if (vector === "invalid") invalidVectors += 1;

    records.push({
      username,
      name,
      status,
      iconUrl: displayableImageUrl(values.iconUrl),
      vector: vector === "invalid" ? null : vector,
      raw,
    });
  });

  const first = missing[0];
  if (first) {
    notes.push(
      `ID か名前を読めない ${missing.length} 件を飛ばしました(${first.index + 1} 件目の${keysOf(first.raw)})`,
    );
  }
  if (duplicated.length > 0) {
    notes.push(
      `ID が重複している ${duplicated.length} 件を飛ばしました(${duplicated.slice(0, 3).join("、")})`,
    );
  }
  if (unknownStatusCount > 0) {
    const examples = [...unknownStatus]
      .slice(0, 3)
      .map((v) => `「${v}」`)
      .join("");
    notes.push(
      `状態の値を読めない人が ${unknownStatusCount} 人います(${examples})。その人の状態は変えません。設定の「在室状態」の上流での値を確かめてください`,
    );
  }
  if (invalidVectors > 0) {
    notes.push(
      `顔ベクトルが ${FACE_VECTOR_LENGTH} 次元の数でない人が ${invalidVectors} 人います。その人の上流の顔は使いません`,
    );
  }
  return { records, seen, skipped, notes };
}
