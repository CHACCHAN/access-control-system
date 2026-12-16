/**
 * 設定項目に付けるメタ情報。設定画面はこれと zod の型から入力部品を自動で選ぶ。
 * zod の `.meta()` に渡せるキーを拡張している。
 */
declare module "zod" {
  interface GlobalMeta {
    /** 入力部品の指定。省略すると型から自動で選ぶ */
    /** ttsSpeaker: VOICEVOX から読み込んだ話者の一覧から選ぶ */
    /** cameraResolution: 横と縦の組(object)。いまのカメラが出せる最大の大きさまでの中から選ぶ */
    /** characterModels: キャラクタのモデルの一覧(配列)。足す・消す・並べ替える */
    /** characterModel: キャラクタのモデルの ID(文字列)。いま画面にあるモデルの一覧から選ぶ */
    /** characterModelSet: キャラクタのモデルの ID の配列。いま画面にあるモデルの一覧から複数選ぶ */
    /** characterRules: キャラクタのモデルを切り替えるルールの一覧(配列) */
    /** weekdays: 曜日の配列(0 が日曜)。日〜土から複数選ぶ */
    ui?:
      | "slider"
      | "textarea"
      | "time"
      | "url"
      | "color"
      | "ttsSpeaker"
      | "cameraResolution"
      | "characterModels"
      | "characterModel"
      | "characterModelSet"
      | "characterRules"
      | "weekdays";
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
    /**
     * まとまり(object)の中の項目を、同じまとまりのほかの項目の値しだいで出す・隠す(設定画面の表示だけ)。
     * キーはほかの項目の名前。equals はその値と同じとき、minItems は配列の件数がそれ以上のときに出す。
     * 複数書くと、すべて満たすときだけ出す。隠れている間も値は残り、検証もされる
     */
    showWhen?: Record<string, { equals: unknown } | { minItems: number }>;
  }
}

export {};
