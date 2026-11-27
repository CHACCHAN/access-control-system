import {
  getFieldSchema,
  getSettingValue,
  isSettingKey,
  resolveSettings,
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

const SECRET_MASK = "********";

function isSecret(key: string): boolean {
  return isSettingKey(key) && getFieldSchema(key).meta()?.ui === "secret";
}

/** zod の出力はスキーマ順にキーが並ぶので、JSON 文字列で比較できる */
const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export async function createSettingsService(deps: {
  repository: SettingsRepository;
  bus: EventBus;
}): Promise<SettingsService> {
  const { repository, bus } = deps;

  let overrides: Record<string, unknown> = {};
  let settings: Settings;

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
  }

  await reload();

  const snapshot = (): SettingsSnapshot => ({
    values: settings,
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
      const { set, reset } = parsedPatch.data;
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
          errors[key] = parsed.error.issues.map((issue) => issue.message).join(" / ");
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
          value === null || !isSecret(row.key) ? value : SECRET_MASK;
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
