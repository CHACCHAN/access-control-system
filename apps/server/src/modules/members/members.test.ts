import { describe, expect, test } from "bun:test";
import {
  type AttendanceStatus,
  DEFAULT_SETTINGS,
  FACE_VECTOR_LENGTH,
  type StatusChange,
} from "@acs/contracts";
import { EventBus } from "../../lib/event-bus";
import type { AttendanceRepository } from "../attendance/repository";
import { createAttendanceService } from "../attendance/service";
import type { FaceRepository } from "../face/repository";
import { createFaceService, normalize } from "../face/service";
import type { SettingsService } from "../settings";
import type { MemberRecord, MembersRepository } from "./repository";
import { createMembersService } from "./service";
import { UpstreamMemberError } from "./types";

/** DB の代わりに、メンバー・顔・履歴をメモリで持つ */
function memoryDb() {
  const members = new Map<string, MemberRecord>();
  const faces: { memberId: string; vector: number[] }[] = [];
  const history: { memberId: string; from: AttendanceStatus; to: AttendanceStatus }[] = [];
  let seq = 0;
  const faceCount = (id: string) => faces.filter((f) => f.memberId === id).length;
  const view = (m: MemberRecord) => ({ ...m, faceCount: faceCount(m.id) });

  const membersRepo: MembersRepository = {
    list: async () => [...members.values()].map(view),
    find: async (id) => {
      const m = members.get(id);
      return m ? view(m) : null;
    },
    create: async ({ name, status }) => {
      seq += 1;
      const id = `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
      const record: MemberRecord = {
        id,
        name,
        status,
        statusSince: new Date(),
        upstreamId: null,
        iconUrl: null,
        faceCount: 0,
      };
      members.set(id, record);
      return view(record);
    },
    rename: async (id, name) => {
      const m = members.get(id);
      if (!m) return null;
      m.name = name;
      return view(m);
    },
    remove: async (id) => {
      if (!members.has(id)) return null;
      const count = faceCount(id);
      members.delete(id);
      for (let i = faces.length - 1; i >= 0; i--) if (faces[i]?.memberId === id) faces.splice(i, 1);
      return { faceCount: count };
    },
  };

  const faceRepo: FaceRepository = {
    all: async () => faces,
    save: async (memberId, vectors, { replace }) => {
      if (!members.has(memberId)) return null;
      if (replace) {
        for (let i = faces.length - 1; i >= 0; i--) {
          if (faces[i]?.memberId === memberId) faces.splice(i, 1);
        }
      }
      for (const vector of vectors) faces.push({ memberId, vector });
      return faceCount(memberId);
    },
    removeLocal: async (memberId) => {
      if (!members.has(memberId)) return null;
      const before = faces.length;
      for (let i = faces.length - 1; i >= 0; i--) {
        if (faces[i]?.memberId === memberId) faces.splice(i, 1);
      }
      return before - faces.length;
    },
  };

  const attendanceRepo: AttendanceRepository = {
    change: async (memberId, { status }: StatusChange) => {
      const m = members.get(memberId);
      if (!m) return null;
      if (m.status === status) return { status, since: m.statusSince, changed: false };
      history.push({ memberId, from: m.status, to: status });
      m.status = status;
      m.statusSince = new Date();
      return { status, since: m.statusSince, changed: true };
    },
  };

  return { membersRepo, faceRepo, attendanceRepo, history, faces, records: members };
}

const settings = {
  current: () => DEFAULT_SETTINGS,
} as unknown as SettingsService;

function setup() {
  const db = memoryDb();
  const bus = new EventBus();
  const events: string[] = [];
  bus.on("members.changed", () => {
    events.push("members");
  });
  bus.on("faces.changed", () => {
    events.push("faces");
  });
  return {
    ...db,
    events,
    members: createMembersService({ repository: db.membersRepo, settings, bus }),
    face: createFaceService({ repository: db.faceRepo, bus }),
    attendance: createAttendanceService({ repository: db.attendanceRepo, bus }),
  };
}

const vector = (seed: number) =>
  Array.from({ length: FACE_VECTOR_LENGTH }, (_, i) => Math.sin(i * seed + 1) * 3);

describe("members / face / attendance", () => {
  test("追加した人は設定の初期状態で、顔なしで並ぶ", async () => {
    const { members, events } = setup();
    const created = await members.create("  千葉 太郎 ");
    expect(created).toMatchObject({
      name: "千葉 太郎",
      status: DEFAULT_SETTINGS.registration.initialStatus,
      faceCount: 0,
      upstreamId: null,
    });
    expect(await members.list()).toHaveLength(1);
    expect(events).toEqual(["members"]);
  });

  test("顔は長さ 1 にそろえて保存し、入れ替えもできる", async () => {
    const { members, face, events } = setup();
    const { id } = await members.create("千葉 太郎");
    events.length = 0;

    expect(await face.register(id, { vectors: [vector(1), vector(2)], replace: true })).toEqual({
      count: 2,
    });
    expect(await face.register(id, { vectors: [vector(3)], replace: true })).toEqual({ count: 1 });
    const gallery = await face.gallery();
    expect(gallery.faces).toHaveLength(1);
    const stored = gallery.faces[0]?.vectors[0] ?? [];
    expect(Math.hypot(...stored)).toBeCloseTo(1, 6);
    expect(events).toEqual(["faces", "members", "faces", "members"]);
    expect((await members.list())[0]?.faceCount).toBe(1);
  });

  test("いない人には登録できない", async () => {
    const { face } = setup();
    expect(
      await face.register("00000000-0000-4000-8000-000000000099", {
        vectors: [vector(1)],
        replace: true,
      }),
    ).toBeNull();
  });

  test("長さ 0 のベクトルは受け付けない", () => {
    expect(() => normalize(new Array(FACE_VECTOR_LENGTH).fill(0))).toThrow("長さが 0");
  });

  test("消すと顔も消え、顔があった人なら faces.changed も出す", async () => {
    const { members, face, events, faces } = setup();
    const { id } = await members.create("千葉 太郎");
    await face.register(id, { vectors: [vector(1)], replace: true });
    events.length = 0;
    expect(await members.remove(id)).toBe(true);
    expect(faces).toHaveLength(0);
    expect(events).toEqual(["members", "faces"]);
    expect(await members.remove(id)).toBe(false);
  });

  test("顔のデータだけを消せる。顔があったときだけ通知する", async () => {
    const { members, face, events } = setup();
    const { id } = await members.create("千葉 太郎");
    await face.register(id, { vectors: [vector(1), vector(2)], replace: true });
    events.length = 0;
    expect(await face.removeLocal(id)).toEqual({ count: 2 });
    expect(events).toEqual(["faces", "members"]);
    expect(await face.removeLocal(id)).toEqual({ count: 0 });
    expect(events).toHaveLength(2);
    expect((await members.list())[0]?.faceCount).toBe(0);
    expect(await face.removeLocal("00000000-0000-4000-8000-000000000099")).toBeNull();
  });

  test("上流 API のメンバーは、名前の変更も削除もできない", async () => {
    const { members, records } = setup();
    const { id } = await members.create("千葉 太郎");
    const record = records.get(id);
    if (record) record.upstreamId = "u-1";
    await expect(members.rename(id, "千葉 次郎")).rejects.toBeInstanceOf(UpstreamMemberError);
    await expect(members.remove(id)).rejects.toBeInstanceOf(UpstreamMemberError);
    expect(await members.list()).toHaveLength(1);
  });

  test("状態を変えると履歴を残し、同じ状態なら何もしない", async () => {
    const { members, attendance, history, events } = setup();
    const { id } = await members.create("千葉 太郎");
    events.length = 0;

    const changed = await attendance.change(id, { status: "present", trigger: "tap" });
    expect(changed?.status).toBe("present");
    expect(history).toEqual([{ memberId: id, from: "left", to: "present" }]);
    expect(events).toEqual(["members"]);

    await attendance.change(id, { status: "present", trigger: "gesture" });
    expect(history).toHaveLength(1);
    expect(events).toEqual(["members"]);
  });
});
