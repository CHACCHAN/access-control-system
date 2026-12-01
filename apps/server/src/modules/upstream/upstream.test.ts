import { describe, expect, test } from "bun:test";
import {
  type AttendanceStatus,
  DEFAULT_SETTINGS,
  FACE_VECTOR_LENGTH,
  type SettingKey,
  type Settings,
  type UpstreamStatus,
} from "@acs/contracts";
import { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import { type UpstreamClient, UpstreamRequestError } from "./client";
import { createOutbox, meanVector, retryDelayMs } from "./outbox";
import { displayableImageUrl, parseMembers, statusFromUpstream, unitVector } from "./parse";
import { type MirrorMember, nameKey, planSync } from "./plan";
import type { JobKind, UpstreamRepository } from "./repository";
import { createUpstreamService } from "./service";
import type { SocketConfig, SocketHandlers } from "./socket";

const values = DEFAULT_SETTINGS.status.upstreamValues;
const template = DEFAULT_SETTINGS.upstream.membersTemplate;
const vector = (seed: number) =>
  Array.from({ length: FACE_VECTOR_LENGTH }, (_, i) => Math.sin(i * seed + 1) * 3);
const unit = (seed: number) => unitVector(vector(seed)) ?? [];

/** 設定を差し替えられる設定サービス */
function mutableSettings(upstream: Partial<Settings["upstream"]> = {}) {
  let current: Settings = {
    ...DEFAULT_SETTINGS,
    upstream: { ...DEFAULT_SETTINGS.upstream, ...upstream },
  };
  const service = { current: () => current } as unknown as SettingsService;
  return {
    service,
    set(next: Partial<Settings["upstream"]>) {
      current = { ...current, upstream: { ...current.upstream, ...next } };
    },
  };
}

describe("parseMembers", () => {
  test("既定のテンプレートで読む。状態は上流の値から読み替え、顔は長さ 1 にそろえる", () => {
    const parsed = parseMembers(
      [
        {
          username: "24g3102",
          name: " 千葉 太郎 ",
          status: "在室",
          iconUrl: "https://x.test/a.png",
          descriptor: vector(1),
        },
        { username: 7, name: "花子", status: "帰宅", iconUrl: "javascript:alert(1)" },
      ],
      template,
      values,
    );
    expect(
      parsed.records.map(({ raw: _raw, vector: v, ...rest }) => ({
        ...rest,
        hasVector: v !== null,
      })),
    ).toEqual([
      {
        username: "24g3102",
        name: "千葉 太郎",
        status: "present",
        iconUrl: "https://x.test/a.png",
        hasVector: true,
      },
      { username: "7", name: "花子", status: "left", iconUrl: null, hasVector: false },
    ]);
    expect(Math.hypot(...(parsed.records[0]?.vector ?? []))).toBeCloseTo(1, 9);
    expect(parsed.skipped).toBe(0);
    expect(parsed.notes).toEqual([]);
  });

  test("読めない人は飛ばし、理由を残す。ID が読めた人は消さないように seen に入れる", () => {
    const parsed = parseMembers(
      [
        { id: "x", displayName: "名前" },
        { username: "a", name: "", status: "在室" },
        { username: "b", name: "B", status: "出張", descriptor: [1, 2, 3] },
        { username: "b", name: "B2", status: "在室" },
      ],
      template,
      values,
    );
    expect(parsed.records.map((r) => [r.username, r.status, r.vector])).toEqual([
      ["b", null, null],
    ]);
    expect(parsed.skipped).toBe(3);
    expect([...parsed.seen]).toEqual(["a", "b"]);
    expect(parsed.notes).toEqual([
      "ID か名前を読めない 2 件を飛ばしました(1 件目の項目: id, displayName)",
      "ID が重複している 1 件を飛ばしました(b)",
      "状態の値を読めない人が 1 人います(「出張」)。その人の状態は変えません。設定の「在室状態」の上流での値を確かめてください",
      "顔ベクトルが 512 次元の数でない人が 1 人います。その人の上流の顔は使いません",
    ]);
  });

  test("一覧の位置が違えば例外にする", () => {
    expect(() => parseMembers({ members: [] }, template, values)).toThrow(
      "応答が配列ではありません",
    );
  });

  test("小さな部品", () => {
    expect(statusFromUpstream(" 外出 ", values)).toBe("away");
    expect(statusFromUpstream(1, values)).toBeNull();
    expect(displayableImageUrl("data:image/png;base64,AA")).toBe("data:image/png;base64,AA");
    expect(displayableImageUrl("ftp://x")).toBeNull();
    expect(nameKey("千葉 太郎")).toBe(nameKey("千葉　太郎"));
    expect(nameKey("ＡＢＣ")).toBe("ABC");
  });
});

/** 手元のメンバー */
const mirror = (patch: Partial<MirrorMember> & { id: string }): MirrorMember => ({
  upstreamId: null,
  name: "名前",
  status: "left",
  iconUrl: null,
  raw: null,
  upstreamVectors: [],
  ...patch,
});

const parsedOf = (items: unknown[]) => parseMembers(items, template, values);
const options = {
  linkByName: true,
  removeMissing: true,
  initialStatus: "left" as AttendanceStatus,
};

describe("planSync", () => {
  test("知らない人は足し、変わった人だけ直す", () => {
    const same = { username: "a", name: "A", status: "在室" };
    const plan = planSync({
      parsed: parsedOf([
        same,
        { username: "b", name: "B2", status: "外出" },
        { username: "c", name: "C", status: "?" },
      ]),
      members: [
        mirror({ id: "1", upstreamId: "a", name: "A", status: "present", raw: same }),
        mirror({ id: "2", upstreamId: "b", name: "B", status: "present", raw: {} }),
      ],
      pending: new Set(),
      options,
    });
    expect(plan.create.map((c) => [c.record.username, c.status])).toEqual([["c", "left"]]);
    expect(plan.update).toEqual([
      expect.objectContaining({ id: "2", link: false, name: "B2", status: "away" }),
    ]);
    expect(plan.update[0]).not.toHaveProperty("vector");
    expect(plan.merge).toEqual([]);
    expect(plan.remove).toEqual([]);
  });

  test("保存した生データのキーの順が変わっていても、変わったとはみなさない", () => {
    const plan = planSync({
      parsed: parsedOf([
        { username: "a", name: "A", status: "在室", extra: { y: 1, x: [2, { b: 1, a: 0 }] } },
      ]),
      members: [
        mirror({
          id: "1",
          upstreamId: "a",
          name: "A",
          status: "present",
          // jsonb はキーを短い順・同じ長さなら文字コード順に並べ替える
          raw: {
            name: "A",
            extra: { x: [2, { a: 0, b: 1 }], y: 1 },
            status: "在室",
            username: "a",
          },
        }),
      ],
      pending: new Set(),
      options,
    });
    expect(plan.update).toEqual([]);
  });

  test("送信待ちの人の状態は手元を優先する", () => {
    const plan = planSync({
      parsed: parsedOf([{ username: "a", name: "A", status: "在室" }]),
      members: [mirror({ id: "1", upstreamId: "a", name: "A", status: "away" })],
      pending: new Set(["1"]),
      options,
    });
    expect(plan.update[0]?.status).toBeUndefined();
  });

  test("上流の顔は変わったときだけ入れ替え、なくなったら消す", () => {
    const withFace = { username: "a", name: "A", status: "帰宅", descriptor: vector(1) };
    const keep = planSync({
      parsed: parsedOf([withFace]),
      members: [
        mirror({ id: "1", upstreamId: "a", name: "A", raw: withFace, upstreamVectors: [unit(1)] }),
      ],
      pending: new Set(),
      options,
    });
    expect(keep.update).toEqual([]);

    const changed = planSync({
      parsed: parsedOf([{ ...withFace, descriptor: vector(2) }]),
      members: [mirror({ id: "1", upstreamId: "a", name: "A", upstreamVectors: [unit(1)] })],
      pending: new Set(),
      options,
    });
    expect(changed.update[0]?.vector?.[0]).toBeCloseTo(unit(2)[0] ?? 0, 9);

    const removed = planSync({
      parsed: parsedOf([{ username: "a", name: "A", status: "帰宅" }]),
      members: [mirror({ id: "1", upstreamId: "a", name: "A", upstreamVectors: [unit(1)] })],
      pending: new Set(),
      options,
    });
    expect(removed.update[0]?.vector).toBeNull();
  });

  test("名前が 1 人ずつだけ一致したらひも付け、上流の人がもういればまとめる", () => {
    const plan = planSync({
      parsed: parsedOf([
        { username: "a", name: "千葉　太郎", status: "在室" },
        { username: "b", name: "花子", status: "帰宅" },
        { username: "c", name: "同名", status: "帰宅" },
        { username: "d", name: "同名", status: "帰宅" },
      ]),
      members: [
        mirror({ id: "local-a", name: "千葉 太郎", status: "away" }),
        mirror({ id: "local-b", name: "花子" }),
        mirror({ id: "mirror-b", upstreamId: "b", name: "花子" }),
        mirror({ id: "local-c", name: "同名" }),
      ],
      pending: new Set(),
      options,
    });
    expect(plan.update).toContainEqual(
      expect.objectContaining({
        id: "local-a",
        link: true,
        upstreamId: "a",
        name: "千葉　太郎",
        status: "present",
      }),
    );
    expect(plan.merge).toEqual([{ from: "local-b", into: "mirror-b" }]);
    // 同じ名前の上流の人が 2 人いるので、どちらにもひも付けない
    expect(plan.create.map((c) => c.record.username)).toEqual(["c", "d"]);
  });

  test("自動でひも付けない設定なら、上流の人を別に足す", () => {
    const plan = planSync({
      parsed: parsedOf([{ username: "a", name: "A", status: "在室" }]),
      members: [mirror({ id: "local", name: "A" })],
      pending: new Set(),
      options: { ...options, linkByName: false },
    });
    expect(plan.create).toHaveLength(1);
    expect(plan.update).toEqual([]);
  });

  test("上流にいなくなった人を消す。一覧が空なら消さない。読めずに飛ばした人も消さない", () => {
    const members = [
      mirror({ id: "1", upstreamId: "a" }),
      mirror({ id: "2", upstreamId: "gone" }),
      mirror({ id: "3", upstreamId: "unreadable" }),
      mirror({ id: "4" }),
    ];
    const plan = planSync({
      parsed: parsedOf([{ username: "a", name: "A", status: "在室" }, { username: "unreadable" }]),
      members,
      pending: new Set(),
      options,
    });
    expect(plan.remove).toEqual(["2"]);

    const empty = planSync({ parsed: parsedOf([]), members, pending: new Set(), options });
    expect(empty.remove).toEqual([]);
    expect(empty.notes).toEqual(["上流の一覧が空だったので、メンバーは消していません"]);

    const keep = planSync({
      parsed: parsedOf([{ username: "a", name: "A", status: "在室" }]),
      members,
      pending: new Set(),
      options: { ...options, removeMissing: false },
    });
    expect(keep.remove).toEqual([]);
  });
});

/** 送信キューと、通知・取り込みのためのメモリの repository */
function memoryRepository() {
  type Job = {
    id: number;
    kind: JobKind;
    memberId: string;
    payload: unknown;
    state: "pending" | "failed";
    attempts: number;
    nextAttemptAt: Date;
    lastError: string | null;
  };
  const members = new Map<
    string,
    { upstreamId: string | null; name: string; status: AttendanceStatus; raw?: unknown }
  >();
  const localFaces = new Map<string, number[][]>();
  const jobs: Job[] = [];
  const applied: unknown[] = [];
  let seq = 0;

  const repository: UpstreamRepository = {
    mirror: async () =>
      [...members].map(([id, m]) =>
        mirror({
          id,
          upstreamId: m.upstreamId,
          name: m.name,
          status: m.status,
          raw: m.raw ?? null,
        }),
      ),
    pendingAttendance: async () =>
      new Set(
        jobs.filter((j) => j.kind === "attendance" && j.state === "pending").map((j) => j.memberId),
      ),
    apply: async (plan) => {
      applied.push(plan);
      for (const { record, status } of plan.create) {
        members.set(`m-${record.username}`, {
          upstreamId: record.username,
          name: record.name,
          status,
          raw: record.raw,
        });
      }
      for (const update of plan.update) {
        const member = members.get(update.id);
        if (!member) continue;
        Object.assign(member, {
          upstreamId: update.upstreamId,
          name: update.name,
          raw: update.raw,
        });
        if (update.status) member.status = update.status;
      }
      const changed =
        plan.create.length + plan.update.length + plan.merge.length + plan.remove.length > 0;
      return { membersChanged: changed, facesChanged: false };
    },
    applyNotice: async (upstreamId, status) => {
      const entry = [...members].find(([, m]) => m.upstreamId === upstreamId);
      if (!entry) return "unknown";
      if (
        jobs.some(
          (j) => j.memberId === entry[0] && j.kind === "attendance" && j.state === "pending",
        )
      ) {
        return "pending";
      }
      if (entry[1].status === status) return "same";
      entry[1].status = status;
      return "changed";
    },
    queue: async () =>
      jobs
        .filter((j) => j.state === "pending")
        .map((j) => ({
          id: j.id,
          kind: j.kind,
          memberId: j.memberId,
          upstreamId: members.get(j.memberId)?.upstreamId ?? null,
          name: members.get(j.memberId)?.name ?? "",
          payload: j.payload,
          attempts: j.attempts,
          nextAttemptAt: j.nextAttemptAt,
        })),
    localVectors: async (memberId) => localFaces.get(memberId) ?? [],
    removeJobs: async (ids) => {
      for (const id of ids) {
        const index = jobs.findIndex((j) => j.id === id);
        if (index >= 0) jobs.splice(index, 1);
      }
    },
    retryLater: async (id, { attempts, at, error }) => {
      const job = jobs.find((j) => j.id === id);
      if (job) Object.assign(job, { attempts, nextAttemptAt: at, lastError: error });
    },
    fail: async (id, error) => {
      const job = jobs.find((j) => j.id === id);
      if (job) Object.assign(job, { state: "failed", lastError: error });
    },
    counts: async () => ({
      pending: jobs.filter((j) => j.state === "pending").length,
      failed: jobs.filter((j) => j.state === "failed").length,
    }),
    retryFailed: async () => {
      let count = 0;
      for (const job of jobs) {
        if (job.state === "failed") {
          Object.assign(job, { state: "pending", attempts: 0, nextAttemptAt: new Date(0) });
          count += 1;
        }
      }
      return count;
    },
  };

  return {
    repository,
    members,
    localFaces,
    jobs,
    applied,
    enqueue(kind: JobKind, memberId: string, payload: unknown = {}, at = new Date(0)) {
      seq += 1;
      jobs.push({
        id: seq,
        kind,
        memberId,
        payload,
        state: "pending",
        attempts: 0,
        nextAttemptAt: at,
        lastError: null,
      });
    },
  };
}

/** 送ったものを覚え、決めた失敗を返す上流 */
function fakeClient(options: { members?: unknown; fail?: (url: string) => Error | null } = {}) {
  const posts: { url: string; body: unknown }[] = [];
  const client: UpstreamClient = {
    getMembers: async () => {
      if (options.members instanceof Error) throw options.members;
      return options.members ?? [];
    },
    post: async (url, body) => {
      const error = options.fail?.(url);
      if (error) throw error;
      posts.push({ url, body });
    },
  };
  return { client, posts };
}

const endpoints = {
  attendanceEndpoint: "https://upstream.test/update",
  faceEndpoint: "https://upstream.test/faces/",
};

describe("送信キュー", () => {
  test("状態は上流での値にしてテンプレートで送り、送れたら消す", async () => {
    const db = memoryRepository();
    db.members.set("m1", { upstreamId: "24g3102", name: "千葉 太郎", status: "present" });
    db.enqueue("attendance", "m1", { status: "away" });
    const { client, posts } = fakeClient();
    const outbox = createOutbox({
      repository: db.repository,
      client,
      settings: mutableSettings(endpoints).service,
      now: () => 1000,
    });

    expect(await outbox.drain()).toBeUndefined();
    expect(posts).toEqual([
      {
        url: endpoints.attendanceEndpoint,
        body: { userName: "24g3102", name: "千葉 太郎", newStatus: "外出" },
      },
    ]);
    expect(db.jobs).toHaveLength(0);
    expect(outbox.state.lastSentAt).toBe(new Date(1000).toISOString());
  });

  test("同じ人の状態は最後の 1 件だけ送る。切ると古い順に 1 件ずつ送る", async () => {
    const collapse = memoryRepository();
    collapse.members.set("m1", { upstreamId: "u", name: "A", status: "left" });
    for (const status of ["present", "away", "left"])
      collapse.enqueue("attendance", "m1", { status });
    const a = fakeClient();
    await createOutbox({
      repository: collapse.repository,
      client: a.client,
      settings: mutableSettings(endpoints).service,
    }).drain();
    expect(a.posts.map((p) => (p.body as { newStatus: string }).newStatus)).toEqual(["帰宅"]);
    expect(collapse.jobs).toHaveLength(0);

    const ordered = memoryRepository();
    ordered.members.set("m1", { upstreamId: "u", name: "A", status: "left" });
    for (const status of ["present", "away"]) ordered.enqueue("attendance", "m1", { status });
    const b = fakeClient();
    const outbox = createOutbox({
      repository: ordered.repository,
      client: b.client,
      settings: mutableSettings({ ...endpoints, collapseQueued: false }).service,
    });
    expect(await outbox.drain()).toBe(0);
    expect(await outbox.drain()).toBeUndefined();
    expect(b.posts.map((p) => (p.body as { newStatus: string }).newStatus)).toEqual([
      "在室",
      "外出",
    ]);
  });

  test("顔はその人の顔の平均を送る。URL の末尾に上流での ID を付ける", async () => {
    const db = memoryRepository();
    db.members.set("m1", { upstreamId: "a b", name: "A", status: "left" });
    db.localFaces.set("m1", [unit(1), unit(2)]);
    db.enqueue("face", "m1");
    db.enqueue("face", "m1");
    const { client, posts } = fakeClient();
    await createOutbox({
      repository: db.repository,
      client,
      settings: mutableSettings(endpoints).service,
    }).drain();
    expect(posts).toHaveLength(1);
    expect(posts[0]?.url).toBe("https://upstream.test/faces/a%20b");
    const sent = (posts[0]?.body as { descriptor: number[] } | undefined)?.descriptor ?? [];
    expect(sent).toEqual(meanVector([unit(1), unit(2)]) ?? []);
    expect(Math.hypot(...sent)).toBeCloseTo(1, 9);
  });

  test("届かなければ待ち時間を倍々に延ばし、ほかの人の分も待つ。断られたら止める", async () => {
    const db = memoryRepository();
    db.members.set("m1", { upstreamId: "u1", name: "A", status: "left" });
    db.members.set("m2", { upstreamId: "u2", name: "B", status: "left" });
    db.enqueue("attendance", "m1", { status: "present" });
    db.enqueue("attendance", "m2", { status: "present" });
    let mode: "down" | "reject" = "down";
    const { client, posts } = fakeClient({
      fail: () =>
        mode === "down"
          ? new UpstreamRequestError("上流 API に届きません", true)
          : new UpstreamRequestError("上流 API が 400 を返しました", false, 400),
    });
    let clock = 0;
    const settings = mutableSettings({ ...endpoints, retryMinSeconds: 5, retryMaxSeconds: 12 });
    const outbox = createOutbox({
      repository: db.repository,
      client,
      settings: settings.service,
      now: () => clock,
    });

    expect(await outbox.drain()).toBe(5000);
    expect(db.jobs.map((j) => j.attempts)).toEqual([1, 0]);
    clock = 5000;
    expect(await outbox.drain()).toBe(10_000);
    clock = 15_000;
    expect(await outbox.drain()).toBe(12_000);
    expect(retryDelayMs(10, settings.service.current().upstream)).toBe(12_000);

    mode = "reject";
    clock = 30_000;
    await outbox.drain();
    expect(db.jobs.map((j) => j.state)).toEqual(["failed", "failed"]);
    expect(posts).toHaveLength(0);
    expect(outbox.state.lastError).toBe("上流 API が 400 を返しました");
  });

  test("つなぐ設定がオフなら送らない。ひも付いていない人・送り先が空なら送らずに消す", async () => {
    const db = memoryRepository();
    db.members.set("local", { upstreamId: null, name: "A", status: "left" });
    db.members.set("m1", { upstreamId: "u", name: "B", status: "left" });
    db.enqueue("attendance", "local", { status: "present" });
    db.enqueue("face", "m1");
    const { client, posts } = fakeClient();
    const settings = mutableSettings({ ...endpoints, enabled: false });
    const outbox = createOutbox({ repository: db.repository, client, settings: settings.service });
    await outbox.drain();
    expect(db.jobs).toHaveLength(2);

    settings.set({ enabled: true, faceEndpoint: "" });
    await outbox.drain();
    expect(db.jobs).toHaveLength(0);
    expect(posts).toHaveLength(0);
  });
});

/** 設定の変更を流せる、通知を送り込めるサービス */
function serviceSetup(
  options: { members?: unknown; upstream?: Partial<Settings["upstream"]> } = {},
) {
  const db = memoryRepository();
  const settings = mutableSettings({
    membersEndpoint: "https://upstream.test/members",
    socketEndpoint: "https://upstream.test",
    ...endpoints,
    ...options.upstream,
  });
  const bus = new EventBus();
  const events: string[] = [];
  const published: UpstreamStatus[] = [];
  bus.on("members.changed", () => {
    events.push("members");
  });
  bus.on("upstream.status", ({ status }) => {
    published.push(status);
  });
  const configs: (SocketConfig | null)[] = [];
  let handlers: SocketHandlers | undefined;
  const { client } = fakeClient({ members: options.members });
  const service = createUpstreamService({
    settings: settings.service,
    bus,
    repository: db.repository,
    client,
    createSocket: (h) => {
      handlers = h;
      return { configure: (config) => configs.push(config), close: () => configs.push(null) };
    },
  });
  const notify = async (payload: unknown) => {
    handlers?.onNotice(payload);
    await Bun.sleep(0);
  };
  const changeSettings = async (next: Partial<Settings["upstream"]>, keys: SettingKey[]) => {
    settings.set(next);
    await bus.emit("settings.changed", { keys });
  };
  return { db, service, events, published, configs, notify, changeSettings };
}

describe("upstream サービス", () => {
  test("取り込んで数を出し、members.changed を出す。2 回目は何も変えない", async () => {
    const { service, events, published } = serviceSetup({
      members: [
        { username: "a", name: "A", status: "在室" },
        { username: "", name: "X" },
      ],
    });
    // start で 1 回、syncNow でもう 1 回取り込む
    service.start();
    const status = await service.syncNow();
    service.stop();
    const results = published.flatMap((s) =>
      s.sync.state === "idle" && s.sync.result ? [s.sync.result] : [],
    );
    expect(results[0]).toMatchObject({ received: 2, created: 1, updated: 0, skipped: 1 });
    expect(status.sync).toMatchObject({ state: "idle", error: null });
    expect(status.sync.result).toMatchObject({ received: 2, created: 0, updated: 0, skipped: 1 });
    expect(events).toEqual(["members"]);
  });

  test("取り込めなければ理由を残す。一覧の URL が空なら止まっている", async () => {
    const failing = serviceSetup({ members: new Error("上流 API に届きません: x") });
    failing.service.start();
    expect((await failing.service.syncNow()).sync).toMatchObject({
      state: "error",
      error: "上流 API に届きません: x",
    });
    failing.service.stop();

    const off = serviceSetup({ upstream: { membersEndpoint: "" } });
    off.service.start();
    const status = await off.service.syncNow();
    off.service.stop();
    expect(status.active).toBe(false);
    expect(status.sync.state).toBe("off");
  });

  test("通知で状態を変える。知らない人や読めない通知なら一覧を取り直す", async () => {
    const { db, service, events, notify } = serviceSetup({ members: [] });
    db.members.set("m1", { upstreamId: "u1", name: "A", status: "left" });
    service.start();
    await service.syncNow();
    const before = db.applied.length;

    await notify({ userName: "u1", newStatus: "在室" });
    expect(db.members.get("m1")?.status).toBe("present");
    expect(events.at(-1)).toBe("members");

    await notify({ userName: "nobody", newStatus: "在室" });
    await notify({ something: "else" });
    await service.syncNow();
    service.stop();
    expect(db.applied.length).toBeGreaterThan(before);
  });

  test("Socket.IO は設定どおりにつなぎ、設定が変わったらつなぎ直す", async () => {
    const { service, configs, changeSettings } = serviceSetup({
      members: [],
      upstream: { apiToken: " Bearer t " },
    });
    service.start();
    expect(configs[0]).toEqual({
      url: "https://upstream.test",
      event: "statusUpdated",
      token: "Bearer t",
      reconnectSeconds: 5,
      timeoutMs: 10000,
    });
    await changeSettings({ enabled: false }, ["upstream.enabled"]);
    expect(configs.at(-1)).toBeNull();
    await changeSettings({ enabled: true, socketEvent: "changed" }, [
      "upstream.enabled",
      "upstream.socketEvent",
    ]);
    expect(configs.at(-1)).toMatchObject({ event: "changed" });
    service.stop();
  });

  test("止めた送信を送り直す", async () => {
    const { db, service } = serviceSetup({ members: [] });
    db.members.set("m1", { upstreamId: "u1", name: "A", status: "left" });
    db.enqueue("attendance", "m1", { status: "present" });
    const job = db.jobs[0];
    if (job) job.state = "failed";
    service.start();
    const status = await service.retryFailed();
    service.stop();
    expect(status.queue).toMatchObject({ pending: 0, failed: 0 });
    expect(db.jobs).toHaveLength(0);
  });
});
