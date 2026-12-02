/**
 * キオスク本体(ホスト)の操作: 更新・再起動・電源オフ・音量・ログ。
 * app はホストを直接は触らず、本番機に入れた acs-host(systemd の path ユニットで動く root のスクリプト)に頼む
 * (docs/system/host-agent.md)。
 */

/** ログの出どころ。acs-host が集める(update だけは更新のたびに acs-host が書いておく) */
export const HOST_LOG_SOURCES = [
  "app",
  "postgres",
  "voicevox",
  "redis",
  "llm",
  "kiosk",
  "chromium",
  "sway",
  "system",
  "update",
] as const;
export type HostLogSource = (typeof HOST_LOG_SOURCES)[number];

/** acs-host とつながっているか */
export type HostAgentState =
  /** app に HOST_AGENT_DIR を渡していない(開発環境など)。本体は操作できない */
  | { state: "unconfigured" }
  | { state: "checking" }
  | { state: "ready"; checkedAt: string }
  /** 依頼を置けない、または返事が来ない(acs-host を入れていない・止まっている) */
  | { state: "unreachable"; error: string; checkedAt: string };

/** GitHub のリリース */
export interface HostRelease {
  /** 先頭の v を外したバージョン(例: 2.1.0) */
  version: string;
  /** タグ(例: v2.1.0) */
  tag: string;
  name: string;
  url: string;
  publishedAt: string | null;
  /** リリースノート(Markdown のまま) */
  notes: string;
  prerelease: boolean;
}

/** リポジトリのリリースを確かめた結果 */
export type HostReleaseCheck =
  | { state: "never" }
  | { state: "checking" }
  /** latest はいちばん新しいリリース(なければ null)。newer は今のバージョンより新しいか */
  | { state: "ok"; latest: HostRelease | null; newer: boolean; checkedAt: string }
  | { state: "error"; error: string; checkedAt: string };

/**
 * 更新の段階。fetch(リリースのファイルを取り出す)→ prepare(イメージを取る)→ backup(DB の退避)→
 * host(本体のファイルを入れる)→ up(入れ替え)→ verify(確かめ)→(rollback)→ done。
 * pull・restart・health は 2.0 の acs-host が書いていたもの(前の update.json を読めるように残す)
 */
export const HOST_UPDATE_STEPS = [
  "fetch",
  "prepare",
  "backup",
  "host",
  "up",
  "verify",
  "rollback",
  "done",
  "pull",
  "restart",
  "health",
] as const;
export type HostUpdateStep = (typeof HOST_UPDATE_STEPS)[number];

/** 更新の進み具合。acs-host が state/update.json に書く */
export interface HostUpdateRun {
  state: "running" | "succeeded" | "failed" | "rolledBack";
  /** いまの(終わったときは最後の)段階 */
  step: HostUpdateStep;
  /** 更新する前のバージョン(分からなければ unknown) */
  from: string;
  to: string;
  startedAt: string;
  finishedAt: string | null;
  /** うまくいかなかった理由(HostUpdateReason)。うまくいったときは null */
  reason: string | null;
  /** 更新の前に取った DB の退避(本番機の /srv/acs/shared からの相対パス) */
  backup: string | null;
  /** 画面まわり(Sway・Chromium・自動ログイン・パッケージ)が変わり、再起動で反映する */
  rebootRequired: boolean;
}

/** 更新がうまくいかなかった理由(pull-failed・restart-failed・health-timeout は 2.0 の acs-host のもの) */
export type HostUpdateReason =
  | "fetch-failed"
  | "prepare-failed"
  | "backup-failed"
  | "host-failed"
  | "up-failed"
  | "verify-failed"
  | "rollback-failed"
  | "pull-failed"
  | "restart-failed"
  | "health-timeout";

/** 本体の音量 */
export interface HostVolume {
  /** acs-host が最後に読んだ音量(0〜100)。読めていなければ null */
  percent: number | null;
  readAt: string | null;
  /** 最後に音量を変えようとしてうまくいかなかったときの理由 */
  error: string | null;
}

export interface HostStatus {
  /** 今のバージョン(/api/health と同じ) */
  version: string;
  agent: HostAgentState;
  release: HostReleaseCheck;
  /** 最後の(今の)更新。1 度も更新していなければ null */
  update: HostUpdateRun | null;
  /** 更新ボタンを押せるか(acs-host とつながっていて、新しいリリースがあり、更新中でない) */
  canUpdate: boolean;
  volume: HostVolume;
  /** 次に定時再起動する時刻。定時再起動がオフなら null */
  nextRebootAt: string | null;
  /** 再起動・電源オフを頼んだ(まもなく止まる) */
  power: "reboot" | "poweroff" | null;
}

export interface HostLogsResponse {
  source: HostLogSource;
  text: string;
  /** 集めた時刻 */
  collectedAt: string;
}
