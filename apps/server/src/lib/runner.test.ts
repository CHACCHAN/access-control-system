import { describe, expect, test } from "bun:test";
import { createRunner } from "./runner";

/** 終わるタイミングを外から決められる処理 */
function gatedTask(result: () => number | undefined = () => undefined) {
  let runs = 0;
  let active = 0;
  let maxActive = 0;
  let release: (() => void) | undefined;
  const task = async () => {
    runs += 1;
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    active -= 1;
    return result();
  };
  return {
    task,
    get runs() {
      return runs;
    },
    get maxActive() {
      return maxActive;
    },
    finish() {
      release?.();
      release = undefined;
    },
  };
}

describe("createRunner", () => {
  test("走っている途中の trigger は、終わったあとの 1 回にまとめる", async () => {
    const gate = gatedTask();
    const runner = createRunner({ name: "test", task: gate.task, interval: () => 60_000 });
    runner.start();
    const waits = [runner.trigger(), runner.trigger(), runner.trigger()];
    expect(gate.runs).toBe(1);
    gate.finish();
    await Bun.sleep(0);
    expect(gate.runs).toBe(2);
    gate.finish();
    await Promise.all(waits);
    expect(gate.runs).toBe(2);
    expect(gate.maxActive).toBe(1);
    runner.stop();
  });

  test("task が返したミリ秒あとに次を走らせる。返さなければ interval", async () => {
    let calls = 0;
    const runner = createRunner({
      name: "test",
      task: async () => {
        calls += 1;
        return calls === 1 ? 5 : undefined;
      },
      interval: () => 60_000,
    });
    runner.start();
    await Bun.sleep(40);
    expect(calls).toBe(2);
    runner.stop();
  });

  test("失敗しても次を予約し、stop のあとは走らせない", async () => {
    let calls = 0;
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      const runner = createRunner({
        name: "test",
        task: async () => {
          calls += 1;
          throw new Error("boom");
        },
        interval: () => 5,
      });
      runner.start();
      await Bun.sleep(40);
      runner.stop();
      const stoppedAt = calls;
      expect(stoppedAt).toBeGreaterThan(1);
      await Bun.sleep(30);
      expect(calls).toBe(stoppedAt);
      await runner.trigger();
      expect(calls).toBe(stoppedAt);
      expect(errors.length).toBe(stoppedAt);
    } finally {
      console.error = original;
    }
  });
});
