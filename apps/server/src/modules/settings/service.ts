import {
  getFieldSchema,
  getSettingValue,
  isSecretKey,
  isSettingKey,
  maskSecrets,
  resolveSettings,
  SECRET_MASK,
  type SettingKey,
  type Settings,
  type SettingsErrors,
  type SettingsSnapshot,
  settingsPatchSchema,
} from "@acs/contracts";
import { z } from "zod";
import type { EventBus } from "../../lib/event-bus";
import type { SettingChange, SettingsRepository } from "./repository";
import type { SettingsService } from "./types";

/** zod の出力はスキーマ順にキーが並ぶので、JSON 文字列で比較できる */
const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export async function createSettingsService(deps: {
  repository: SettingsRepository;
  bus: EventBus;
}): Promise<SettingsService> {
  const { repository, bus } = deps;

  let overrides: Record<string, unknown> = {};
  let settings: Settings;
  /** キオスクへ送る形(秘密の値を伏せたもの)。読み直すたびに作り直す */
  let publicSettings: Settings;

  async function reload() {
    const loaded = await repository.loadOverrides();
    const resolved = resolveSettings(loaded);
    if (resolved.invalidKeys.length > 0) {
      console.warn(
        `[settings] 今のスキーマに合わない保存値を無視しました: ${resolved.invalidKeys.join(", ")}`,
      );
    }
    overrides = Object.fromEntries(
      Object.entries(loaded).filter(([key]) => !resolved.invalidKeys.includes(key)),
    );
    settings = resolved.settings;
    publicSettings = maskSecrets(settings);
  }

  await reload();

  // GET /api/settings と WebSocket の settings.changed で送る形。秘密の値は伏せる
  const snapshot = (): SettingsSnapshot => ({
    values: publicSettings,
    overridden: Object.keys(overrides) as SettingKey[],
  });

  return {
    current: () => settings,
    snapshot,

    async patch(input) {
      const parsedPatch = settingsPatchSchema.safeParse(input);
      if (!parsedPatch.success) {
        return { ok: false, errors: { _: z.prettifyError(parsedPatch.error) } };
      }
      const { reset } = parsedPatch.data;
      // キオスクは秘密の値を伏せた形でしか知らない。伏せたままの値が戻ってきたら、保存してある値を残す
      const set = Object.fromEntries(
        Object.entries(parsedPatch.data.set).filter(
          ([key, value]) => !(isSecretKey(key) && value === SECRET_MASK),
        ),
      );
      const errors: SettingsErrors = {};
      const changes: SettingChange[] = [];

      const defaults = resolveSettings({}).settings;

      for (const [key, raw] of Object.entries(set)) {
        if (!isSettingKey(key)) {
          errors[key] = "存在しない設定項目です";
          continue;
        }
        const parsed = getFieldSchema(key).safeParse(raw);
        if (!parsed.success) {
          // 一覧(配列)の項目なら、何件目かを添える
          errors[key] = parsed.error.issues
            .map((issue) =>
              typeof issue.path[0] === "number"
                ? `${issue.path[0] + 1} 件目: ${issue.message}`
                : issue.message,
            )
            .join(" / ");
          continue;
        }
        const before = overrides[key] ?? null;
        // 初期値と同じ値は保存せず、行を消す(初期値が将来変わったときに追従させるため)
        const after = sameValue(parsed.data, getSettingValue(defaults, key)) ? null : parsed.data;
        if (!sameValue(before, after)) changes.push({ key, before, after });
      }

      for (const key of reset) {
        if (!isSettingKey(key)) {
          errors[key] = "存在しない設定項目です";
          continue;
        }
        if (key in set) {
          errors[key] = "同じ項目を変更と初期化の両方に指定しています";
          continue;
        }
        const before = overrides[key] ?? null;
        if (before !== null) changes.push({ key, before, after: null });
      }

      if (Object.keys(errors).length > 0) return { ok: false, errors };
      if (changes.length === 0) return { ok: true, snapshot: snapshot() };

      await repository.applyChanges(changes);
      await reload();
      await bus.emit("settings.changed", { keys: changes.map((change) => change.key) });
      return { ok: true, snapshot: snapshot() };
    },

    async revisions(limit) {
      const rows = await repository.listRevisions(limit);
      return rows.map((row) => {
        const mask = (value: unknown) =>
          value === null || !isSecretKey(row.key) ? value : SECRET_MASK;
        return {
          id: row.id,
          key: row.key,
          before: mask(row.before),
          after: mask(row.after),
          changedAt: row.changedAt.toISOString(),
        };
      });
    },
  };
}
