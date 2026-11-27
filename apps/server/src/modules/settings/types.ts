import type {
  SettingRevisionDto,
  Settings,
  SettingsErrors,
  SettingsPatch,
  SettingsSnapshot,
} from "@acs/contracts";

/** settings モジュールの公開インターフェース。ほかのモジュールと routes はこれだけを見る。 */
export interface SettingsService {
  /** 今有効な設定 */
  current(): Settings;
  snapshot(): SettingsSnapshot;
  patch(patch: SettingsPatch): Promise<PatchResult>;
  revisions(limit: number): Promise<SettingRevisionDto[]>;
}

export type PatchResult =
  | { ok: true; snapshot: SettingsSnapshot }
  | { ok: false; errors: SettingsErrors };
