import type { SettingKey } from "@acs/contracts";
import type { Prisma } from "../../generated/prisma/client";
import type { Db } from "../../lib/db";

export interface SettingChange {
  key: SettingKey;
  /** null は初期値(行を消す) */
  before: unknown;
  after: unknown;
}

const toJson = (value: unknown) => value as Prisma.InputJsonValue;

export function createSettingsRepository(db: Db) {
  return {
    async loadOverrides(): Promise<Record<string, unknown>> {
      const rows = await db.setting.findMany();
      return Object.fromEntries(rows.map((row) => [row.key, row.value]));
    },

    /** 上書き値の更新と履歴の追加を 1 トランザクションで行う */
    async applyChanges(changes: SettingChange[]): Promise<void> {
      await db.$transaction(async (tx) => {
        for (const { key, before, after } of changes) {
          if (after === null) {
            await tx.setting.deleteMany({ where: { key } });
          } else {
            await tx.setting.upsert({
              where: { key },
              create: { key, value: toJson(after) },
              update: { value: toJson(after) },
            });
          }
          await tx.settingRevision.create({
            data: {
              key,
              before: before === null ? undefined : toJson(before),
              after: after === null ? undefined : toJson(after),
            },
          });
        }
      });
    },

    async listRevisions(limit: number) {
      return db.settingRevision.findMany({ orderBy: { id: "desc" }, take: limit });
    },
  };
}

export type SettingsRepository = ReturnType<typeof createSettingsRepository>;
