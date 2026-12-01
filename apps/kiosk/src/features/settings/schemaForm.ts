import { getFieldSchema, type SectionKey, type SettingKey, settingsSections } from "@acs/contracts";
import type { GlobalMeta } from "zod";
import { z } from "zod";

/**
 * zod スキーマ(JSON Schema に変換したもの)から、設定画面の入力部品を決める。
 * 項目を追加するときに画面のコードを書かずに済むようにするための仕組み。
 */

type JsonSchema = Record<string, unknown> & GlobalMeta;

export type FieldNode =
  | { kind: "boolean"; title: string; description?: string }
  | {
      kind: "number";
      title: string;
      description?: string;
      integer: boolean;
      min?: number;
      max?: number;
      step?: number;
      unit?: string;
      slider: boolean;
      ui?: GlobalMeta["ui"];
    }
  | {
      kind: "string";
      title: string;
      description?: string;
      ui?: GlobalMeta["ui"];
      pattern?: string;
      /** 秘密の値。サーバーからは伏せた値(SECRET_MASK)が届く */
      secret: boolean;
    }
  | {
      kind: "enum";
      title: string;
      description?: string;
      options: { value: string; label: string }[];
    }
  | {
      kind: "object";
      title: string;
      description?: string;
      ui?: GlobalMeta["ui"];
      children: { name: string; node: FieldNode }[];
    }
  | { kind: "unsupported"; title: string; description?: string };

/** JS で安全に扱える整数の上限。zod が int() に付ける上限なので、範囲指定がないのと同じ扱いにする */
const isUnbounded = (value: unknown) =>
  typeof value !== "number" || Math.abs(value) >= Number.MAX_SAFE_INTEGER;

function toNode(schema: JsonSchema, fallbackTitle: string): FieldNode {
  const title = typeof schema.title === "string" ? schema.title : fallbackTitle;
  const description = typeof schema.description === "string" ? schema.description : undefined;

  if (Array.isArray(schema.enum)) {
    const labels = schema.enumLabels ?? {};
    return {
      kind: "enum",
      title,
      description,
      options: (schema.enum as string[]).map((value) => ({ value, label: labels[value] ?? value })),
    };
  }

  switch (schema.type) {
    case "boolean":
      return { kind: "boolean", title, description };
    case "number":
    case "integer":
      return {
        kind: "number",
        title,
        description,
        integer: schema.type === "integer",
        min: isUnbounded(schema.minimum) ? undefined : (schema.minimum as number),
        max: isUnbounded(schema.maximum) ? undefined : (schema.maximum as number),
        step: schema.step,
        unit: schema.unit,
        slider: schema.ui === "slider",
        ui: schema.ui,
      };
    case "string":
      return {
        kind: "string",
        title,
        description,
        ui: schema.ui,
        pattern: typeof schema.pattern === "string" ? schema.pattern : undefined,
        secret: schema.secret === true,
      };
    case "object": {
      const properties = (schema.properties ?? {}) as Record<string, JsonSchema>;
      return {
        kind: "object",
        title,
        description,
        ui: schema.ui,
        children: Object.entries(properties).map(([name, child]) => ({
          name,
          node: toNode(child, name),
        })),
      };
    }
    default:
      return { kind: "unsupported", title, description };
  }
}

export interface FormField {
  key: SettingKey;
  node: FieldNode;
}

export interface FormSection {
  key: SectionKey;
  title: string;
  description?: string;
  fields: FormField[];
}

/** 設定画面に並べるセクションと項目の一覧 */
export const formSections: FormSection[] = Object.entries(settingsSections).map(
  ([sectionKey, section]) => ({
    key: sectionKey as SectionKey,
    title: section.title,
    description: section.description,
    fields: Object.keys(section.fields).map((field) => {
      const key = `${sectionKey}.${field}` as SettingKey;
      const json = z.toJSONSchema(getFieldSchema(key), {
        io: "input",
        unrepresentable: "any",
      }) as JsonSchema;
      return { key, node: toNode(json, field) };
    }),
  }),
);

/** キー → 項目(並べ方 layout.ts から引く) */
export const formFields: ReadonlyMap<SettingKey, FormField> = new Map(
  formSections.flatMap((section) => section.fields.map((field) => [field.key, field] as const)),
);
