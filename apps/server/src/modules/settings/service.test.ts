import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS } from "@acs/contracts";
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
    expect(revision?.after).toBe("********");
  });
});
