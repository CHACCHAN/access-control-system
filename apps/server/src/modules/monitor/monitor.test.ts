import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS, type Settings } from "@acs/contracts";
import { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import {
  cpuUsage,
  isHidden,
  parseDefaultGateway,
  parseMeminfo,
  parseNetDev,
  parsePrefixes,
  parseProcStat,
  perSecond,
} from "./compute";
import { createLoop, createMonitorService } from "./service";
import type { MonitorSources } from "./sources";

describe("compute", () => {
  test("/proc/stat から CPU 使用率を出す", () => {
    const a = parseProcStat("cpu  100 0 100 700 100 0 0 0 0 0\ncpu0 1 2 3 4\n");
    const b = parseProcStat("cpu  200 0 200 1300 100 0 0 0 0 0\n");
    expect(a).toEqual({ idle: 800, total: 1000 });
    // 800 増えたうち idle は 600 → 使用率 25%
    expect(cpuUsage(a, b)).toBeCloseTo(0.25);
    expect(cpuUsage(null, b)).toBeNull();
    expect(cpuUsage(b, b)).toBeNull();
  });

  test("/proc/meminfo は MemAvailable を使い、なければ MemFree", () => {
    expect(parseMeminfo("MemTotal: 1000 kB\nMemFree: 100 kB\nMemAvailable: 400 kB\n")).toEqual({
      totalBytes: 1024000,
      availableBytes: 409600,
    });
    expect(parseMeminfo("MemTotal: 1000 kB\nMemFree: 100 kB\n")?.availableBytes).toBe(102400);
    expect(parseMeminfo("")).toBeNull();
  });

  test("/proc/net/dev から送受信量を読む", () => {
    const text = [
      "Inter-|   Receive |  Transmit",
      " face |bytes packets ...",
      "    lo: 500 1 0 0 0 0 0 0 500 1 0 0 0 0 0 0",
      "  eth0: 838695541 167997 0 0 0 0 0 0 75614823 131426 0 0 0 0 0 0",
    ].join("\n");
    const counters = parseNetDev(text);
    expect(counters.get("eth0")).toEqual({ rxBytes: 838695541, txBytes: 75614823 });
    expect(counters.get("lo")).toEqual({ rxBytes: 500, txBytes: 500 });
  });

  test("/proc/net/route から既定のゲートウェイを読む", () => {
    const text = [
      "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask",
      "eth0\t000017AC\t00000000\t0001\t0\t0\t0\t0000FFFF",
      "eth0\t00000000\t010017AC\t0003\t0\t0\t0\t00000000",
    ].join("\n");
    expect(parseDefaultGateway(text)).toBe("172.23.0.1");
    expect(parseDefaultGateway("Iface\tDestination\n")).toBeNull();
  });

  test("毎秒の量と、隠すインターフェースの判定", () => {
    expect(perSecond(100, 400, 3)).toBe(100);
    expect(perSecond(undefined, 400, 3)).toBeNull();
    // カウンターが戻った(再起動など)ときは出さない
    expect(perSecond(400, 100, 3)).toBeNull();
    const prefixes = parsePrefixes(" lo, docker ,, veth");
    expect(prefixes).toEqual(["lo", "docker", "veth"]);
    expect(isHidden("docker0", prefixes)).toBe(true);
    expect(isHidden("eno1", prefixes)).toBe(false);
  });
});

function fakeSettings(patch: (s: Settings) => void = () => {}): SettingsService {
  const settings = structuredClone(DEFAULT_SETTINGS);
  patch(settings);
  return {
    current: () => settings,
    snapshot: () => ({ values: settings, overridden: [] }),
    patch: async () => ({ ok: true, snapshot: { values: settings, overridden: [] } }),
    revisions: async () => [],
  };
}

function fakeSources(): MonitorSources & { tick: () => void } {
  let step = 0;
  return {
    tick: () => {
      step += 1;
    },
    hostname: () => "kiosk",
    uptimeSeconds: () => 3600.4,
    cpuModel: () => ({ model: "Intel(R) Core(TM) i7-3770", cores: 8 }),
    loadAverage: () => [0.5, 0.4, 0.3],
    cpuTimes: async () => ({ idle: 800 + step * 600, total: 1000 + step * 800 }),
    temperatureC: async () => null,
    memory: async () => ({ totalBytes: 16_000, availableBytes: 12_000 }),
    netCounters: async () =>
      new Map([
        ["eno1", { rxBytes: 1000 + step * 3000, txBytes: 500 + step * 300 }],
        ["docker0", { rxBytes: 0, txBytes: 0 }],
      ]),
    addresses: () => ({
      eno1: [
        { family: "IPv4", address: "192.168.1.20", mac: "aa:bb:cc:dd:ee:ff", internal: false },
        { family: "IPv6", address: "fe80::1", mac: "aa:bb:cc:dd:ee:ff", internal: false },
      ],
    }),
    linkState: async () => ({ state: "up", speedMbps: 1000 }),
    gateway: async () => "192.168.1.1",
  };
}

describe("monitor service", () => {
  test("2 回目の取得で CPU 使用率と通信速度が出る。隠す設定のインターフェースは出さない", async () => {
    const sources = fakeSources();
    let clock = 0;
    const samples: number[] = [];
    const bus = new EventBus();
    bus.on("monitor.sampled", () => {
      samples.push(1);
    });
    const monitor = createMonitorService({
      settings: fakeSettings(),
      bus,
      sources,
      now: () => clock,
    });

    const first = await monitor.sampleNow();
    expect(first.cpu.usage).toBeNull();
    expect(first.memory.usage).toBeCloseTo(0.25);
    expect(first.network.interfaces.map((i) => i.name)).toEqual(["eno1"]);
    expect(first.network.interfaces[0]?.rxBytesPerSec).toBeNull();

    sources.tick();
    clock += 3000;
    const second = await monitor.sampleNow();
    expect(second.cpu.usage).toBeCloseTo(0.25);
    expect(second.network.interfaces[0]).toMatchObject({
      ipv4: ["192.168.1.20"],
      ipv6: ["fe80::1"],
      mac: "aa:bb:cc:dd:ee:ff",
      rxBytesPerSec: 1000,
      txBytesPerSec: 100,
    });
    expect(second.network.gateway).toBe("192.168.1.1");
    expect(samples).toHaveLength(2);
    expect(monitor.latest()).toBe(second);
  });

  test("上流 API の URL がなければ未設定。あれば HEAD で確かめる", async () => {
    const unconfigured = createMonitorService({
      settings: fakeSettings(),
      bus: new EventBus(),
      sources: fakeSources(),
    });
    expect(await unconfigured.checkUpstreamNow()).toEqual({ status: "unconfigured" });

    const calls: { url: string; init?: RequestInit }[] = [];
    const reachable = createMonitorService({
      settings: fakeSettings((s) => {
        s.upstream.membersEndpoint = "https://upstream.example/members";
        s.upstream.apiToken = "Bearer x";
      }),
      bus: new EventBus(),
      sources: fakeSources(),
      fetch: (async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        return new Response(null, { status: 405 });
      }) as typeof fetch,
    });
    const result = await reachable.checkUpstreamNow();
    expect(result).toMatchObject({ status: "reachable", httpStatus: 405 });
    expect(calls[0]?.init?.method).toBe("HEAD");
    expect(calls[0]?.init?.headers).toEqual({ Authorization: "Bearer x" });

    const failing = createMonitorService({
      settings: fakeSettings((s) => {
        s.upstream.membersEndpoint = "https://upstream.example/members";
      }),
      bus: new EventBus(),
      sources: fakeSources(),
      fetch: (async () => {
        throw new Error("connect ECONNREFUSED");
      }) as unknown as typeof fetch,
    });
    expect(await failing.checkUpstreamNow()).toMatchObject({
      status: "unreachable",
      error: "connect ECONNREFUSED",
    });
  });

  test("確かめている途中に設定を続けて変えても、上流の確認のループは 1 本だけ", async () => {
    const settings = fakeSettings((s) => {
      s.upstream.membersEndpoint = "https://upstream.example/members";
    });
    // 次の確認を予約するときだけ間隔を読むので、読んだ回数 = 予約したタイマーの数
    let scheduled = 0;
    const monitorSettings = settings.current().monitor;
    Object.defineProperty(monitorSettings, "upstreamCheckSeconds", {
      get: () => {
        scheduled += 1;
        return 30;
      },
    });
    const pending = deferredFetch();
    const bus = new EventBus();
    const monitor = createMonitorService({
      settings,
      bus,
      sources: fakeSources(),
      fetch: pending.fetch,
    });

    monitor.start();
    await flush();
    expect(pending.calls).toHaveLength(1);
    // 1 回目の確認が終わる前に、上流の設定を 2 回変える
    await bus.emit("settings.changed", { keys: ["upstream.apiToken"] });
    await bus.emit("settings.changed", { keys: ["upstream.membersEndpoint"] });
    // 上流と関係のない設定では確かめ直さない
    await bus.emit("settings.changed", { keys: ["sound.volume"] });
    expect(pending.calls).toHaveLength(3);

    pending.resolveAll();
    await flush();
    expect(scheduled).toBe(1);
    monitor.stop();
  });

  test("古い接続先の結果が後から届いても、新しい結果を上書きしない", async () => {
    const settings = fakeSettings((s) => {
      s.upstream.membersEndpoint = "https://old.example/members";
    });
    const pending = deferredFetch();
    const monitor = createMonitorService({
      settings,
      bus: new EventBus(),
      sources: fakeSources(),
      fetch: pending.fetch,
    });

    const oldCheck = monitor.checkUpstreamNow();
    settings.current().upstream.membersEndpoint = "https://new.example/members";
    const newCheck = monitor.checkUpstreamNow();
    await flush();
    pending.resolve(1, 204);
    await newCheck;
    pending.resolve(0, 500);
    await oldCheck;

    const sample = await monitor.sampleNow();
    expect(sample.network.upstream).toMatchObject({ status: "reachable", httpStatus: 204 });
  });
});

