/**
 * キオスク本体(ホスト)の状態。サーバーの monitor モジュールが一定間隔で取り、
 * GET /api/monitor と WebSocket の "monitor.sample" で配る。
 */

export interface NetworkInterfaceStatus {
  name: string;
  /** /sys/class/net/<name>/operstate。読めない環境では unknown */
  state: "up" | "down" | "unknown";
  mac: string | null;
  ipv4: string[];
  ipv6: string[];
  /** リンク速度。無線や仮想インターフェースでは取れないことがある */
  speedMbps: number | null;
  /** 前回の取得からの平均。初回は null */
  rxBytesPerSec: number | null;
  txBytesPerSec: number | null;
}

export type UpstreamReachability =
  | { status: "unconfigured" }
  | { status: "checking" }
  | { status: "reachable"; latencyMs: number; httpStatus: number; checkedAt: string }
  | { status: "unreachable"; error: string; checkedAt: string };

export interface MonitorSample {
  /** 取得した時刻(ISO 8601) */
  at: string;
  hostname: string;
  uptimeSeconds: number;
  cpu: {
    /** 0〜1。前回の取得からの平均なので、初回は null */
    usage: number | null;
    cores: number;
    model: string;
    loadAverage: [number, number, number];
    /** 取れない環境では null */
    temperatureC: number | null;
  };
  memory: {
    totalBytes: number;
    /** すぐに使える量(MemAvailable) */
    availableBytes: number;
    /** 0〜1 */
    usage: number;
  };
  network: {
    interfaces: NetworkInterfaceStatus[];
    gateway: string | null;
    upstream: UpstreamReachability;
  };
}
