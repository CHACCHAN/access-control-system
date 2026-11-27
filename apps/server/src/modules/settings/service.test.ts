import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS, SECRET_MASK } from "@acs/contracts";
import { EventBus } from "../../lib/event-bus";
import type { SettingChange, SettingsRepository } from "./repository";
import { createSettingsService } from "./service";

/** DB の代わりにメモリで動くリポジトリ */
function memoryRepository(initial: Record<string, unknown> = {}) {
  const rows = new Map(Object.entries(initial));
  const revisions: (SettingChange & { id: number; changedAt: Date })[] = [];
  const repository: SettingsRepository = {
    loadOverrides: async () => Object.fromEntries(rows),
    applyChanges: async (changes) => {
      for (const change of changes) {
        if (change.after === null) rows.delete(change.key);
        else rows.set(change.key, change.after);
        revisions.push({ ...change, id: revisions.length + 1, changedAt: new Date() });
      }
    },
    listRevisions: async (limit) =>
      revisions
        .toReversed()
        .slice(0, limit)
        .map((r) => ({ ...r, before: r.before as never, after: r.after as never })),
  };
  return { repository, rows };
}

async function setup(initial?: Record<string, unknown>) {
  const { repository, rows } = memoryRepository(initial);
  const bus = new EventBus();
  const events: string[][] = [];
  bus.on("settings.changed", ({ keys }) => {
    events.push(keys);
  });
  const service = await createSettingsService({ repository, bus });
  return { service, rows, events };
}

describe("settings service", () => {
  test("変更を保存し、イベントを出す", async () => {
    const { service, rows, events } = await setup();
    const result = await service.patch({ set: { "recognition.matchThreshold": 0.6 } });
    expect(result.ok).toBe(true);
    expect(service.current().recognition.matchThreshold).toBe(0.6);
    expect(rows.get("recognition.matchThreshold")).toBe(0.6);
    expect(service.snapshot().overridden).toEqual(["recognition.matchThreshold"]);
    expect(events).toEqual([["recognition.matchThreshold"]]);
  });

  test("不正な値は 1 つでもあれば何も保存しない", async () => {
    const { service, rows, events } = await setup();
    const result = await service.patch({
      set: { "recognition.matchThreshold": 0.6, "gesture.countdownSeconds": 99, "no.such": 1 },
    });
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(Object.keys(result.errors).sort()).toEqual(["gesture.countdownSeconds", "no.such"]);
    expect(rows.size).toBe(0);
    expect(events).toEqual([]);
  });

  test("初期値と同じ値を入れると上書きを消す", async () => {
    const { service, rows } = await setup({ "gesture.countdownSeconds": 5 });
    await service.patch({
      set: { "gesture.countdownSeconds": DEFAULT_SETTINGS.gesture.countdownSeconds },
    });
    expect(rows.has("gesture.countdownSeconds")).toBe(false);
    expect(service.snapshot().overridden).toEqual([]);
  });

  test("変化がなければイベントを出さない", async () => {
    const { service, events } = await setup({ "gesture.countdownSeconds": 5 });
    await service.patch({ set: { "gesture.countdownSeconds": 5 } });
    expect(events).toEqual([]);
  });

  test("reset で初期値に戻す", async () => {
    const { service, rows } = await setup({ "display.dimAfterSeconds": 30 });
    expect(service.current().display.dimAfterSeconds).toBe(30);
    await service.patch({ reset: ["display.dimAfterSeconds"] });
    expect(rows.size).toBe(0);
    expect(service.current().display.dimAfterSeconds).toBe(
      DEFAULT_SETTINGS.display.dimAfterSeconds,
    );
  });

  test("壊れた保存値があっても初期値で起動する", async () => {
    const { service } = await setup({ "recognition.matchThreshold": "abc", "old.key": true });
    expect(service.current()).toEqual(DEFAULT_SETTINGS);
    expect(service.snapshot().overridden).toEqual([]);
  });

  test("履歴ではトークンを伏せる", async () => {
    const { service } = await setup();
    await service.patch({ set: { "upstream.apiToken": "Bearer secret" } });
    const [revision] = await service.revisions(10);
    expect(revision?.before).toBeNull();
    expect(revision?.after).toBe(SECRET_MASK);
  });

  test("キオスクへ送る値ではトークンを伏せ、サーバーの中では本当の値を使う", async () => {
    const { service } = await setup();
    // 入れていないときは空のまま(未設定と分かるようにする)
    expect(service.snapshot().values.upstream.apiToken).toBe("");

    const result = await service.patch({ set: { "upstream.apiToken": "Bearer secret" } });
    expect(result.ok && result.snapshot.values.upstream.apiToken).toBe(SECRET_MASK);
    expect(service.snapshot().values.upstream.apiToken).toBe(SECRET_MASK);
    expect(JSON.stringify(service.snapshot())).not.toContain("Bearer secret");
    expect(service.current().upstream.apiToken).toBe("Bearer secret");
    // ほかの値は伏せない
    expect(service.snapshot().values.upstream.requestTimeoutMs).toBe(
      DEFAULT_SETTINGS.upstream.requestTimeoutMs,
    );
  });

  test("伏せた値がそのまま戻ってきたら、保存してあるトークンを残す", async () => {
    const { service, rows, events } = await setup({ "upstream.apiToken": "Bearer old" });
    // 設定画面がほかの項目と一緒に、伏せた値を送ってきた場合
    const result = await service.patch({
      set: { "upstream.apiToken": SECRET_MASK, "upstream.requestTimeoutMs": 5000 },
    });
    expect(result.ok).toBe(true);
    expect(rows.get("upstream.apiToken")).toBe("Bearer old");
    expect(service.current().upstream.apiToken).toBe("Bearer old");
    expect(events).toEqual([["upstream.requestTimeoutMs"]]);

    // 伏せた値だけなら何も変わらない
    await service.patch({ set: { "upstream.apiToken": SECRET_MASK } });
    expect(events).toHaveLength(1);
  });

  test("新しいトークンを入れれば入れ替わり、空にすれば消える", async () => {
    const { service, rows } = await setup({ "upstream.apiToken": "Bearer old" });
    await service.patch({ set: { "upstream.apiToken": "Bearer new" } });
    expect(service.current().upstream.apiToken).toBe("Bearer new");

    await service.patch({ set: { "upstream.apiToken": "" } });
    expect(rows.has("upstream.apiToken")).toBe(false);
    expect(service.current().upstream.apiToken).toBe("");
    expect(service.snapshot().values.upstream.apiToken).toBe("");
  });
});