describe("createLoop", () => {
  test("途中で runNow しても次の予約は 1 つだけ。stop のあとは予約しない", async () => {
    const tasks: (() => void)[] = [];
    let scheduled = 0;
    const loop = createLoop(
      () => new Promise<void>((resolve) => tasks.push(resolve)),
      () => {
        scheduled += 1;
        return 60_000;
      },
    );

    loop.start();
    loop.start(); // 2 回目の start は何もしない
    loop.runNow();
    loop.runNow();
    expect(tasks).toHaveLength(3);
    for (const resolve of tasks) resolve();
    await flush();
    expect(scheduled).toBe(1);

    // 走っている途中で止めたら、終わっても次を予約しない
    loop.runNow();
    loop.stop();
    tasks.at(-1)?.();
    await flush();
    expect(scheduled).toBe(1);
    // 止めたあとの runNow は何もしない
    loop.runNow();
    expect(tasks).toHaveLength(4);
  });
});

/** 応答を手で返す fetch。呼ばれた順に resolve(番号) で返す */
function deferredFetch() {
  const calls: { url: string; respond: (status: number) => void }[] = [];
  const fetch = ((url: string) =>
    new Promise<Response>((resolve) => {
      calls.push({ url, respond: (status) => resolve(new Response(null, { status })) });
    })) as unknown as typeof globalThis.fetch;
  return {
    calls,
    fetch,
    resolve: (index: number, status = 200) => calls[index]?.respond(status),
    resolveAll: () => {
      for (const call of calls) call.respond(200);
    },
  };
}

/** 待っている Promise の続きを走らせる */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
