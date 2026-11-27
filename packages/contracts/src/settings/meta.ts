/**
 * 設定項目に付けるメタ情報。設定画面はこれと zod の型から入力部品を自動で選ぶ。
 * zod の `.meta()` に渡せるキーを拡張している。
 */
declare module "zod" {
  interface GlobalMeta {
    /** 入力部品の指定。省略すると型から自動で選ぶ */
    ui?: "slider" | "secret" | "textarea" | "time" | "url" | "color";
    /** 値の単位(表示用) */
    unit?: string;
    /** 数値入力の刻み幅 */
    step?: number;
    /** 選択肢(enum)の表示名 */
    enumLabels?: Record<string, string>;
  }
}

export {};
