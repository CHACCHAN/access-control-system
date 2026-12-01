import { describe, expect, test } from "bun:test";
import {
  type AttendanceStatus,
  DEFAULT_SETTINGS,
  FACE_VECTOR_LENGTH,
  type Settings,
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
import { MergeError, UpstreamMemberError } from "./types";

/** DB の代わりに、メンバー・顔・履歴をメモリで持つ */
function memoryDb() {
  const members = new Map<string, MemberRecord>();
  const faces: { memberId: string; vector: number[]; source: "local" | "upstream" }[] = [];
  const history: { memberId: string; from: AttendanceStatus; to: AttendanceStatus }[] = [];
  /** 上流への送信キューに積んだもの */
  const jobs: { kind: "attendance" | "face"; memberId: string }[] = [];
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
    merge: async (fromId, intoId) => {
      const from = members.get(fromId);
      const into = members.get(intoId);
      if (!from || !into) return { ok: false, reason: "missing" };
      if (from.upstreamId !== null) return { ok: false, reason: "notLocal" };
      if (into.upstreamId === null) return { ok: false, reason: "notUpstream" };
      let moved = 0;
      for (const face of faces) {
        if (face.memberId === fromId) {
          face.memberId = intoId;
          moved += 1;
        }
      }
      for (const event of history) if (event.memberId === fromId) event.memberId = intoId;
      members.delete(fromId);
      return { ok: true, faces: moved };
    },
  };

  const faceRepo: FaceRepository = {
    all: async () => faces,
    save: async (memberId, vectors, { replace, source, outbox }) => {
      const member = members.get(memberId);
      if (!member) return null;
      if (replace) {
        for (let i = faces.length - 1; i >= 0; i--) {
          if (faces[i]?.memberId === memberId && faces[i]?.source === source) faces.splice(i, 1);
        }
      }
      for (const vector of vectors) faces.push({ memberId, vector, source });
      const queued = outbox && member.upstreamId !== null;
      if (queued) jobs.push({ kind: "face", memberId });
      return { count: faceCount(memberId), queued };
    },
    removeLocal: async (memberId) => {
      if (!members.has(memberId)) return null;
      const before = faces.length;
      for (let i = faces.length - 1; i >= 0; i--) {
        if (faces[i]?.memberId === memberId && faces[i]?.source === "local") faces.splice(i, 1);
      }
      return before - faces.length;
    },
  };

  const attendanceRepo: AttendanceRepository = {
    change: async (memberId, { status }: StatusChange, { outbox }) => {
      const m = members.get(memberId);
      if (!m) return null;
      if (m.status === status) {
        return { status, since: m.statusSince, changed: false, queued: false };
      }
      history.push({ memberId, from: m.status, to: status });
      m.status = status;
      m.statusSince = new Date();
      const queued = outbox && m.upstreamId !== null;
      if (queued) jobs.push({ kind: "attendance", memberId });
      return { status, since: m.statusSince, changed: true, queued };
    },
  };

  return { membersRepo, faceRepo, attendanceRepo, history, faces, jobs, records: members };
}

/** 上流 API の設定だけを変えた設定 */
function settingsWith(upstream: Partial<Settings["upstream"]> = {}) {
  const current = { ...DEFAULT_SETTINGS, upstream: { ...DEFAULT_SETTINGS.upstream, ...upstream } };
  return { current: () => current } as unknown as SettingsService;
}

function setup(upstream: Partial<Settings["upstream"]> = {}) {
  const db = memoryDb();
  const bus = new EventBus();
  const settings = settingsWith(upstream);
  const events: string[] = [];
  bus.on("members.changed", () => {
    events.push("members");
  });
  bus.on("faces.changed", () => {
    events.push("faces");
  });
  bus.on("upstream.enqueued", () => {
    events.push("enqueued");
  });
  /** 上流のメンバーにする(取り込みの代わり) */
  const linkUpstream = (id: string, upstreamId: string) => {
    const record = db.records.get(id);
    if (record) record.upstreamId = upstreamId;
  };
  return {
    ...db,
    events,
    linkUpstream,
    members: createMembersService({ repository: db.membersRepo, settings, bus }),
    face: createFaceService({ repository: db.faceRepo, settings, bus }),
    attendance: createAttendanceService({ repository: db.attendanceRepo, settings, bus }),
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
    const { members, linkUpstream } = setup();
    const { id } = await members.create("千葉 太郎");
    linkUpstream(id, "u-1");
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

  test("上流の顔は、この端末での登録の入れ替えや顔のデータの削除では消さない", async () => {
    const { members, face, faces } = setup();
    const { id } = await members.create("千葉 太郎");
    faces.push({ memberId: id, vector: vector(9), source: "upstream" });
    expect(await face.register(id, { vectors: [vector(1)], replace: true })).toEqual({ count: 2 });
    expect(await face.removeLocal(id)).toEqual({ count: 1 });
    expect(faces.map((f) => f.source)).toEqual(["upstream"]);
  });
});

