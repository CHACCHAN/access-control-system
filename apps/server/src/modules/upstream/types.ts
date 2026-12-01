import type { UpstreamStatus } from "@acs/contracts";

/** upstream モジュールの公開インターフェース */
export interface UpstreamService {
  status(): UpstreamStatus;
  /** 全件同期を今すぐ行い、終わったあとの状態を返す */
  syncNow(): Promise<UpstreamStatus>;
  /** 上流に断られて止めている仕事を、すべて送り直す */
  retryFailed(): Promise<UpstreamStatus>;
  start(): void;
  stop(): void;
}
