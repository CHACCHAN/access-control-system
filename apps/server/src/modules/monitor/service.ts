import type { MonitorSample, NetworkInterfaceStatus, UpstreamReachability } from "@acs/contracts";
import type { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import {
  type CpuTimes,
  cpuUsage,
  isHidden,
  type NetCounters,
  parsePrefixes,
  perSecond,
} from "./compute";
import type { MonitorSources } from "./sources";

export interface MonitorService {
  /** 最後に取った状態。まだ 1 度も取っていなければ null */
  latest(): MonitorSample | null;
  /** 今すぐ 1 回取る(テストと起動直後用) */
  sampleNow(): Promise<MonitorSample>;
  /** 上流 API に届くかを今すぐ確かめる */
  checkUpstreamNow(): Promise<UpstreamReachability>;
  start(): void;
  stop(): void;
}

interface Deps {
  settings: SettingsService;
  bus: EventBus;
  sources: MonitorSources;
  fetch?: typeof fetch;
  now?: () => number;
}

/**
 * キオスク本体の状態を、設定の間隔ごとに取って配る。
 * 使用率や通信速度は前回との差から出すので、取るたびに前回の値を覚えておく。
 */
export function createMonitorService(deps: Deps): MonitorService {
  const { settings, bus, sources } = deps;
  const fetchImpl = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;

  let latest: MonitorSample | null = null;
  let prevCpu: CpuTimes | null = null;
  let prevNet: { at: number; counters: Map<string, NetCounters> } | null = null;
  let upstream: UpstreamReachability = { status: "unconfigured" };
  let sampleTimer: ReturnType<typeof setTimeout> | undefined;
  let upstreamTimer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let unsubscribe: (() => void) | undefined;

  async function readInterfaces(at: number): Promise<NetworkInterfaceStatus[]> {
    const hidden = parsePrefixes(settings.current().monitor.hiddenInterfaces);
    const counters = await sources.netCounters();
    const addresses = sources.addresses();
    const seconds = prevNet ? (at - prevNet.at) / 1000 : 0;
    const names = [...new Set([...counters.keys(), ...Object.keys(addresses)])]
      .filter((name) => !isHidden(name, hidden))
      .sort();

    const result = await Promise.all(
      names.map(async (name): Promise<NetworkInterfaceStatus> => {
        const list = addresses[name] ?? [];
        const mac = list.find((a) => a.mac && a.mac !== "00:00:00:00:00:00")?.mac ?? null;
        const link = await sources.linkState(name);
        const current = counters.get(name);
        const previous = prevNet?.counters.get(name);
        return {
          name,
          state: link.state,
          mac,
          ipv4: list.filter((a) => a.family === "IPv4").map((a) => a.address),
          ipv6: list.filter((a) => a.family === "IPv6").map((a) => a.address),
          speedMbps: link.speedMbps,
          rxBytesPerSec: perSecond(previous?.rxBytes, current?.rxBytes, seconds),
          txBytesPerSec: perSecond(previous?.txBytes, current?.txBytes, seconds),
        };
      }),
    );
    prevNet = { at, counters };
    return result;
  }

  async function sampleNow(): Promise<MonitorSample> {
    const at = now();
    const [cpuTimes, temperatureC, memory, interfaces, gateway] = await Promise.all([
      sources.cpuTimes(),
      sources.temperatureC(),
      sources.memory(),
      readInterfaces(at),
      sources.gateway(),
    ]);
    const usage = cpuUsage(prevCpu, cpuTimes);
    prevCpu = cpuTimes;
    const { model, cores } = sources.cpuModel();

    latest = {
      at: new Date(at).toISOString(),
      hostname: sources.hostname(),
      uptimeSeconds: Math.round(sources.uptimeSeconds()),
      cpu: { usage, cores, model, loadAverage: sources.loadAverage(), temperatureC },
      memory: {
        ...memory,
        usage: memory.totalBytes > 0 ? 1 - memory.availableBytes / memory.totalBytes : 0,
      },
      network: { interfaces, gateway, upstream },
    };
    await bus.emit("monitor.sampled", { sample: latest });
    return latest;
  }

  async function checkUpstreamNow(): Promise<UpstreamReachability> {
    const { membersEndpoint, apiToken, requestTimeoutMs } = settings.current().upstream;
    if (!membersEndpoint) {
      upstream = { status: "unconfigured" };
      return upstream;
    }
    if (upstream.status === "unconfigured") upstream = { status: "checking" };
    const started = performance.now();
    const checkedAt = () => new Date(now()).toISOString();
    try {
      // 届くかどうかだけを見るので、HEAD で本文は受け取らない。どの HTTP ステータスでも「届いた」とする
      const res = await fetchImpl(membersEndpoint, {
        method: "HEAD",
        headers: apiToken ? { Authorization: apiToken } : undefined,
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      upstream = {
        status: "reachable",
        latencyMs: Math.round(performance.now() - started),
        httpStatus: res.status,
        checkedAt: checkedAt(),
      };
    } catch (error) {
      upstream = {
        status: "unreachable",
        error: error instanceof Error ? error.message : String(error),
        checkedAt: checkedAt(),
      };
    }
    return upstream;
  }

  // 間隔は毎回設定から読むので、設定を変えれば次の回から反映される
  const sampleLoop = async () => {
    try {
      await sampleNow();
    } catch (error) {
      console.error("[monitor] 状態を取れませんでした", error);
    }
    if (running) {
      sampleTimer = setTimeout(sampleLoop, settings.current().monitor.intervalSeconds * 1000);
    }
  };

  const upstreamLoop = async () => {
    await checkUpstreamNow();
    if (running) {
      upstreamTimer = setTimeout(
        upstreamLoop,
        settings.current().monitor.upstreamCheckSeconds * 1000,
      );
    }
  };

  return {
    latest: () => latest,
    sampleNow,
    checkUpstreamNow,
    start() {
      if (running) return;
      running = true;
      // 上流の接続先を変えたら、間隔を待たずにすぐ確かめ直す
      unsubscribe = bus.on("settings.changed", ({ keys }) => {
        if (!keys.some((key) => key.startsWith("upstream."))) return;
        clearTimeout(upstreamTimer);
        void upstreamLoop();
      });
      void sampleLoop();
      void upstreamLoop();
    },
    stop() {
      running = false;
      clearTimeout(sampleTimer);
      clearTimeout(upstreamTimer);
      unsubscribe?.();
    },
  };
}
