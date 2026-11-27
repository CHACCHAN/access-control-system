/** 1 秒あたりのバイト数を、通信速度の表記(bps)にする */
export function formatBitRate(bytesPerSec: number | null): string {
  if (bytesPerSec === null) return "—";
  const bits = bytesPerSec * 8;
  if (bits >= 1e9) return `${(bits / 1e9).toFixed(1)} Gbps`;
  if (bits >= 1e6) return `${(bits / 1e6).toFixed(1)} Mbps`;
  if (bits >= 1e3) return `${Math.round(bits / 1e3)} kbps`;
  return `${Math.round(bits)} bps`;
}

/** バイト数を GB にする(小数 1 桁) */
export const formatGigabytes = (bytes: number) => (bytes / 1024 ** 3).toFixed(1);

/** 0〜1 を百分率の整数にする */
export const formatPercent = (ratio: number | null) =>
  ratio === null ? "—" : `${Math.round(ratio * 100)}`;
