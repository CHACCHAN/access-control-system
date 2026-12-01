import type { AttendanceStatus } from "@acs/contracts";
import type { ParsedMembers, UpstreamRecord } from "./parse";

/** 手元のメンバー(取り込みの計画に要るところだけ) */
export interface MirrorMember {
  id: string;
  upstreamId: string | null;
  name: string;
  status: AttendanceStatus;
  iconUrl: string | null;
  raw: unknown;
  /** 上流から受け取った顔(source = upstream) */
  upstreamVectors: number[][];
}

export interface MemberUpdate {
  id: string;
  /** この端末のメンバーを上流にひも付けるとき true(upstreamId を入れる) */
  link: boolean;
  upstreamId: string;
  name: string;
  iconUrl: string | null;
  raw: unknown;
  /** 状態を変えるときだけ入れる */
  status?: AttendanceStatus;
  /** 上流の顔を入れ替えるときだけ入れる。null は消す */
  vector?: number[] | null;
}

export interface SyncPlan {
  create: { record: UpstreamRecord; status: AttendanceStatus }[];
  update: MemberUpdate[];
  /** この端末のメンバー(from)を上流のメンバー(into)にまとめる */
  merge: { from: string; into: string }[];
  /** 上流にいなくなったメンバー */
  remove: string[];
  notes: string[];
}

export interface PlanOptions {
  linkByName: boolean;
  removeMissing: boolean;
  /** 上流の状態が読めない人を新しく追加するときの状態 */
  initialStatus: AttendanceStatus;
}

/** 名前を比べるときの形。全角・半角の違いと空白を無視する */
export const nameKey = (name: string) => name.normalize("NFKC").replace(/\s+/g, "");

const sameVector = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((v, i) => Math.abs(v - (b[i] ?? Number.NaN)) < 1e-9);

/** キーの順をそろえた JSON。DB の jsonb はキーを並べ替えて保存するので、そのままの文字列では比べられない */
const canonicalJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );

const sameJson = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

function groupBy<T>(items: readonly T[], key: (item: T) => string) {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    map.set(k, [...(map.get(k) ?? []), item]);
  }
  return map;
}

/**
 * 上流の一覧と手元のメンバーから、取り込みですることを決める(DB には触れない)。
 * pending は、上流へまだ送れていない状態の変更があるメンバー。その人の状態は手元を優先して変えない
 */
export function planSync(input: {
  parsed: ParsedMembers;
  members: readonly MirrorMember[];
  pending: ReadonlySet<string>;
  options: PlanOptions;
}): SyncPlan {
  const { parsed, members, pending, options } = input;
  const plan: SyncPlan = { create: [], update: [], merge: [], remove: [], notes: [] };

  const linked = new Map<string, MirrorMember>();
  for (const member of members)
    if (member.upstreamId !== null) linked.set(member.upstreamId, member);
  const locals = members.filter((member) => member.upstreamId === null);

  // 名前が 1 人ずつだけ一致したら同じ人とみなす。上流の人がもう手元にいれば、そちらにまとめる
  const linkTo = new Map<string, MirrorMember>();
  if (options.linkByName) {
    const recordsByName = groupBy(parsed.records, (record) => nameKey(record.name));
    for (const [key, sameName] of groupBy(locals, (member) => nameKey(member.name))) {
      const records = recordsByName.get(key);
      const local = sameName[0];
      const record = records?.[0];
      if (sameName.length !== 1 || records?.length !== 1 || !local || !record) continue;
      const mirrored = linked.get(record.username);
      if (mirrored) plan.merge.push({ from: local.id, into: mirrored.id });
      else linkTo.set(record.username, local);
    }
  }

  for (const record of parsed.records) {
    const existing = linked.get(record.username) ?? linkTo.get(record.username);
    if (!existing) {
      plan.create.push({ record, status: record.status ?? options.initialStatus });
      continue;
    }
    const link = existing.upstreamId === null;
    const update: MemberUpdate = {
      id: existing.id,
      link,
      upstreamId: record.username,
      name: record.name,
      iconUrl: record.iconUrl,
      raw: record.raw,
    };
    if (record.status !== null && record.status !== existing.status && !pending.has(existing.id)) {
      update.status = record.status;
    }
    if (record.vector === null) {
      if (existing.upstreamVectors.length > 0) update.vector = null;
    } else {
      const [only, ...rest] = existing.upstreamVectors;
      if (!only || rest.length > 0 || !sameVector(only, record.vector))
        update.vector = record.vector;
    }
    const changed =
      link ||
      update.status !== undefined ||
      update.vector !== undefined ||
      existing.name !== record.name ||
      existing.iconUrl !== record.iconUrl ||
      !sameJson(existing.raw, record.raw);
    if (changed) plan.update.push(update);
  }

  if (options.removeMissing) {
    if (parsed.records.length === 0) {
      if (linked.size > 0) plan.notes.push("上流の一覧が空だったので、メンバーは消していません");
    } else {
      for (const [upstreamId, member] of linked) {
        if (!parsed.seen.has(upstreamId)) plan.remove.push(member.id);
      }
    }
  }
  return plan;
}
