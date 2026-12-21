/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { rosterFor } from "./roster";
import type { Member } from "./types";

const member = (name: string, status: Member["status"], since: number): Member => ({
  name,
  id: name,
  status,
  since: new Date(since),
  faceCount: 0,
  upstreamId: null,
  iconUrl: null,
});
const members = [
  member("田中 陽", "present", 15),
  member("Lee Y.", "away", 10),
  member("田中　恵", "left", 4),
  member("小林 凛", "present", 2),
];

describe("名簿の絞り込み", () => {
  test("表示の順番は状態が変わった時刻順。元の一覧の順番は変えない", () => {
    const { groups, total } = rosterFor(members, "　");
    expect(total).toBe(4);
    expect(groups.present.map((m) => m.name)).toEqual(["小林 凛", "田中 陽"]);
    expect(members[0]?.name).toBe("田中 陽");
  });
  test("名前の一部で探し、区画ごとの人数を検索結果にそろえる", () => {
    const { groups, total } = rosterFor(members, "田 中");
    expect(total).toBe(2);
    expect(groups.present).toHaveLength(1);
    expect(groups.away).toHaveLength(0);
    expect(groups.left).toHaveLength(1);
    expect(rosterFor(members, "leEy").total).toBe(1);
    expect(rosterFor(members, "田中恵").groups.left).toHaveLength(1);
  });
  test("該当者がいないときも各区画の人数を出せる", () => {
    expect(rosterFor(members, "佐藤")).toEqual({
      groups: { present: [], away: [], left: [] },
      total: 0,
    });
  });
});
