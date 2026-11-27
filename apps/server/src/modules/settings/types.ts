import type {
  SettingRevisionDto,
  Settings,
  SettingsErrors,
  SettingsPatch,
  SettingsSnapshot,
} from "@acs/contracts";

/** settings モジュールの公開インターフェース。ほかのモジュールと routes はこれだけを見る。 */
export interface SettingsService {
  /** 今有効な設定。秘密の値(API トークンなど)も本当の値が入っている。サーバーの中だけで使う */
  current(): Settings;
  /** キオスクへ送る形(GET /api/settings と settings.changed)。秘密の値は SECRET_MASK に伏せる */
  snapshot(): SettingsSnapshot;
  patch(patch: SettingsPatch): Promise<PatchResult>;
  revisions(limit: number): Promise<SettingRevisionDto[]>;
}

export type PatchResult =
  | { ok: true; snapshot: SettingsSnapshot }
  | { ok: false; errors: SettingsErrors };
