import type { AttendanceStatus } from "@acs/contracts";
import type { Member } from "./types";

/** 名簿と登録画面で同じように、空白と大文字・小文字を区別せず探す */
export const normalizeName = (name: string) => name.replace(/\s+/g, "").toLowerCase();

/** 検索後の人数と各区画の行を一緒に求める。元の名簿は登録画面でも使うので並べ替えない */
export function rosterFor(members: readonly Member[], search: string) {
  const query = normalizeName(search);
  const groups: Record<AttendanceStatus, Member[]> = { present: [], away: [], left: [] };
  let total = 0;
  for (const member of members) {
    if (query && !normalizeName(member.name).includes(query)) continue;
    groups[member.status].push(member);
    total++;
  }
  for (const rows of Object.values(groups)) {
    rows.sort((a, b) => a.since.getTime() - b.since.getTime());
  }
  return { groups, total };
}
