import { z } from "zod";
import "./meta";

export interface SectionInfo {
  /** 設定画面に出すセクション名 */
  title: string;
  description?: string;
}

export interface SectionDefinition<Shape extends z.ZodRawShape> extends SectionInfo {
  fields: Shape;
  schema: z.ZodObject<Shape>;
}

/**
 * 設定のセクションを定義する。各フィールドには必ず `.default()` を付けること
 * (DB には初期値から変更した項目だけを保存するため)。
 */
export function defineSection<Shape extends z.ZodRawShape>(
  info: SectionInfo,
  fields: Shape,
): SectionDefinition<Shape> {
  return { ...info, fields, schema: z.object(fields) };
}