describe("上流への送信キュー", () => {
  const endpoints = {
    attendanceEndpoint: "https://upstream.test/attendance",
    faceEndpoint: "https://upstream.test/faces",
  };

  test("上流のメンバーの状態を変えると積み、upstream.enqueued を出す", async () => {
    const { members, attendance, jobs, events, linkUpstream } = setup(endpoints);
    const { id } = await members.create("千葉 太郎");
    linkUpstream(id, "u-1");
    events.length = 0;
    await attendance.change(id, { status: "present", trigger: "tap" });
    expect(jobs).toEqual([{ kind: "attendance", memberId: id }]);
    expect(events).toEqual(["members", "enqueued"]);
  });

  test("この端末だけのメンバー・送り先が空・つなぐ設定がオフなら積まない", async () => {
    for (const upstream of [endpoints, {}, { ...endpoints, enabled: false }]) {
      const { members, attendance, jobs, linkUpstream } = setup(upstream);
      const local = await members.create("千葉 太郎");
      const linked = await members.create("千葉 花子");
      if (upstream === endpoints) {
        await attendance.change(local.id, { status: "present", trigger: "tap" });
        expect(jobs).toHaveLength(0);
        continue;
      }
      linkUpstream(linked.id, "u-2");
      await attendance.change(linked.id, { status: "present", trigger: "tap" });
      expect(jobs).toHaveLength(0);
    }
  });

  test("上流のメンバーの顔を登録すると積む。送らない設定なら積まない", async () => {
    const sending = setup(endpoints);
    const a = await sending.members.create("千葉 太郎");
    sending.linkUpstream(a.id, "u-1");
    await sending.face.register(a.id, { vectors: [vector(1)], replace: true });
    expect(sending.jobs).toEqual([{ kind: "face", memberId: a.id }]);

    const quiet = setup({ ...endpoints, sendFaces: false });
    const b = await quiet.members.create("千葉 太郎");
    quiet.linkUpstream(b.id, "u-1");
    await quiet.face.register(b.id, { vectors: [vector(1)], replace: true });
    expect(quiet.jobs).toHaveLength(0);
  });
});

describe("メンバーをまとめる", () => {
  test("この端末のメンバーの顔と履歴を、上流のメンバーに移して消す", async () => {
    const { members, face, attendance, history, faces, events, linkUpstream } = setup();
    const local = await members.create("ちば たろう");
    const upstream = await members.create("千葉 太郎");
    linkUpstream(upstream.id, "u-1");
    await face.register(local.id, { vectors: [vector(1), vector(2)], replace: true });
    await attendance.change(local.id, { status: "present", trigger: "board" });
    events.length = 0;

    const merged = await members.merge(local.id, upstream.id);
    expect(merged).toMatchObject({ id: upstream.id, faceCount: 2 });
    expect(faces.every((f) => f.memberId === upstream.id)).toBe(true);
    expect(history[0]?.memberId).toBe(upstream.id);
    expect((await members.list()).map((m) => m.id)).toEqual([upstream.id]);
    expect(events).toEqual(["members", "faces"]);
  });

  test("上流のメンバーを動かす・この端末のメンバーにまとめる・同じ人は 409 のもと(MergeError)", async () => {
    const { members, linkUpstream } = setup();
    const a = await members.create("A");
    const b = await members.create("B");
    await expect(members.merge(a.id, b.id)).rejects.toBeInstanceOf(MergeError);
    await expect(members.merge(a.id, a.id)).rejects.toBeInstanceOf(MergeError);
    linkUpstream(a.id, "u-1");
    await expect(members.merge(a.id, b.id)).rejects.toBeInstanceOf(MergeError);
    expect(await members.merge(b.id, "00000000-0000-4000-8000-000000000099")).toBeNull();
  });
});
