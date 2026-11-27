import { readdir, readFile } from "node:fs/promises";
import os from "node:os";
import {
  type CpuTimes,
  type NetCounters,
  parseDefaultGateway,
  parseMeminfo,
  parseNetDev,
  parseProcStat,
} from "./compute";

/**
 * ホストの状態を読む先。Linux では /proc と /sys を直接読む。
 * コンテナの中でも /proc/stat と /proc/meminfo はホスト全体の値になる。
 * ネットワークはコンテナ自身のものが見えるので、ホストの IP を出すには
 * サーバーをホストのネットワークで動かす(docs/system/kiosk-operations.md)。
 */
export interface MonitorSources {
  hostname(): string;
  uptimeSeconds(): number;
  cpuModel(): { model: string; cores: number };
  loadAverage(): [number, number, number];
  cpuTimes(): Promise<CpuTimes | null>;
  temperatureC(): Promise<number | null>;
  memory(): Promise<{ totalBytes: number; availableBytes: number }>;
  netCounters(): Promise<Map<string, NetCounters>>;
  addresses(): Record<
    string,
    { family: string; address: string; mac: string; internal: boolean }[]
  >;
  linkState(name: string): Promise<{ state: "up" | "down" | "unknown"; speedMbps: number | null }>;
  gateway(): Promise<string | null>;
}

const readText = async (path: string) => {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
};

const readNumber = async (path: string) => {
  const text = await readText(path);
  const value = text === null ? Number.NaN : Number(text.trim());
  return Number.isFinite(value) ? value : null;
};

/** CPU の温度。coretemp などの hwmon を優先し、なければ thermal_zone の最高値 */
async function readTemperature(): Promise<number | null> {
  const hwmon = await readdir("/sys/class/hwmon").catch(() => [] as string[]);
  for (const entry of hwmon) {
    const base = `/sys/class/hwmon/${entry}`;
    const name = (await readText(`${base}/name`))?.trim();
    if (name === "coretemp" || name === "k10temp" || name === "zenpower") {
      const milli = await readNumber(`${base}/temp1_input`);
      if (milli !== null) return milli / 1000;
    }
  }
  const zones = await readdir("/sys/class/thermal").catch(() => [] as string[]);
  let max: number | null = null;
  for (const zone of zones.filter((z) => z.startsWith("thermal_zone"))) {
    const milli = await readNumber(`/sys/class/thermal/${zone}/temp`);
    if (milli !== null && milli > 0) max = Math.max(max ?? 0, milli / 1000);
  }
  return max;
}

export const linuxSources: MonitorSources = {
  hostname: () => os.hostname(),
  uptimeSeconds: () => os.uptime(),
  cpuModel: () => {
    const cpus = os.cpus();
    return { model: cpus[0]?.model?.trim() ?? "", cores: cpus.length };
  },
  loadAverage: () => {
    const [a = 0, b = 0, c = 0] = os.loadavg();
    return [a, b, c];
  },
  cpuTimes: async () => {
    const text = await readText("/proc/stat");
    if (text) return parseProcStat(text);
    // /proc がない環境では os.cpus() の合計で代わりにする
    let idle = 0;
    let total = 0;
    for (const { times } of os.cpus()) {
      idle += times.idle;
      total += times.user + times.nice + times.sys + times.idle + times.irq;
    }
    return total > 0 ? { idle, total } : null;
  },
  temperatureC: readTemperature,
  memory: async () => {
    const text = await readText("/proc/meminfo");
    return (
      (text && parseMeminfo(text)) || { totalBytes: os.totalmem(), availableBytes: os.freemem() }
    );
  },
  netCounters: async () => parseNetDev((await readText("/proc/net/dev")) ?? ""),
  addresses: () => {
    const result: ReturnType<MonitorSources["addresses"]> = {};
    for (const [name, list] of Object.entries(os.networkInterfaces())) {
      result[name] = (list ?? []).map((a) => ({
        family: String(a.family),
        address: a.address,
        mac: a.mac,
        internal: a.internal,
      }));
    }
    return result;
  },
  linkState: async (name) => {
    const operstate = (await readText(`/sys/class/net/${name}/operstate`))?.trim();
    const speed = await readNumber(`/sys/class/net/${name}/speed`);
    return {
      state: operstate === "up" ? "up" : operstate === "down" ? "down" : "unknown",
      speedMbps: speed !== null && speed > 0 ? speed : null,
    };
  },
  gateway: async () => parseDefaultGateway((await readText("/proc/net/route")) ?? ""),
};
