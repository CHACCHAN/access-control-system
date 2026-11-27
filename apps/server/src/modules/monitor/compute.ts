/**
 * /proc や /sys の中身を読み解く関数と、2 回の取得の差から使用率や速度を出す関数。
 * どれも入出力を持たないので、そのままテストできる。
 */

export interface CpuTimes {
  /** 何もしていなかった時間(idle + iowait) */
  idle: number;
  total: number;
}

/** /proc/stat の先頭行(全コアの合計)を読む */
export function parseProcStat(text: string): CpuTimes | null {
  const line = text.split("\n").find((l) => l.startsWith("cpu "));
  if (!line) return null;
  // user nice system idle iowait irq softirq steal(guest は user に含まれるので足さない)
  const fields = line.trim().split(/\s+/).slice(1, 9).map(Number);
  if (fields.length < 4 || fields.some(Number.isNaN)) return null;
  const idle = (fields[3] ?? 0) + (fields[4] ?? 0);
  const total = fields.reduce((sum, v) => sum + v, 0);
  return { idle, total };
}

/** 2 回の取得のあいだの CPU 使用率(0〜1)。比べられないときは null */
export function cpuUsage(prev: CpuTimes | null, next: CpuTimes | null): number | null {
  if (!prev || !next) return null;
  const total = next.total - prev.total;
  if (total <= 0) return null;
  const busy = 1 - (next.idle - prev.idle) / total;
  return Math.min(1, Math.max(0, busy));
}

/** /proc/meminfo から全体量と、すぐに使える量(MemAvailable)を読む */
export function parseMeminfo(text: string): { totalBytes: number; availableBytes: number } | null {
  const kb = (key: string) => {
    const match = text.match(new RegExp(`^${key}:\\s+(\\d+)\\s*kB`, "m"));
    return match ? Number(match[1]) * 1024 : null;
  };
  const totalBytes = kb("MemTotal");
  const availableBytes = kb("MemAvailable") ?? kb("MemFree");
  if (totalBytes === null || availableBytes === null) return null;
  return { totalBytes, availableBytes };
}

export interface NetCounters {
  rxBytes: number;
  txBytes: number;
}

/** /proc/net/dev からインターフェースごとの送受信量の累計を読む */
export function parseNetDev(text: string): Map<string, NetCounters> {
  const result = new Map<string, NetCounters>();
  for (const line of text.split("\n").slice(2)) {
    const [name, rest] = line.split(":");
    if (!name || !rest) continue;
    const fields = rest.trim().split(/\s+/).map(Number);
    const rxBytes = fields[0];
    const txBytes = fields[8];
    if (rxBytes === undefined || txBytes === undefined) continue;
    result.set(name.trim(), { rxBytes, txBytes });
  }
  return result;
}

/** /proc/net/route から既定のゲートウェイ(IPv4)を読む */
export function parseDefaultGateway(text: string): string | null {
  for (const line of text.split("\n").slice(1)) {
    const [, destination, gateway, flags] = line.trim().split(/\s+/);
    if (destination !== "00000000" || !gateway || !flags) continue;
    // RTF_GATEWAY(0x2)が立っている経路だけ
    if ((Number.parseInt(flags, 16) & 0x2) === 0) continue;
    // 16 進のリトルエンディアンなので、後ろから 2 桁ずつ読む
    const bytes = gateway.match(/../g)?.map((h) => Number.parseInt(h, 16));
    if (bytes?.length !== 4) continue;
    return bytes.reverse().join(".");
  }
  return null;
}

/** 累計値 2 つから、1 秒あたりの量を出す。比べられないときは null */
export function perSecond(prev: number | undefined, next: number | undefined, seconds: number) {
  if (prev === undefined || next === undefined || seconds <= 0 || next < prev) return null;
  return (next - prev) / seconds;
}

/** 設定の「表示しないネットワーク」(カンマ区切り)を前方一致の一覧にする */
export function parsePrefixes(setting: string): string[] {
  return setting
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export const isHidden = (name: string, prefixes: string[]) =>
  prefixes.some((prefix) => name.startsWith(prefix));
