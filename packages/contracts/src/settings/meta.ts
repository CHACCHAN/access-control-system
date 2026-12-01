/**
 * 設定項目に付けるメタ情報。設定画面はこれと zod の型から入力部品を自動で選ぶ。
 * zod の `.meta()` に渡せるキーを拡張している。
 */
declare module "zod" {
  interface GlobalMeta {
    /** 入力部品の指定。省略すると型から自動で選ぶ */
    /** ttsSpeaker: VOICEVOX から読み込んだ話者の一覧から選ぶ */
    /** cameraResolution: 横と縦の組(object)。いまのカメラが出せる最大の大きさまでの中から選ぶ */
    ui?: "slider" | "textarea" | "time" | "url" | "color" | "ttsSpeaker" | "cameraResolution";
    /**
     * 秘密の値(API トークンなど)。文字列の最上位の項目にだけ付ける。
     * キオスクへ送る値(GET /api/settings、settings.changed)と変更履歴では伏せ、
     * 設定画面では伏せ字の入力にする。保存した値はサーバーのモジュールだけが読む
     */
    secret?: boolean;
    /** 値の単位(表示用) */
    unit?: string;
    /** 数値入力の刻み幅 */
    step?: number;
    /** 選択肢(enum)の表示名 */
    enumLabels?: Record<string, string>;
  }
}

export {};
