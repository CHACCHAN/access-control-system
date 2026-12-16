import { z } from "zod";
import { ATTENDANCE_STATUSES } from "../attendance";
import { checkTemplate } from "../json-template";
import { defineSection } from "./define";
import { TTS_TEXT_MAX_LENGTH } from "./limits";

/**
 * 設定項目の定義。ここに項目を足すと、設定画面・保存・検証・変更通知のすべてに反映される
 * (設定画面のどのページに出すかは apps/kiosk/src/features/settings/layout.ts で決める)。
 * コード側に値を直接書かず、必ずここを通すこと。
 */

const statusLabels = { present: "在室", away: "外出", left: "帰宅" };

const gestureTarget = z.enum([...ATTENDANCE_STATUSES, "none"]).meta({
  enumLabels: { ...statusLabels, none: "割り当てなし" },
});

/**
 * 状態ごとの文。required なら空を許さない(ボタンの文字に使うものなど)。
 * maxLength を渡すと、1 つの文の長さに上限を付ける
 */
const statusText = (
  title: string,
  description: string,
  defaults: Record<string, string>,
  required = false,
  maxLength?: number,
) => {
  const field = (label: string, fallback: string) => {
    const base = required ? z.string().trim().min(1, "空にできません") : z.string();
    return (maxLength === undefined ? base : base.max(maxLength))
      .default(fallback)
      .meta({ title: label });
  };
  return z
    .object({
      present: field("在室", defaults.present ?? ""),
      away: field("外出", defaults.away ?? ""),
      left: field("帰宅", defaults.left ?? ""),
    })
    .prefault({})
    .meta({ title, description });
};

/** 写真の初期値。キオスクに同梱したパブリックドメインの写真(出典は apps/kiosk/public/photos/CREDITS.md) */
const DEFAULT_PHOTOS = [
  "/photos/mission-control.webp",
  "/photos/eniac.webp",
  "/photos/earth.webp",
  "/photos/hamilton.webp",
];

/** キャラクタのモデル 1 つ分。ルールなどからは id で指す */

/** 「このモデルの声を使う」がオンのときだけ出す項目 */
const OWN_VOICE = { ownVoice: { equals: true } };

const characterModel = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9-]{1,32}$/, "英小文字・数字・ハイフンの 32 文字以内で入力してください")
    .default("model")
    .meta({
      title: "ID",
      description: "ほかの設定からこのモデルを指す名前。英小文字・数字・ハイフン",
    }),
  name: z.string().trim().min(1, "空にできません").max(20).default("モデル").meta({
    title: "表示名",
  }),
  url: z
    .string()
    .trim()
    .min(1, "空にできません")
    .max(500)
    .default("/characters/standard.vrm")
    .meta({
      title: "ファイル",
      description: "VRM ファイルの URL。同梱のモデルは /characters/ にある",
    }),
  height: z.number().min(0.05).max(0.95).default(0.4).meta({
    title: "画面での身長",
    description: "画面の高さに対する割合",
    ui: "slider",
    step: 0.01,
  }),
  walkSpeed: z.number().min(0.05).max(2).default(0.35).meta({
    title: "歩く速さ",
    description: "1 秒に進む距離。身長に対する割合",
    ui: "slider",
    step: 0.05,
  }),
  armAngle: z.number().min(0).max(90).default(72).meta({
    title: "腕を下ろす角度",
    description: "両腕を水平に広げた形から、どれだけ下ろすか。腕が体にめり込むときは小さくする",
    unit: "度",
    ui: "slider",
    step: 1,
  }),
  ownVoice: z.boolean().default(false).meta({
    title: "このモデルの声を使う",
    description:
      "オンにすると、このモデルが出ているときの読み上げとセリフを、下の声で読む。オフなら「読み上げ」の設定の声",
  }),
  speaker: z.number().int().min(0).default(3).meta({
    title: "声",
    description: "VOICEVOX の話者とスタイル",
    ui: "ttsSpeaker",
    showWhen: OWN_VOICE,
  }),
  speedScale: z.number().min(0.5).max(2).default(1).meta({
    title: "話す速さ",
    ui: "slider",
    step: 0.05,
    showWhen: OWN_VOICE,
  }),
  pitchScale: z.number().min(-0.15).max(0.15).default(0).meta({
    title: "声の高さ",
    ui: "slider",
    step: 0.01,
    showWhen: OWN_VOICE,
  }),
  intonationScale: z.number().min(0).max(2).default(1).meta({
    title: "抑揚",
    ui: "slider",
    step: 0.05,
    showWhen: OWN_VOICE,
  }),
});

/** キャラクタのモデルを切り替える場面。apps/kiosk と apps/server の両方で使う(character.ts) */
export const CHARACTER_SCENES = ["any", "idle", "confirm", "present", "away", "left"] as const;

/** 時刻(HH:MM)。24:00 は使わず、開始と終了が同じなら一日中とする */
const clockTime = (title: string, fallback: string, description?: string) =>
  z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM の形式で入力してください")
    .default(fallback)
    .meta({ title, description, ui: "time" });

/** モデルを切り替えるルールの 1 行。上から順に調べ、最初に当てはまったルールのモデルを出す */
const characterRule = z.object({
  scene: z
    .enum(CHARACTER_SCENES)
    .default("any")
    .meta({
      title: "場面",
      enumLabels: {
        any: "いつでも",
        idle: "歩き回っているとき",
        confirm: "本人確認の画面",
        present: "在室を選んだとき",
        away: "外出を選んだとき",
        left: "帰宅を選んだとき",
      },
    }),
  days: z.array(z.number().int().min(0).max(6)).max(7).default([0, 1, 2, 3, 4, 5, 6]).meta({
    title: "曜日",
    description: "選んだ曜日だけ当てはまる。夜中の 0 時をまたぐ時間帯でも、その時刻の曜日で見る",
    ui: "weekdays",
  }),
  from: clockTime("始まり", "00:00"),
  to: clockTime(
    "終わり",
    "00:00",
    "始まりと同じなら一日中。始まりより早ければ、夜中の 0 時をまたぐ(終わりの時刻は含まない)",
  ),
  models: z
    .array(z.string())
    .min(1, "モデルを 1 つ以上選んでください")
    .max(12)
    .default(["standard"])
    .meta({
      title: "出すモデル",
      description: "複数選ぶと、下の決め方で交代する。一覧から消したモデルは飛ばす",
      ui: "characterModelSet",
    }),
  rotation: z
    .enum(["minutes", "daily"])
    .default("minutes")
    .meta({
      title: "複数のときの交代",
      enumLabels: { minutes: "決まった分ごと", daily: "日替わり" },
      showWhen: { models: { minItems: 2 } },
    }),
  rotationMinutes: z
    .number()
    .int()
    .min(1)
    .max(1440)
    .default(30)
    .meta({
      title: "交代する間隔",
      description: "時計の 0 時 0 分から数えて区切るので、30 なら毎時 0 分と 30 分に交代する",
      unit: "分",
      showWhen: { models: { minItems: 2 }, rotation: { equals: "minutes" } },
    }),
});

/** キャラクタのしぐさ。apps/kiosk/src/features/character/gestures.ts がコードで動かす */
const GESTURES_TO_PLAY = ["wave", "cheer", "bow", "nod", "jump", "spin", "surprise"] as const;
export const CHARACTER_GESTURES = [...GESTURES_TO_PLAY, "none"] as const;
const GESTURE_LABELS = {
  wave: "手を振る",
  cheer: "両手を上げて喜ぶ",
  bow: "お辞儀をする",
  nod: "うなずく",
  jump: "跳ねる",
  spin: "くるっと回る",
  surprise: "驚いてのけぞる",
  none: "なにもしない",
};
const characterGesture = (
  title: string,
  fallback: (typeof CHARACTER_GESTURES)[number],
  description?: string,
) =>
  z
    .enum(CHARACTER_GESTURES)
    .default(fallback)
    .meta({ title, description, enumLabels: GESTURE_LABELS });

/** しぐさの VRMA ファイルの場所。空ならコードで作った動き */
const gestureFile = (title: string) => z.string().trim().max(500).default("").meta({ title });

/** キャラクタのモデルの初期値。apps/kiosk/public/characters に同梱したもの(README.md) */
const DEFAULT_CHARACTER_MODELS = (
  [
    {
      id: "standard",
      name: "標準",
      url: "/characters/standard.vrm",
      height: 0.4,
      walkSpeed: 0.35,
      armAngle: 72,
    },
    {
      id: "chibi",
      name: "ちび",
      url: "/characters/chibi.vrm",
      height: 0.28,
      walkSpeed: 0.45,
      armAngle: 60,
    },
    {
      id: "heroic",
      name: "マッチョ",
      url: "/characters/heroic.vrm",
      height: 0.42,
      walkSpeed: 0.3,
      armAngle: 68,
    },
  ] satisfies z.input<typeof characterModel>[]
).map((model) => characterModel.parse(model));

/** 画面に出す文言。長すぎる文は画面が崩れるので上限を付ける */
const text = (title: string, description: string, fallback: string, ui?: "textarea") =>
  z
    .string()
    .max(200)
    .default(fallback)
    .meta({ title, ...(description ? { description } : {}), ...(ui ? { ui } : {}) });

/** ボタンに出す文言。空にするとボタンが空白になるので、空を許さない */
const buttonText = (title: string, description: string, fallback: string) =>
  z
    .string()
    .trim()
    .min(1, "ボタンの文言は空にできません")
    .max(40)
    .default(fallback)
    .meta({ title, ...(description ? { description } : {}) });

/**
 * 上流 API とやり取りする JSON の形(packages/contracts/src/json-template.ts)。
 * required の {{key}} がないと保存できない。list なら一覧の配列も要る
 */
const jsonTemplate = (
  title: string,
  description: string,
  fallback: unknown,
  required: readonly string[],
  list = false,
) =>
  z
    .string()
    .max(4000)
    .superRefine((value, ctx) => {
      const problem = checkTemplate(value, required, { list });
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    })
    .default(JSON.stringify(fallback, null, 2))
    .meta({ title, description, ui: "textarea" });

const colorField = (title: string, description: string, fallback: string) =>
  z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "#RRGGBB の形式で入力してください")
    .default(fallback)
    .meta({ title, description, ui: "color" });

export const settingsSections = {
  status: defineSection(
    { title: "在室状態", description: "状態の表示名と、上流 API とやり取りする値" },
    {
      labels: statusText(
        "表示名",
        "画面に出す状態の名前。本人確認の画面のボタンの文字にもなるので、空にはできない",
        statusLabels,
        true,
      ),
      upstreamValues: statusText(
        "上流での値",
        "上流 API がこの状態を表すのに使っている文字列。取り込み・送信・通知のどれにも使う",
        statusLabels,
      ),
    },
  ),

  upstream: defineSection(
    {
      title: "上流 API",
      description:
        "メンバーと在室状態の正本を持つ外部サーバーとの接続。メンバーを取り込み、状態の変更と登録した顔を送り、ほかの端末での変更の通知を受け取る",
    },
    {
      enabled: z.boolean().default(true).meta({
        title: "上流 API とつなぐ",
        description:
          "切ると、取り込み・送信・通知の受け取りをすべて止める。送信待ちの分は残り、入れ直すと送る",
      }),
      membersEndpoint: z.string().default("").meta({
        title: "メンバー一覧の URL",
        description: "GET で取得する。空なら上流 API とはつながない",
        ui: "url",
      }),
      membersTemplate: jsonTemplate(
        "メンバー一覧の応答の読み方",
        "受け取る JSON の形を書き、読む位置に {{username}}(上流での ID)・{{name}}・{{status}} と、あれば {{iconUrl}}(写真)・{{descriptor}}(512 次元の顔ベクトル)を置く。一覧の配列には 1 件分だけ書く",
        [
          {
            username: "{{username}}",
            name: "{{name}}",
            status: "{{status}}",
            iconUrl: "{{iconUrl}}",
            descriptor: "{{descriptor}}",
          },
        ],
        ["username", "name", "status"],
        true,
      ),
      syncIntervalSeconds: z.number().int().min(10).max(3600).default(300).meta({
        title: "全件同期の間隔",
        description: "上流からメンバー一覧を取り直す間隔",
        unit: "秒",
        step: 10,
      }),
      linkByName: z.boolean().default(true).meta({
        title: "名前が同じメンバーを自動でひも付ける",
        description:
          "この端末で追加したメンバーと上流のメンバーの名前(空白と全角・半角の違いは無視)が 1 人ずつだけ一致したら、同じ人とみなす。上流のメンバーがもういれば、そちらに顔と履歴を移してまとめる",
      }),
      removeMissing: z.boolean().default(true).meta({
        title: "上流にいなくなったメンバーを消す",
        description: "全件同期の一覧から消えた人を、顔と履歴ごと消す。一覧が空のときは消さない",
      }),
      attendanceEndpoint: z.string().default("").meta({
        title: "状態更新の URL",
        description: "POST で送る。空なら状態の変更は送らない",
        ui: "url",
      }),
      attendanceTemplate: jsonTemplate(
        "状態更新で送る JSON",
        "{{username}}(上流での ID)・{{name}}・{{status}}(上流での値)を置いた位置に値が入る",
        { userName: "{{username}}", name: "{{name}}", newStatus: "{{status}}" },
        ["status"],
      ),
      collapseQueued: z.boolean().default(true).meta({
        title: "送信待ちの状態変更は最後の 1 件だけ送る",
        description:
          "上流が止まっている間に同じ人の状態が何度も変わったら、最後の状態だけを送る。切ると古い順に全部送る",
      }),
      faceEndpoint: z.string().default("").meta({
        title: "顔登録の URL",
        description: "POST で送る。末尾に /上流での ID が付く。空なら顔は送らない",
        ui: "url",
      }),
      faceTemplate: jsonTemplate(
        "顔登録で送る JSON",
        "{{descriptor}}(512 次元の顔ベクトル)と {{username}} を置いた位置に値が入る",
        { descriptor: "{{descriptor}}" },
        ["descriptor"],
      ),
      sendFaces: z.boolean().default(true).meta({
        title: "登録した顔を上流へ送る",
        description:
          "上流とひも付いたメンバーの顔をこの端末で登録したとき、その人の顔の平均を 1 つ送る",
      }),
      socketEndpoint: z.string().default("").meta({
        title: "Socket.IO の URL",
        description: "ほかの端末で状態が変わったときの通知を受け取る。空なら受け取らない",
        ui: "url",
      }),
      socketEvent: z
        .string()
        .trim()
        .min(1, "空にできません")
        .max(100)
        .default("statusUpdated")
        .meta({
          title: "通知のイベント名",
        }),
      socketTemplate: jsonTemplate(
        "通知の読み方",
        "受け取る JSON の形を書き、{{username}} と {{status}} を読む位置に置く。読めない通知が来たら一覧を取り直す",
        { userName: "{{username}}", newStatus: "{{status}}" },
        ["username", "status"],
      ),
      reconnectSeconds: z.number().int().min(1).max(300).default(5).meta({
        title: "Socket.IO のつなぎ直しの間隔",
        unit: "秒",
      }),
      apiToken: z.string().default("").meta({
        title: "API トークン",
        description:
          "Authorization ヘッダーにそのまま入れる(例: Bearer xxxx)。HTTP の取得・送信と Socket.IO の接続の両方に付ける",
        secret: true,
      }),
      requestTimeoutMs: z.number().int().min(1000).max(60000).default(10000).meta({
        title: "タイムアウト",
        unit: "ミリ秒",
        step: 500,
      }),
      retryMinSeconds: z.number().int().min(1).max(600).default(5).meta({
        title: "送り直しを待つ時間(最初)",
        description: "送れなかったら、この時間から倍々に延ばして送り直す",
        unit: "秒",
      }),
      retryMaxSeconds: z.number().int().min(5).max(3600).default(300).meta({
        title: "送り直しを待つ時間(上限)",
        unit: "秒",
        step: 5,
      }),
    },
  ),

  recognition: defineSection(
    { title: "顔認識", description: "本人と判定する基準" },
    {
      matchThreshold: z.number().min(0.1).max(0.95).default(0.5).meta({
        title: "一致とみなす類似度",
        description: "高くするほど厳しくなる",
        ui: "slider",
        step: 0.01,
      }),
      matchMargin: z.number().min(0).max(0.5).default(0.05).meta({
        title: "2 位との差",
        description: "1 位と 2 位の類似度がこれ以上離れていないと一致にしない",
        ui: "slider",
        step: 0.01,
      }),
      minFaceWidthRatio: z.number().min(0.05).max(1).default(0.22).meta({
        title: "顔の最小サイズ",
        description: "画面の横幅に対する顔の幅の割合。これより小さい顔は照合しない",
        ui: "slider",
        step: 0.01,
      }),
      maxFaces: z.number().int().min(1).max(5).default(3).meta({
        title: "一度に照合する顔の数",
        description:
          "大きく映っている顔から順に、この数まで照合する。前の人がまだ映っていても、後ろの人に気づける。重いときは減らす",
        unit: "人",
      }),
      intervalMs: z.number().int().min(100).max(5000).default(400).meta({
        title: "照合の間隔",
        description: "短くすると早く気づくが、CPU を多く使う",
        unit: "ミリ秒",
        step: 50,
      }),
      stableFrames: z.number().int().min(1).max(10).default(2).meta({
        title: "連続一致の回数",
        description: "同じ人とこの回数続けて一致したら、本人確認の画面を出す",
        unit: "回",
      }),
      repeatCooldownSeconds: z.number().int().min(0).max(3600).default(3).meta({
        title: "状態を入れたあと、同じ人を呼ばない時間",
        description:
          "状態を変えたあと、この時間がたてば同じ人でもまた本人確認を出す。ほかの人はすぐに認識する",
        unit: "秒",
        step: 1,
      }),
      rejectCooldownSeconds: z.number().int().min(0).max(3600).default(30).meta({
        title: "「ちがいます」のあと、その人を呼ばない時間",
        description:
          "「ちがいます」を押したときや、選ばれないまま時間切れになったとき、この時間はその人の本人確認を出さない。映っている顔を同じ人と取り違え続けないため",
        unit: "秒",
        step: 5,
      }),
      confirmTimeoutSeconds: z.number().int().min(5).max(300).default(20).meta({
        title: "本人確認を閉じるまでの時間",
        description: "本人確認の画面でこの時間なにも選ばれなければ、待ち受けに戻る",
        unit: "秒",
        step: 5,
      }),
      confirmLeaveSeconds: z.number().min(0).max(60).default(4).meta({
        title: "人がいなくなったら閉じるまでの時間",
        description:
          "本人確認の画面で、カメラに顔が映らなくなってからこの時間がたったら閉じる。0 にすると閉じない",
        unit: "秒",
        step: 0.5,
      }),
      switchToNewFace: z.boolean().default(true).meta({
        title: "別の人が来たら切り替える",
        description: "本人確認の画面を出している間に別の人を認識したら、その人の確認に切り替える",
      }),
    },
  ),

  camera: defineSection(
    {
      title: "カメラ",
      description: "カメラから受け取る映像の大きさと、カメラが使えないときに開き直す間隔",
    },
    {
      resolution: z
        .object({
          width: z.number().int().min(160).max(3840).default(640).meta({
            title: "横",
            unit: "px",
            step: 8,
          }),
          height: z.number().int().min(120).max(2160).default(480).meta({
            title: "縦",
            unit: "px",
            step: 8,
          }),
        })
        .prefault({})
        .meta({
          title: "映像の大きさ",
          description:
            "カメラに求める映像の大きさ。設定画面は、いまつながっているカメラが出せる最大の大きさまでしか選ばせない。大きくすると細かく映るが、表示と顔認識が重くなる。保存するとカメラを開き直す",
          ui: "cameraResolution",
        }),
      retrySeconds: z.number().min(1).max(600).default(5).meta({
        title: "開き直すまでの間隔",
        description:
          "カメラを開けなかったときと、途中で抜けたり映像が止まったりしたとき、この時間をおいて開き直す",
        unit: "秒",
        step: 1,
      }),
    },
  ),

  vision: defineSection(
    {
      title: "顔と手のモデル",
      description:
        "顔の検出と照合、手の形の判定に使うモデル。サーバーは起動時にモデルがなければ取得元から取ってくる",
    },
    {
      modelArchiveUrl: z
        .string()
        .default("https://github.com/deepinsight/insightface/releases/download/v0.7/buffalo_l.zip")
        .meta({
          title: "モデルの取得元",
          description:
            "InsightFace の buffalo_l の zip。det_10g・2d106det・w600k_r50 の 3 つだけを取り出す。非商用ライセンスなので配布はしない",
          ui: "url",
        }),
      palmModelUrl: z
        .string()
        .default(
          "https://github.com/opencv/opencv_zoo/raw/main/models/palm_detection_mediapipe/palm_detection_mediapipe_2023feb.onnx",
        )
        .meta({
          title: "手のひら検出のモデルの取得元",
          description: "OpenCV Zoo の palm_detection_mediapipe_2023feb.onnx(Apache 2.0)",
          ui: "url",
        }),
      handposeModelUrl: z
        .string()
        .default(
          "https://github.com/opencv/opencv_zoo/raw/main/models/handpose_estimation_mediapipe/handpose_estimation_mediapipe_2023feb.onnx",
        )
        .meta({
          title: "指の位置のモデルの取得元",
          description: "OpenCV Zoo の handpose_estimation_mediapipe_2023feb.onnx(Apache 2.0)",
          ui: "url",
        }),
      downloadRetrySeconds: z.number().int().min(10).max(86400).default(300).meta({
        title: "取得に失敗したときの再試行の間隔",
        unit: "秒",
        step: 10,
      }),
      threads: z.number().int().min(1).max(16).default(4).meta({
        title: "推論に使うスレッド数",
        description: "CPU のコア数を目安にする。保存すると顔認識を準備し直して切り替える",
        unit: "本",
      }),
      restartSeconds: z.number().int().min(1).max(3600).default(30).meta({
        title: "顔認識が止まったときに準備し直すまでの時間",
        description:
          "モデルの読み込みに失敗したときや、顔認識の処理が止まったとき、この時間をおいて自動で準備し直す",
        unit: "秒",
        step: 5,
      }),
      detectionSize: z
        .enum(["320", "480", "640"])
        .default("320")
        .meta({
          title: "顔検出の解像度",
          description: "大きくすると遠くの顔も見つかるが、重くなる",
          enumLabels: { "320": "320 px", "480": "480 px", "640": "640 px" },
        }),
      detectionScore: z.number().min(0.2).max(0.95).default(0.5).meta({
        title: "顔とみなす確からしさ",
        description: "高くすると、顔でないものを顔と間違えにくくなる",
        ui: "slider",
        step: 0.05,
      }),
    },
  ),

  registration: defineSection(
    { title: "顔の登録", description: "キオスクで人を追加し、顔を撮って登録するときの動き" },
    {
      sampleCount: z.number().int().min(1).max(10).default(5).meta({
        title: "撮る枚数",
        description: "1 人につき、この枚数の顔を撮って登録する。多いほど認識が安定する",
        unit: "枚",
      }),
      sampleIntervalMs: z.number().int().min(100).max(3000).default(350).meta({
        title: "撮る間隔",
        unit: "ミリ秒",
        step: 50,
      }),
      maxTurn: z.number().min(0.05).max(0.6).default(0.25).meta({
        title: "顔の向きの許容",
        description: "正面からどれだけ横を向いていても撮るか。小さくすると正面だけを撮る",
        ui: "slider",
        step: 0.01,
      }),
      bystanderRatio: z.number().min(0).max(1).default(0.6).meta({
        title: "ほかの人として数える顔の大きさ",
        description:
          "「顔認識 › 顔の最小サイズ」にこの割合を掛けた大きさ以上の顔が 2 つ以上映っていたら、撮らずに「1 人だけにしてください」と出す。下げると、後ろの小さな顔にも気づく。0 にすると、見つけた顔をすべて数える",
        ui: "slider",
        step: 0.05,
      }),
      checkDuplicate: z.boolean().default(true).meta({
        title: "ほかの人と同じ顔なら知らせる",
        description: "撮った顔が別の人として登録済みなら、そのまま登録してよいかを聞く",
      }),
      initialStatus: z.enum(ATTENDANCE_STATUSES).default("left").meta({
        title: "追加した人の最初の状態",
        enumLabels: statusLabels,
      }),
      idleTimeoutSeconds: z.number().int().min(10).max(600).default(90).meta({
        title: "操作がないときに戻るまでの時間",
        description: "登録の画面でこの時間なにもしなければ、待ち受けの画面に戻る",
        unit: "秒",
        step: 5,
      }),
      doneReturnSeconds: z.number().int().min(1).max(60).default(5).meta({
        title: "登録できたあと戻るまでの時間",
        unit: "秒",
      }),
    },
  ),

  gesture: defineSection(
    { title: "ジェスチャー", description: "手の形で在室状態を変える" },
    {
      enabled: z.boolean().default(true).meta({ title: "ジェスチャーを使う" }),
      statusMap: z
        .object({
          rock: gestureTarget.default("present").meta({ title: "グー" }),
          scissors: gestureTarget.default("away").meta({ title: "チョキ" }),
          paper: gestureTarget.default("left").meta({ title: "パー" }),
          thumbsUp: gestureTarget.default("none").meta({ title: "親指を上" }),
        })
        .prefault({})
        .meta({
          title: "ジェスチャーの割り当て",
          description: "親指を下に向けた形は「ちがいます」に使うので、ここでは割り当てない",
        }),
      pollIntervalMs: z.number().int().min(100).max(5000).default(700).meta({
        title: "判定の間隔",
        unit: "ミリ秒",
        step: 50,
      }),
      stableCount: z.number().int().min(1).max(10).default(2).meta({
        title: "連続検出の回数",
        description: "同じジェスチャーをこの回数続けて検出したら確定に進む",
        unit: "回",
      }),
      countdownSeconds: z.number().int().min(0).max(10).default(3).meta({
        title: "カウントダウン",
        description: "0 にするとすぐに確定する",
        unit: "秒",
      }),
      missTolerance: z.number().int().min(0).max(10).default(2).meta({
        title: "手を見失っても続ける回数",
        description:
          "カウントダウンの最中や手を見せている間に、手の検出がこの回数まで続けて途切れても、手を出したままとみなす。検出のちらつきで取り消さないため。0 にすると、1 回見失っただけで取り消す",
        unit: "回",
      }),
      palmScore: z.number().min(0.1).max(0.95).default(0.6).meta({
        title: "手のひらとみなす確からしさ",
        description: "高くすると、手でないものを手と間違えにくくなる",
        ui: "slider",
        step: 0.05,
      }),
      handConfidence: z.number().min(0.1).max(0.99).default(0.8).meta({
        title: "指の位置を信じる確からしさ",
        description: "これより自信のない手は、形を判定しない",
        ui: "slider",
        step: 0.05,
      }),
      fingerRatio: z.number().min(1).max(2).default(1.1).meta({
        title: "指が伸びているとみなす割合",
        description:
          "指先が、手首から見て途中の関節よりこの倍率以上遠ければ伸びているとみなす。上げると、しっかり伸ばさないと判定しない",
        ui: "slider",
        step: 0.05,
      }),
      thumbMargin: z.number().min(0).max(1).default(0.25).meta({
        title: "親指の上下とみなす傾き",
        description:
          "親指の先が、手首から手の大きさのこの割合以上 上下に離れていたら、上向き・下向きとみなす",
        ui: "slider",
        step: 0.05,
      }),
      rejectByThumbsDown: z.boolean().default(true).meta({
        title: "親指を下に向けて「ちがう」にする",
        description: "本人確認で別人だったときに、手で否定できるようにする",
      }),
      pauseConfirmTimeout: z.boolean().default(true).meta({
        title: "手を見せている間は確認画面を閉じない",
        description:
          "本人確認の画面で手が見えている間は、自動で閉じるまでの時間を止め、手を下ろしたら続きから数える",
      }),
    },
  ),

  display: defineSection(
    {
      title: "画面",
      description:
        "人がいないときに画面を暗くする・消す動きと、お知らせの表示。消すときはディスプレイの電源は切らず、画面を黒で覆う(疑似消灯)。どちらも待ち受けの画面でだけ働く",
    },
    {
      noticeSeconds: z.number().int().min(1).max(60).default(8).meta({
        title: "お知らせを出しておく時間",
        description: "状態を記録できなかったときなどに、画面の下に出すお知らせ",
        unit: "秒",
      }),
      dimEnabled: z.boolean().default(true).meta({
        title: "人がいないとき暗くする",
        description:
          "顔が映らず、画面にも触れられない時間が続いたら暗くする。顔が映るか画面に触れると元に戻る。暗いままでもボタンは押せる",
      }),
      dimAfterSeconds: z.number().int().min(1).max(600).default(10).meta({
        title: "暗くするまでの時間",
        unit: "秒",
      }),
      dimOpacity: z.number().min(0.05).max(0.95).default(0.55).meta({
        title: "暗さ",
        description: "画面に重ねる黒の濃さ。大きいほど暗い",
        ui: "slider",
        step: 0.05,
      }),
      screenOffEnabled: z.boolean().default(true).meta({
        title: "一定時間で画面を消す",
        description:
          "人がいない時間がさらに続いたら、画面を真っ黒にする(ディスプレイの電源は切らない)。消えている間に画面に触れると点くだけで、下のボタンは押されない",
      }),
      screenOffMinutes: z.number().int().min(1).max(240).default(10).meta({
        title: "画面を消すまでの時間",
        description: "人がいなくなってから数える(暗くするまでの時間も含む)",
        unit: "分",
      }),
      offIntervalMs: z.number().int().min(200).max(5000).default(1000).meta({
        title: "消している間に顔をさがす間隔",
        description:
          "画面を消している間は、この間隔で顔があるかだけを調べる(だれかの照合はしない)。長くすると CPU を使わないが、点くのが遅れる",
        unit: "ミリ秒",
        step: 100,
      }),
      wakeFaceRatio: z.number().min(0).max(0.5).default(0.1).meta({
        title: "人がいるとみなす顔の大きさ",
        description:
          "画面の横幅に対する顔の幅の割合。これより大きく映った顔があれば、人がいるとみなして暗くしない・画面を点ける。0 にするとどんな大きさの顔でも。遠くを通る人で点いてしまうときは大きくする",
        ui: "slider",
        step: 0.01,
      }),
    },
  ),

  kioskText: defineSection(
    {
      title: "文言: 待ち受け",
      description: "キオスク画面に出す見出しや説明。空にすると、その文は出さない",
    },
    {
      title: text("画面の見出し", "左上に出す名前", "研究室の在室ボード"),
      headline: text(
        "呼びかけ",
        "カメラの上に大きく出す文。改行した所で行を分ける",
        "カメラの前に\n立ってください",
        "textarea",
      ),
      subline: text(
        "呼びかけの補足",
        "呼びかけのすぐ下に出す説明",
        "顔が分かると、名前でお呼びします",
      ),
      scanning: text("顔をさがしているとき", "カメラ映像の左下に出す", "顔をさがしています"),
      cameraStarting: text("カメラの準備中", "", "カメラを準備しています"),
      cameraUnavailable: text(
        "カメラが使えないとき",
        "",
        "カメラが見つかりません。接続を確かめてください",
      ),
      gestureHint: text("手の形の案内", "手の形と状態の対応の前に出す", "手の形でも変えられます"),
      empty: statusText("一覧が空のとき", "その状態の人が 1 人もいないときに出す", {
        present: "いまは誰もいません",
        away: "外出中の人はいません",
        left: "まだ帰った人はいません",
      }),
      sinceSuffix: text("時刻のあとの言葉", "「08:52 から」の「から」", "から"),
      countUnit: text("人数の単位", "「6 人」の「人」", "人"),
      registerButton: text("顔の登録ボタン", "右上に出す。押すと顔の登録の画面に移る", "顔を登録"),
      modelsPreparing: text(
        "モデルの準備中",
        "顔認識のモデルを取得・読み込みしている間、カメラ映像の左下に出す",
        "顔認識の準備をしています",
      ),
      modelsFailed: text(
        "モデルが使えないとき",
        "",
        "顔認識のモデルを用意できません。設定の「顔と手のモデル」を確かめてください",
      ),
      unknownFace: text(
        "知らない顔のとき",
        "顔は見えたが、登録された誰とも一致しないときに出す",
        "まだ登録されていない顔です",
      ),
      heldFace: text(
        "状態を入れたばかりの人",
        "続けて呼ばない時間の人が映っているときに出す。{name} は名前、{status} は今の状態",
        "{name}さんは{status}です",
      ),
      attendanceFailed: text(
        "状態を記録できなかったとき",
        "画面の下にお知らせとして出す。{name} は名前、{status} は選んだ状態",
        "{name}さんを「{status}」にできませんでした。サーバーとの接続を確かめてください",
      ),
    },
  ),

  registerText: defineSection(
    {
      title: "文言: 顔の登録",
      description:
        "顔の登録の画面に出す文。{name} は選んだ人の名前に、{count} は数に置き換わる。空にすると、その文は出さない(戻る・追加・人を消すのボタンは、空にするとボタンごと出さない。ほかのボタンの文は空にできない)",
    },
    {
      title: text("画面の見出し", "左上に出す", "顔の登録"),
      back: text("戻るボタン", "", "やめて戻る"),
      pickLead: text("人を選ぶときの呼びかけ", "", "だれの顔を\n登録しますか", "textarea"),
      pickHint: text(
        "人を選ぶときの補足",
        "",
        "一覧から選ぶか、名前を入れて新しく追加してください",
      ),
      searchPlaceholder: text("名前の欄の薄い文字", "", "名前をさがす・新しく追加する"),
      addButton: text("追加ボタン", "", "「{name}」を追加する"),
      emptyList: text("一覧が空のとき", "", "まだ誰もいません。名前を入れて追加してください"),
      noMatch: text("さがして見つからないとき", "", "その名前の人はいません"),
      faceCount: text("登録済みの顔の数", "一覧で名前の右に出す", "顔 {count} 枚"),
      noFace: text("顔がまだない人", "一覧で名前の右に出す", "顔なし"),
      captureLead: text("撮る前の呼びかけ", "", "{name}さんの\n顔を撮ります", "textarea"),
      captureHint: text(
        "撮る前の補足",
        "",
        "カメラの正面に立ち、枠の中に顔が入ったら始めてください",
      ),
      replaceNote: text(
        "撮り直すときの注意",
        "すでに顔がある人を選んだときに出す",
        "いま登録されている顔は、新しく撮った顔に置き換わります",
      ),
      start: buttonText("撮影ボタン", "", "撮影を始める"),
      capturing: text("撮影中", "", "そのまま動かないでください"),
      progress: text("撮影の進み具合", "", "{count} 枚目"),
      lookNoFace: text("顔が見えないとき", "", "顔が見えません。カメラの正面に立ってください"),
      lookTooSmall: text("顔が小さいとき", "", "もう少しカメラに近づいてください"),
      lookMany: text("顔が複数あるとき", "", "カメラに映るのを 1 人だけにしてください"),
      lookTurn: text("横を向いているとき", "", "顔をまっすぐカメラに向けてください"),
      lookOk: text("撮れる状態のとき", "", "そのままで大丈夫です"),
      duplicate: text(
        "ほかの人と同じ顔のとき",
        "",
        "この顔は {name}さんとして登録されています。このまま登録しますか",
      ),
      duplicateContinue: buttonText("そのまま登録するボタン", "", "このまま登録する"),
      retake: buttonText("撮り直すボタン", "", "撮り直す"),
      saving: text("保存中", "撮り終えて、顔を保存している間の見出し", "顔を保存しています"),
      saved: text("登録できたとき", "", "{name}さんの\n顔を登録しました", "textarea"),
      savedHint: text("登録できたときの補足", "", "カメラの前に立つと、名前でお呼びします"),
      failed: text("登録できなかったとき", "", "登録できませんでした"),
      failedAdd: text(
        "人を追加できなかったとき",
        "見出しの下に出す。{reason} はサーバーの応答(HTTP の番号など)",
        "{name}さんを一覧に追加できませんでした({reason})",
      ),
      failedFaces: text(
        "顔を保存できなかったとき",
        "見出しの下に出す。{reason} はサーバーの応答(HTTP の番号など)",
        "顔を保存できませんでした({reason})",
      ),
      failedFacesAfterAdd: text(
        "人は追加できたが、顔を保存できなかったとき",
        "新しく追加した人で、人の追加はできたが顔の保存に失敗したときに出す。撮り直すと、追加した同じ人に顔を保存する",
        "{name}さんは一覧に追加しましたが、顔を保存できませんでした({reason})。撮り直すと、同じ{name}さんに顔を保存します",
      ),
      deleteMember: text("人を消すボタン", "", "この人を消す"),
      deleteConfirm: text(
        "人を消す前の確認",
        "",
        "{name}さんを一覧から消しますか。登録した顔も消えます",
      ),
      deleteYes: buttonText("消すボタン", "", "消す"),
      cancel: buttonText("やめるボタン", "", "やめる"),
    },
  ),

  confirmText: defineSection(
    {
      title: "文言: 本人確認",
      description: "顔が分かったときの画面。{status} は今の状態の表示名に置き換わる",
    },
    {
      lead: text("最初の一言", "名前の上に出す", "顔が分かりました"),
      question: text("名前のあとの問いかけ", "名前のすぐ下に出す", "さんですか"),
      current: text("今の状態の説明", "", "いまは「{status}」になっています"),
      currentBadge: text("今の状態のボタンに付ける印", "", "いまの状態"),
      hintGesture: text(
        "操作の案内(手の形を使うとき)",
        "",
        "ボタンを押すか、カメラに手の形を見せてください",
      ),
      hintButton: text("操作の案内(手の形を使わないとき)", "", "ボタンを押してください"),
      hintThumbsDown: text(
        "取り消し方の案内",
        "「親指を下に向けて『ちがう』にする」を使うときだけ出す",
        "別の人なら、親指を下に向けても取り消せます",
      ),
      reject: buttonText("取り消しボタン", "", "ちがいます"),
    },
  ),

  memberSheet: defineSection(
    {
      title: "メンバーの操作",
      description:
        "待ち受けの一覧でメンバーを押したときの画面。顔認識を使わずに状態を変えたり、この端末だけのメンバーを直したり消したりする",
    },
    {
      enabled: z
        .boolean()
        .default(true)
        .meta({ title: "一覧のメンバーを押して操作できるようにする" }),
      allowEdit: z.boolean().default(true).meta({
        title: "この端末だけのメンバーを直せるようにする",
        description:
          "名前の変更・顔のデータの削除・メンバーの削除・上流のメンバーへのまとめ。上流 API のメンバーは、オンでも上流でしか直せない",
      }),
      timeoutSeconds: z.number().int().min(5).max(600).default(30).meta({
        title: "自動で閉じるまでの時間",
        description: "画面に触れるか、キーを押すたびに数え直す",
        unit: "秒",
        step: 5,
      }),
    },
  ),

  memberText: defineSection(
    {
      title: "文言: メンバーの操作",
      description:
        "一覧のメンバーを押したときの画面に出す文。{name} は名前、{status} は状態、{since} は今の状態になった時刻、{count} は顔の枚数、{target} はまとめる先の名前",
    },
    {
      lead: text("見出しの上の文", "", "メンバーを選びました"),
      current: text("今の状態", "", "いまは{status}({since} から)"),
      local: text(
        "この端末だけのメンバーの説明",
        "上流 API とまだひも付いていないメンバー",
        "この端末で追加したメンバーです。顔は {count} 枚登録しています",
      ),
      upstream: text(
        "上流 API のメンバーの説明",
        "",
        "上流 API のメンバーです。名前の変更や削除は上流で行ってください",
      ),
      addFace: buttonText(
        "顔の登録ボタン",
        "顔の登録の画面に、このメンバーを選んだ状態で移る",
        "顔を登録する",
      ),
      rename: buttonText("名前の変更ボタン", "", "名前を変える"),
      renameSave: buttonText("名前を保存するボタン", "", "保存する"),
      deleteFaces: buttonText(
        "顔のデータを消すボタン",
        "顔が 1 枚もないときは出さない",
        "顔のデータを消す",
      ),
      deleteMember: buttonText("メンバーを消すボタン", "", "メンバーを消す"),
      merge: buttonText(
        "上流のメンバーにまとめるボタン",
        "この端末だけのメンバーで、上流のメンバーが 1 人以上いるときに出す",
        "上流のメンバーにまとめる",
      ),
      mergeLead: text(
        "まとめる先を選ぶときの文",
        "",
        "{name}さんと同じ人を選んでください。顔と状態の履歴がその人に移ります",
      ),
      confirmDeleteFaces: text(
        "顔のデータを消す前の確認",
        "",
        "{name}さんの顔のデータを {count} 枚消します。消すと、顔で見分けられなくなります",
      ),
      confirmDeleteMember: text(
        "メンバーを消す前の確認",
        "",
        "{name}さんを消します。登録した顔と状態の履歴もいっしょに消え、元に戻せません",
      ),
      confirmMerge: text(
        "まとめる前の確認",
        "{target} はまとめる先の名前",
        "{name}さんを{target}さんにまとめます。この端末の{name}さんは消え、元に戻せません",
      ),
      confirmMergeYes: buttonText("まとめるボタン", "確認のあとに押すボタン", "まとめる"),
      confirmYes: buttonText("消すボタン", "確認のあとに押すボタン", "消す"),
      cancel: buttonText("やめるボタン", "名前の変更と、消す前の確認をやめる", "やめる"),
      close: buttonText("閉じるボタン", "", "閉じる"),
      failed: text(
        "保存できなかったとき",
        "",
        "保存できませんでした。サーバーとの接続を確かめてください",
      ),
    },
  ),

  monitor: defineSection(
    {
      title: "システムの状態",
      description: "キオスク本体の CPU・メモリ・ネットワークと、上流 API に届くかどうか",
    },
    {
      showOnKiosk: z.boolean().default(true).meta({ title: "キオスク画面の下に表示する" }),
      intervalSeconds: z.number().int().min(1).max(60).default(3).meta({
        title: "取得の間隔",
        unit: "秒",
      }),
      upstreamCheckSeconds: z.number().int().min(10).max(3600).default(30).meta({
        title: "上流 API に届くかを確かめる間隔",
        unit: "秒",
        step: 10,
      }),
      hiddenInterfaces: z.string().default("lo, docker, br-, veth, virbr").meta({
        title: "表示しないネットワーク",
        description: "名前がこれで始まるインターフェースは出さない。カンマ区切り",
      }),
    },
  ),

  appearance: defineSection(
    { title: "見た目", description: "色、カメラ映像の加工、粒子、写真、アニメーション" },
    {
      fieldColor: colorField("地の色", "画面全体に敷く青", "#1131c4"),
      deepColor: colorField("影の色", "カメラ映像や写真の暗い部分", "#07166f"),
      paperColor: colorField("紙の色", "文字と、映像や写真の明るい部分", "#eef1f8"),
      motion: z.boolean().default(true).meta({
        title: "アニメーションを使う",
        description: "切ると、画面の動きをすべて止める",
      }),
      cameraTreatment: z
        .enum(["cyanotype", "plain"])
        .default("cyanotype")
        .meta({
          title: "カメラ映像の加工",
          description: "青焼きは GPU で処理する。重いときは「そのまま」にする",
          enumLabels: { cyanotype: "青焼き", plain: "そのまま" },
        }),
      grainSize: z.number().int().min(1).max(8).default(2).meta({
        title: "網点の大きさ",
        description: "青焼きの粒の大きさ",
        unit: "px",
      }),
      confirmZoom: z.number().min(1).max(3).default(1.6).meta({
        title: "本人確認でカメラを寄せる倍率",
        description: "本人確認の画面で、カメラ映像を顔に寄せて拡大する倍率。1 にすると寄せない",
        unit: "倍",
        ui: "slider",
        step: 0.1,
      }),
      confirmFaceY: z.number().min(0.2).max(0.8).default(0.45).meta({
        title: "本人確認で顔を置く高さ",
        description:
          "本人確認の画面のカメラで、顔の中心を枠のどの高さに置くか。上端が 0、下端が 1。映像の外は映さないので、顔が映像の端に近いときはこの位置からずれる",
        ui: "slider",
        step: 0.05,
      }),
      confirmFollowSeconds: z.number().min(0).max(3).default(1).meta({
        title: "本人確認でカメラが顔に追いつくまでの時間",
        description:
          "顔が動いたとき、カメラはおよそこの時間をかけてなめらかに追う。長くするほどゆっくり動き、検出の細かいぶれが目立たなくなる。0 にすると、解析のたびにすぐ顔の位置へ動く。「アニメーションを使う」を切ると、顔は追わず、本人確認を出したときの位置で止める",
        unit: "秒",
        ui: "slider",
        step: 0.1,
      }),
      particlesEnabled: z.boolean().default(true).meta({ title: "粒子を流す" }),
      particleCount: z.number().int().min(100).max(8000).default(2200).meta({
        title: "粒子の数",
        description: "重いときは減らす",
        ui: "slider",
        step: 100,
      }),
      particleSpeed: z.number().min(0.1).max(3).default(1).meta({
        title: "粒子の速さ",
        ui: "slider",
        step: 0.1,
      }),
      photos: z.string().default(DEFAULT_PHOTOS.join("\n")).meta({
        title: "写真",
        description:
          "画像の URL を 1 行に 1 つ。順番に切り替えながら、青焼きにして背景に敷く。空にすると写真を出さない",
        ui: "textarea",
      }),
      photoOpacity: z.number().min(0).max(1).default(0.6).meta({
        title: "写真の濃さ",
        ui: "slider",
        step: 0.05,
      }),
      photoIntervalSeconds: z.number().int().min(5).max(3600).default(45).meta({
        title: "写真を切り替える間隔",
        unit: "秒",
        step: 5,
      }),
    },
  ),

  character: defineSection(
    {
      title: "キャラクタ",
      description:
        "画面の下を歩き回る 3D のキャラクタ(VRM)。画面全体に透明な層を重ねて描き、ボタンなどの操作はそのまま下に通す",
    },
    {
      enabled: z.boolean().default(true).meta({
        title: "キャラクタを出す",
        description: "切ると、キャラクタを描くのをやめ、モデルも読み込まない",
      }),
      models: z
        .array(characterModel)
        .min(1, "モデルを 1 つ以上入れてください")
        .max(12)
        .superRefine((models, ctx) => {
          const seen = new Set<string>();
          for (const [i, model] of models.entries()) {
            if (seen.has(model.id)) {
              ctx.addIssue({
                code: "custom",
                path: [i, "id"],
                message: `ID「${model.id}」がほかのモデルと重なっています`,
              });
            }
            seen.add(model.id);
          }
        })
        .default(DEFAULT_CHARACTER_MODELS)
        .meta({
          title: "モデル",
          description:
            "使う VRM モデルの一覧。同梱のモデルは /characters/ に置いてある。モデルごとに、画面での大きさと歩く速さを決める",
          ui: "characterModels",
        }),
      model: z.string().default("standard").meta({
        title: "いつものモデル",
        description:
          "切り替えのルールのどれにも当てはまらないときに出すモデル。一覧にない ID なら、一覧の最初のモデルを使う",
        ui: "characterModel",
      }),
      rules: z.array(characterRule).max(30).default([]).meta({
        title: "切り替えのルール",
        description:
          "場面・曜日・時間帯ごとに出すモデル。上から順に調べ、最初に当てはまったルールのモデルを出す。どれにも当てはまらなければ「いつものモデル」",
        ui: "characterRules",
      }),
      swapEffect: z
        .enum(["particles", "walk", "instant"])
        .default("particles")
        .meta({
          title: "切り替えの見せ方",
          description:
            "粒になって消え、粒が集まって次のモデルになる・歩いて画面の外へ出て、次のモデルが歩いて入ってくる・その場で入れ替わる",
          enumLabels: {
            particles: "粒になって入れ替わる",
            walk: "歩いて出入りする",
            instant: "すぐ入れ替わる",
          },
        }),
      swapSeconds: z.number().min(0.2).max(10).default(1.6).meta({
        title: "切り替えにかける時間",
        description:
          "消えてから次が出るまで。「歩いて出入りする」では画面の外へ出るまでの時間で、遠いときは急いで歩く",
        unit: "秒",
        ui: "slider",
        step: 0.1,
      }),
      swapParticles: z.number().int().min(0).max(5000).default(900).meta({
        title: "粒の数",
        description: "「粒になって入れ替わる」で使う粒の数。重いときは減らす",
        ui: "slider",
        step: 50,
      }),
      statusSceneSeconds: z.number().min(0).max(120).default(8).meta({
        title: "状態を選んだあとのモデルを出しておく時間",
        description:
          "「在室を選んだとき」などのルールのモデルを、選んでからこの時間と、声が鳴っている間は出しておく。過ぎたらほかのルールに戻る",
        unit: "秒",
        ui: "slider",
        step: 1,
      }),
      colorMode: z
        .enum(["original", "cyanotype"])
        .default("original")
        .meta({
          title: "色",
          description:
            "青焼きにすると、写真やカメラ映像と同じく紙の色と青に刷り直す(網点の大きさは「見た目」の設定を使う)",
          enumLabels: { original: "モデルの色のまま", cyanotype: "青焼き" },
        }),
      floor: z.number().min(0).max(0.5).default(0.03).meta({
        title: "足もとの高さ",
        description: "画面の下の端から、キャラクタが立つ線までの高さ。画面の高さに対する割合",
        ui: "slider",
        step: 0.01,
      }),
      areaStart: z.number().min(0).max(1).default(0.04).meta({
        title: "歩く範囲の左端",
        description: "画面の左の端が 0、右の端が 1",
        ui: "slider",
        step: 0.01,
      }),
      areaEnd: z.number().min(0).max(1).default(0.96).meta({
        title: "歩く範囲の右端",
        description: "画面の左の端が 0、右の端が 1。左端より左にすると、左端と入れ替えて使う",
        ui: "slider",
        step: 0.01,
      }),
      pauseMinSeconds: z.number().min(0).max(600).default(4).meta({
        title: "立ち止まる時間(短いとき)",
        description: "歩いて着いたら、この時間から下の時間までのどこかで立ち止まり、また歩き出す",
        unit: "秒",
        step: 0.5,
      }),
      pauseMaxSeconds: z.number().min(0).max(600).default(14).meta({
        title: "立ち止まる時間(長いとき)",
        unit: "秒",
        step: 0.5,
      }),
      minWalk: z.number().min(0).max(1).default(0.15).meta({
        title: "一度に歩く距離の下限",
        description:
          "次に向かう場所は、いまの場所から歩く範囲の幅のこの割合以上離れた所から選ぶ。範囲が狭くて選べないときは、反対側の端へ歩く",
        ui: "slider",
        step: 0.05,
      }),
      walkYaw: z.number().min(0).max(90).default(70).meta({
        title: "歩くときの体の向き",
        description: "90 で真横を向いて歩き、小さくするほど顔をこちらへ向けたまま歩く",
        unit: "度",
        ui: "slider",
        step: 5,
      }),
      turnSeconds: z.number().min(0.1).max(5).default(0.7).meta({
        title: "振り向くのにかかる時間",
        description: "正面から真横へ向きを変えるのにかかる時間",
        unit: "秒",
        ui: "slider",
        step: 0.1,
      }),
      visits: z.boolean().default(true).meta({
        title: "画面の中に寄り道する",
        description:
          "歩いて着いたときに、ときどき寄り道する。カメラの映像の前で腕を組んで眺めたり、名前の一覧をよじ登って見出しの線に腰かけたりする(キオスクの画面だけ。設定画面のプレビューではしない)",
      }),
      visitPercent: z.number().int().min(0).max(100).default(30).meta({
        title: "寄り道する割合",
        description: "歩いて着くたびに、この割合で寄り道する",
        unit: "%",
        ui: "slider",
        step: 5,
      }),
      visitWatch: z.boolean().default(true).meta({
        title: "カメラの映像を眺める",
        description: "カメラの映像の前まで歩き、映像のほうを向いて腕を組んで眺める",
      }),
      visitClimb: z.boolean().default(true).meta({
        title: "名前の一覧を登る",
        description:
          "名前の一覧をよじ登り、「在室」などの見出しの線に腰かけて足をぶらぶらさせる。降りるときは飛び降りる",
      }),
      visitMinSeconds: z.number().min(3).max(300).default(12).meta({
        title: "寄り道している時間(短いとき)",
        description: "この時間から下の時間までのどこかで、寄り道を終える",
        unit: "秒",
      }),
      visitMaxSeconds: z.number().min(3).max(300).default(30).meta({
        title: "寄り道している時間(長いとき)",
        unit: "秒",
      }),
      climbSpeed: z.number().min(0.05).max(2).default(0.35).meta({
        title: "登る速さ",
        description: "1 秒に登る高さ。身長に対する割合",
        ui: "slider",
        step: 0.05,
      }),
      home: z.boolean().default(true).meta({
        title: "定位置へ行く",
        description:
          "本人確認の画面と、名前の一覧から開くメンバーの操作の画面を出している間、粒になって消え、画面の右半分(下の状態のボタンより上)に大きく薄く現れる。画面を閉じると、同じように元の場所へ戻る。粒の速さと数は「切り替え」の入れ替わり方と同じ",
      }),
      homeOpacity: z.number().min(0.1).max(1).default(0.5).meta({
        title: "定位置での濃さ",
        description: "1 でそのまま、0.5 で半分透ける。後ろの名前や文字が読めるように薄くする",
        ui: "slider",
        step: 0.05,
      }),
      homeSize: z.number().min(0.3).max(1).default(0.95).meta({
        title: "定位置での大きさ",
        description: "画面の上の端から状態のボタンの上までの高さに対する、身長の割合",
        unit: "倍",
        ui: "slider",
        step: 0.05,
      }),
      homeAlign: z.number().min(0).max(1).default(1).meta({
        title: "定位置の横の位置",
        description:
          "画面の右半分の中のどこに立つか。0 で左の端、0.5 で真ん中、1 で右の端に体が着く",
        ui: "slider",
        step: 0.05,
      }),
      grab: z.boolean().default(true).meta({
        title: "掴んで動かせる",
        description:
          "キャラクタの体を押さえたまま動かすと持ち上がり、離すと投げられる。本人確認の画面と、メンバーの詳しい画面を開いている間は掴めない。体の外の透明な所を押すと、下のボタンに届く",
      }),
      throwStrength: z.number().min(0).max(3).default(1).meta({
        title: "投げる強さ",
        description: "離したときの勢いにかける倍率。0 にすると、離した所から真下に落ちる",
        unit: "倍",
        ui: "slider",
        step: 0.1,
      }),
      gravity: z.number().min(0.5).max(20).default(4).meta({
        title: "重力",
        description:
          "大きくするほど重たく、すばやく落ちる。単位は「画面の高さ / 秒²」(4 なら、1 秒落ちると 1 秒に画面の高さの 4 倍進む速さになる)",
        ui: "slider",
        step: 0.5,
      }),
      bounce: z.number().min(0).max(0.9).default(0.3).meta({
        title: "跳ね返り",
        description: "床・壁・天井に当たったときに残る勢いの割合。0 にすると跳ねない",
        ui: "slider",
        step: 0.05,
      }),
      swingDamping: z.number().min(0).max(10).default(0.6).meta({
        title: "揺れの収まりやすさ",
        description:
          "ぶら下がって揺れているときと、飛んでいるときの空気の抵抗。大きくするほど早く揺れが止まり、遠くまで飛ばなくなる",
        ui: "slider",
        step: 0.1,
      }),
      recoverSeconds: z.number().min(0).max(10).default(1.2).meta({
        title: "着地してから立ち直るまで",
        description: "膝を曲げて衝撃を受けてから、また歩き出せるようになるまで",
        unit: "秒",
        ui: "slider",
        step: 0.1,
      }),
      flailSpeed: z.number().min(0.2).max(3).default(1).meta({
        title: "じたばたする速さ",
        description: "掴まれているあいだ、手足を振り回し、口をぱくぱくさせる速さ",
        unit: "倍",
        ui: "slider",
        step: 0.1,
      }),
      click: z.boolean().default(true).meta({
        title: "押すと反応する",
        description:
          "体を押してすぐ離すと、下のしぐさから 1 つを選んでして、ひとことしゃべる(「セリフの生成」で作り置きしたもの。なければ下の文)。押したまま動かすか、押し続けると掴む",
      }),
      clickGestures: z
        // 選択肢の名前は、配列の中身(選択肢)のほうに付ける
        .array(z.enum(GESTURES_TO_PLAY).meta({ enumLabels: GESTURE_LABELS }))
        .max(GESTURES_TO_PLAY.length)
        .default(["jump", "spin", "surprise", "wave", "cheer", "nod"])
        .meta({
          title: "押したときのしぐさ",
          description: "押すたびに、この中から 1 つを選ぶ。1 つも選ばなければ、しぐさはしない",
        }),
      clickPhrases: z
        .string()
        .max(2000)
        .default(
          [
            "わっ、びっくりした！",
            "なになに？呼んだ？",
            "くすぐったいよー",
            "えへへ、なにか用？",
            "おっと、押さないでー",
          ].join("\n"),
        )
        .meta({
          title: "押したときの文",
          description:
            "作り置きのひとことがないとき(「セリフの生成」がオフのときなど)に、1 行に 1 つずつ書いた文から選んで読む。空なら読まない",
          ui: "textarea",
        }),
      clickCooldownSeconds: z.number().min(0).max(30).default(3).meta({
        title: "次に反応するまでの時間",
        description:
          "続けて押されたとき、この時間がたつまでは反応しない(押した操作は下の画面に届かない)",
        unit: "秒",
        step: 0.5,
      }),
      grabHoldMs: z.number().int().min(50).max(2000).default(300).meta({
        title: "掴むまで押し続ける時間",
        description:
          "押したまま動かさなくても、これだけたつと掴む。これより早く離すと「押した」になる",
        unit: "ミリ秒",
        step: 10,
      }),
      grabMoveDistance: z.number().int().min(2).max(100).default(10).meta({
        title: "掴むまでに動かす距離",
        description: "押したまま、これだけ動かすと掴む(画面のピクセル)",
        unit: "px",
      }),
      confirmGesture: characterGesture(
        "本人確認の画面が出たとき",
        "wave",
        "立ち止まってこちらを向き、このしぐさをする。本人確認の画面を閉じるまで歩き出さない",
      ),
      statusGestures: z
        .object({
          present: characterGesture("在室", "cheer"),
          away: characterGesture("外出", "wave"),
          left: characterGesture("帰宅", "bow"),
        })
        .prefault({})
        .meta({
          title: "状態を変えたとき",
          description:
            "選んだ状態ごとのしぐさ。顔・手の形・一覧のどれで変えても同じ。しぐさを終えると、また歩き出す",
        }),
      gestureFiles: z
        .object({
          wave: gestureFile("手を振る"),
          cheer: gestureFile("両手を上げて喜ぶ"),
          bow: gestureFile("お辞儀をする"),
          nod: gestureFile("うなずく"),
          jump: gestureFile("跳ねる"),
          spin: gestureFile("くるっと回る"),
          surprise: gestureFile("驚いてのけぞる"),
        })
        .prefault({})
        .meta({
          title: "しぐさの VRMA ファイル",
          description:
            "しぐさごとの VRMA ファイルの URL(/characters/ に置くなど)。あれば、コードで作った動きの代わりに使い、ファイルの長さがしぐさの長さになる。空ならコードで作った動き",
        }),
      gestureSpeed: z.number().min(0.3).max(3).default(1).meta({
        title: "しぐさの速さ",
        unit: "倍",
        ui: "slider",
        step: 0.1,
      }),
      lookAtFace: z.boolean().default(true).meta({
        title: "前に立った人に顔を向ける",
        description: "カメラに映ったいちばん大きな顔の方へ、首を回して顔を向ける",
      }),
      lookMaxAngle: z.number().min(0).max(80).default(45).meta({
        title: "首を回す角度の上限",
        description: "体の向きから、首を左右にこの角度まで回す(上下はこの半分まで)",
        unit: "度",
        ui: "slider",
        step: 5,
      }),
      lookDistance: z.number().min(0.5).max(10).default(3).meta({
        title: "人が立つ距離",
        description:
          "画面から、前に立つ人までの距離。画面の高さの何倍か。近くするほど、人が少し動いただけで首を大きく回す",
        unit: "倍",
        ui: "slider",
        step: 0.5,
      }),
      lookSpread: z.number().min(0).max(3).default(1).meta({
        title: "人の左右の位置の広がり",
        description:
          "カメラの映像の左右の端に映った人が、画面の中心から横にどれだけ離れているとみなすか。1 で画面の端の真ん前",
        unit: "倍",
        ui: "slider",
        step: 0.1,
      }),
      lookHeight: z.number().min(-1).max(3).default(0.7).meta({
        title: "人の目の高さ",
        description:
          "前に立つ人の目が、画面の中心からどれだけ上にあるか。画面の高さの何倍か(0.5 で画面の上の端)",
        unit: "倍",
        ui: "slider",
        step: 0.1,
      }),
      lipSync: z.boolean().default(true).meta({
        title: "声に合わせて口を動かす",
        description: "読み上げやセリフの声が鳴っている間、声の大きさに合わせて口を開け閉めする",
      }),
      lipSyncThreshold: z.number().min(0.001).max(0.5).default(0.03).meta({
        title: "口を開ける声の大きさ",
        description:
          "声の大きさ(0〜1)がこれを超えたら口を開け、この 6 割を下回ったら閉じる。口が開きっぱなしなら上げ、動かなければ下げる",
        ui: "slider",
        step: 0.005,
      }),
      blinkMinSeconds: z.number().min(0.5).max(60).default(2).meta({
        title: "まばたきの間隔(短いとき)",
        description: "この時間から下の時間までのどこかで、次のまばたきをする",
        unit: "秒",
        step: 0.5,
      }),
      blinkMaxSeconds: z.number().min(0.5).max(60).default(6).meta({
        title: "まばたきの間隔(長いとき)",
        unit: "秒",
        step: 0.5,
      }),
      exposure: z.number().min(0.1).max(3).default(1).meta({
        title: "明るさ",
        ui: "slider",
        step: 0.05,
      }),
      environmentLight: z.number().min(0).max(3).default(1).meta({
        title: "周りからの光",
        description: "あらゆる方向から当たる、やわらかい光の強さ",
        ui: "slider",
        step: 0.05,
      }),
      keyLight: z.number().min(0).max(5).default(1.2).meta({
        title: "正面からの光",
        description: "斜め上の前から当たる光の強さ。強くするほど陰影がはっきりする",
        ui: "slider",
        step: 0.05,
      }),
      shadowOpacity: z.number().min(0).max(1).default(0.3).meta({
        title: "足もとの影の濃さ",
        description: "0 にすると影を描かない",
        ui: "slider",
        step: 0.05,
      }),
      fov: z.number().min(5).max(60).default(20).meta({
        title: "遠近感",
        description:
          "カメラの画角。大きくするほど遠近感が強くなり、画面の端ではキャラクタが斜めから見えるようになる",
        unit: "度",
        ui: "slider",
        step: 1,
      }),
      renderScale: z.number().min(0.25).max(2).default(1).meta({
        title: "描く細かさ",
        description: "画面の 1 ピクセルに対する描画の細かさ。重いときは下げる",
        unit: "倍",
        ui: "slider",
        step: 0.05,
      }),
      maxFps: z.number().int().min(5).max(60).default(30).meta({
        title: "1 秒に描く回数の上限",
        description: "重いときは下げる(顔認識に CPU と GPU を空けられる)",
        unit: "回",
        ui: "slider",
        step: 1,
      }),
    },
  ),

  sound: defineSection(
    {
      title: "効果音",
      description: "ボタンを押したときや、顔が分かったときに鳴る音。音源は使わず、その場で合成する",
    },
    {
      enabled: z.boolean().default(true).meta({ title: "効果音を鳴らす" }),
      volume: z.number().min(0).max(1).default(0.6).meta({
        title: "音量",
        ui: "slider",
        step: 0.05,
      }),
      tapEnabled: z.boolean().default(true).meta({
        title: "ボタンに触れたときの音",
        description: "ふつうのボタンで鳴る短い音。切っても、選んだときや登録できたときの音は鳴る",
      }),
      pitch: z.number().int().min(-12).max(12).default(0).meta({
        title: "音の高さ",
        description: "半音ずつ上げ下げする。12 で 1 オクターブ",
        unit: "半音",
        ui: "slider",
        step: 1,
      }),
      brightness: z.number().min(0).max(1).default(0.7).meta({
        title: "音の明るさ",
        description: "下げると、高い音を抑えたやわらかい音になる",
        ui: "slider",
        step: 0.05,
      }),
      reverb: z.number().min(0).max(1).default(0.5).meta({
        title: "響きの量",
        description: "上げるほど、広い場所で鳴っているように聞こえる",
        ui: "slider",
        step: 0.05,
      }),
      reverbSeconds: z.number().min(0.5).max(8).default(3.2).meta({
        title: "響きの長さ",
        unit: "秒",
        ui: "slider",
        step: 0.1,
      }),
    },
  ),

  tts: defineSection(
    { title: "読み上げ", description: "VOICEVOX による音声" },
    {
      enabled: z.boolean().default(true).meta({ title: "読み上げを使う" }),
      speaker: z.number().int().min(0).default(3).meta({
        title: "声",
        description: "VOICEVOX の話者とスタイル。一覧は VOICEVOX から読み込む",
        ui: "ttsSpeaker",
      }),
      speedScale: z.number().min(0.5).max(2).default(1).meta({
        title: "話す速さ",
        ui: "slider",
        step: 0.05,
      }),
      volumeScale: z.number().min(0).max(2).default(1).meta({
        title: "音量",
        ui: "slider",
        step: 0.05,
      }),
      pitchScale: z.number().min(-0.15).max(0.15).default(0).meta({
        title: "声の高さ",
        ui: "slider",
        step: 0.01,
      }),
      intonationScale: z.number().min(0).max(2).default(1).meta({
        title: "抑揚",
        description: "下げると平らに、上げると表情豊かに読む",
        ui: "slider",
        step: 0.05,
      }),
      phrases: statusText(
        "状態ごとの文",
        "{name} はメンバーの名前に置き換わる。名前を入れたあとで長すぎる分は読まない",
        {
          present: "{name}さん、こんにちは",
          away: "{name}さん、いってらっしゃい",
          left: "{name}さん、おつかれさまでした",
        },
        false,
        TTS_TEXT_MAX_LENGTH,
      ),
      previewText: z
        .string()
        .max(TTS_TEXT_MAX_LENGTH)
        .default("こんにちは。今日もよろしくお願いします")
        .meta({
          title: "試し聞きの文",
          description: "この画面で声を試すときに読む文",
        }),
      timeoutSeconds: z.number().int().min(1).max(60).default(15).meta({
        title: "音声ができるのを待つ時間",
        description:
          "読み方を作ってから音声ができるまで、合わせてこの時間を過ぎたら読み上げをあきらめる",
        unit: "秒",
      }),
      cacheEntries: z.number().int().min(0).max(2000).default(300).meta({
        title: "覚えておく音声の数",
        description: "一度作った音声をこの数まで覚えておき、同じ文は次からすぐに読む",
      }),
    },
  ),

  lines: defineSection(
    {
      title: "セリフの生成",
      description:
        "読み上げる文を、本番機の LLM(llama.cpp)で人ごと・状態ごとに作り置きする。作れていないときは「読み上げ」の状態ごとの文を使う",
    },
    {
      enabled: z.boolean().default(false).meta({
        title: "セリフを作る",
        description:
          "オンにすると、人がいない間に全員分のセリフを作っておき、使ったら作り直す。モデルは初めてオンにしたときに取得する(1 GB ほど)",
      }),
      model: z
        .string()
        .trim()
        .regex(
          /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(:[A-Za-z0-9_.-]+)?$/,
          "持ち主/リポジトリ:量子化 の形式で入力してください",
        )
        .default("LiquidAI/LFM2.5-1.2B-JP-202606-GGUF:Q4_K_M")
        .meta({
          title: "モデル",
          description:
            "Hugging Face にある GGUF のリポジトリと量子化(例: …-GGUF:Q4_K_M)。変えると、そのモデルを取得してから使う",
        }),
      idleOnly: z.boolean().default(true).meta({
        title: "人がいないときだけ作る",
        description:
          "顔認識と CPU を取り合わないよう、待ち受けで人がいない間だけ作る。人が来たら作りかけを止める",
      }),
      idleAfterSeconds: z.number().int().min(5).max(600).default(20).meta({
        title: "人がいないとみなすまでの時間",
        description: "顔が映らず、画面にも触れられない時間がこれだけ続いたら作り始める",
        unit: "秒",
      }),
      maxAgeMinutes: z.number().int().min(10).max(1440).default(360).meta({
        title: "作り直すまでの時間",
        description:
          "これより古いセリフ(と、前の日に作ったセリフ)は使わずに作り直す(天気やニュースが古くならないように)。それまでは、使ったあとでも、新しいセリフができるまで前のものを使う",
        unit: "分",
      }),
      weatherPercent: z.number().int().min(0).max(100).default(40).meta({
        title: "天気にふれる割合",
        description: "1 つ作るたびに、この割合で天気を渡す(「話題」のページで選んだ項目)",
        unit: "%",
        ui: "slider",
        step: 5,
      }),
      newsPercent: z.number().int().min(0).max(100).default(30).meta({
        title: "ニュースにふれる割合",
        description: "1 つ作るたびに、この割合でニュースの見出しを 1 つ選んで渡す",
        unit: "%",
        ui: "slider",
        step: 5,
      }),
      maxLength: z.number().int().min(10).max(TTS_TEXT_MAX_LENGTH).default(60).meta({
        title: "セリフの長さの上限",
        description: "名前を入れる前の長さ。超えたものは捨てて作り直す",
        unit: "文字",
      }),
      systemPrompt: z
        .string()
        .max(4000)
        .default(
          [
            "あなたは大学の研究室の入口にある受付端末の声です。メンバーが来たとき・少し出かけるとき・帰るときに、短いひとことを読み上げます。",
            "- 話し言葉で、明るく親しみやすく。少しくすっと笑える言い回しにする",
            "- 1 文か 2 文。読み上げるので、記号・絵文字・英語・URL は使わない",
            "- 人の名前を書く所には {name} とだけ書き、1 回だけ使う(例: {name}さん)",
            "- 天気やニュースが渡されたら、自然に軽くふれる。事故・災害・事件・病気・人の不幸は話題にしない",
            "- 渡されていない天気・ニュース・予定を作らない",
            "- 読み上げるのは作ってから数時間後のこともあるので、おはよう・こんばんはなど時間帯のあいさつは使わない",
            "- 書き方の例(この文はそのまま使わず、毎回ちがう言い回しにする):",
            "  {name}さん、いらっしゃい！今日の実験もうまくいきますように",
            "  いってらっしゃい、{name}さん。戻ったら続きをやりましょう",
            "  今日もおつかれさまでした、{name}さん。ゆっくり休んでくださいね",
          ].join("\n"),
        )
        .meta({
          title: "LLM への指示(システムプロンプト)",
          description: "セリフの口調と守ること。{name} は名前の置き場所として、そのまま LLM に渡す",
          ui: "textarea",
        }),
      userPrompt: z
        .string()
        .max(2000)
        .superRefine((value, ctx) => {
          if (!value.includes("{situation}")) {
            ctx.addIssue({ code: "custom", message: "{situation}(場面)を入れてください" });
          }
        })
        .default(
          [
            "場面: {situation}",
            "日付: {date}",
            "天気: {weather}",
            "ニュースの見出し: {news}",
            "{maxLength} 文字以内で、{name} を 1 回だけ入れたひとことを作ってください。",
          ].join("\n"),
        )
        .meta({
          title: "1 つ作るときに渡す文",
          description:
            "{situation} 場面、{date} 日付(例: 12月3日(木))、{time} 作る時刻、{weather} 天気、{news} ニュースの見出し、{maxLength} 長さの上限に置き換える。天気やニュースを渡さないときは、その行を省く。{name} はそのまま渡す",
          ui: "textarea",
        }),
      situations: statusText(
        "場面",
        "状態ごとに、どんな場面のセリフかを LLM に伝える文({situation} に入る)",
        {
          present: "研究室に来た人を迎える",
          away: "少し研究室を出る人を見送る",
          left: "今日の作業を終えて帰る人をねぎらう",
        },
        true,
        200,
      ),
      clickEnabled: z.boolean().default(true).meta({
        title: "押したときのひとことも作る",
        description:
          "キャラクタを押したときのひとことも、人がいない間に作っておく。読んだものから作り直す(「キャラクタ › 反応」の「押すと反応する」がオンのとき使う)",
      }),
      clickCount: z.number().int().min(1).max(20).default(6).meta({
        title: "作っておく数",
        description: "押すたびに、この中から 1 つを選んで読む",
        unit: "個",
      }),
      clickMaxLength: z.number().int().min(5).max(TTS_TEXT_MAX_LENGTH).default(30).meta({
        title: "ひとことの長さの上限",
        description: "超えたものは捨てて作り直す",
        unit: "文字",
      }),
      clickSystemPrompt: z
        .string()
        .max(4000)
        .default(
          [
            "あなたは大学の研究室の入口にある受付端末の画面の中に住んでいる、小さなキャラクタです。画面の中の自分が指でつつかれたときに、ひとことしゃべります。",
            "- 話し言葉で、明るく親しみやすく。驚いたり照れたりして、少しくすっと笑える言い回しにする",
            "- 1 文か 2 文。読み上げるので、記号・絵文字・英語・URL は使わない",
            "- だれが押したかは分からないので、人の名前は書かない",
            "- 天気やニュースが渡されたら、自然に軽くふれる。事故・災害・事件・病気・人の不幸は話題にしない",
            "- 渡されていない天気・ニュース・予定を作らない",
            "- 読み上げるのは作ってから数時間後のこともあるので、おはよう・こんばんはなど時間帯のあいさつは使わない",
            "- 書き方の例(この文はそのまま使わず、毎回ちがう言い回しにする):",
            "  わっ、びっくりした！どうしたの？",
            "  くすぐったいよ。今日は寒いから、あったかくしてね",
            "  なになに？ここでみんなが来るのを待ってるんだ",
          ].join("\n"),
        )
        .meta({
          title: "ひとことの指示(システムプロンプト)",
          description: "押したときのひとことの口調と守ること。名前は使わない",
          ui: "textarea",
        }),
      clickUserPrompt: z
        .string()
        .max(2000)
        .default(
          [
            "日付: {date}",
            "天気: {weather}",
            "ニュースの見出し: {news}",
            "{maxLength} 文字以内で、つつかれたときのひとことを作ってください。",
          ].join("\n"),
        )
        .meta({
          title: "ひとことを 1 つ作るときに渡す文",
          description:
            "{date} 日付、{time} 作る時刻、{weather} 天気、{news} ニュースの見出し、{maxLength} 長さの上限に置き換える。天気やニュースを渡さないときは、その行を省く",
          ui: "textarea",
        }),
      temperature: z.number().min(0).max(2).default(0.9).meta({
        title: "ばらつき(temperature)",
        description: "上げると毎回ちがう言い回しに、下げると落ち着いた言い回しになる",
        ui: "slider",
        step: 0.05,
      }),
      topP: z.number().min(0.05).max(1).default(0.95).meta({
        title: "候補の絞り込み(top_p)",
        ui: "slider",
        step: 0.05,
      }),
      maxTokens: z.number().int().min(16).max(1024).default(160).meta({
        title: "1 つ作るときのトークンの上限",
        description: "これを超えたら打ち切る(打ち切ったものは捨てる)",
      }),
      timeoutSeconds: z.number().int().min(10).max(600).default(120).meta({
        title: "1 つ作るのを待つ時間",
        description: "CPU で作るので、ほかの処理と重なると時間がかかる",
        unit: "秒",
      }),
      retrySeconds: z.number().int().min(10).max(3600).default(60).meta({
        title: "LLM に届かないときに待つ時間",
        description: "LLM のサーバーが応答しない・モデルを用意できないときに、次に試すまでの時間",
        unit: "秒",
      }),
    },
  ),

  topics: defineSection(
    {
      title: "話題",
      description:
        "セリフに混ぜる天気とニュース。キーの要らない公開の API(Open-Meteo)と RSS から取る。どれだけの割合でふれるかは「セリフの生成」で決める",
    },
    {
      weatherPlace: z.string().trim().max(40).default("習志野").meta({
        title: "天気の場所の名前",
        description: "LLM に渡す天気の文で、場所として書く名前",
      }),
      latitude: z.number().min(-90).max(90).default(35.68).meta({
        title: "緯度",
        description: "天気を取る場所",
        step: 0.0001,
      }),
      longitude: z.number().min(-180).max(180).default(140.03).meta({
        title: "経度",
        step: 0.0001,
      }),
      weatherNow: z.boolean().default(true).meta({ title: "今の天気と気温" }),
      weatherToday: z.boolean().default(true).meta({ title: "今日の最高・最低気温" }),
      weatherRain: z.boolean().default(true).meta({ title: "今日の降水確率" }),
      weatherTomorrow: z.boolean().default(false).meta({ title: "明日の天気" }),
      newsFeeds: z
        .string()
        .max(4000)
        .default(
          [
            "https://news.yahoo.co.jp/rss/topics/it.xml",
            "https://news.yahoo.co.jp/rss/topics/science.xml",
            "https://news.yahoo.co.jp/rss/topics/sports.xml",
            "https://news.yahoo.co.jp/rss/topics/entertainment.xml",
          ].join("\n"),
        )
        .meta({
          title: "ニュースの取得元",
          description:
            "RSS(または Atom)の URL を 1 行に 1 つ。ここの見出しから 1 つ選んで渡す。空にするとニュースにはふれない。使う前に各サイトの利用条件を確かめること",
          ui: "textarea",
        }),
      newsExclude: z
        .string()
        .max(2000)
        .default(
          "死, 亡, 事故, 事件, 逮捕, 容疑, 被害, 災害, 地震, 津波, 火災, 噴火, 戦争, 攻撃, 病, 感染, 殺, 虐待, 不祥事, 漏えい, 流出",
        )
        .meta({
          title: "使わない見出しの言葉",
          description:
            "この言葉を 1 つでも含む見出しは使わない(笑いにしてはいけない話題を外すため)。カンマか改行で区切る",
          ui: "textarea",
        }),
      newsMaxAgeHours: z.number().int().min(1).max(168).default(24).meta({
        title: "見出しを使う期間",
        description: "公開からこれより時間がたった見出しは使わない(公開日時のないものは使う)",
        unit: "時間",
      }),
      weatherRefreshMinutes: z.number().int().min(10).max(720).default(30).meta({
        title: "天気を取り直す間隔",
        unit: "分",
      }),
      newsRefreshMinutes: z.number().int().min(10).max(720).default(60).meta({
        title: "ニュースを取り直す間隔",
        unit: "分",
      }),
      weatherApiUrl: z.string().trim().default("https://api.open-meteo.com/v1/forecast").meta({
        title: "天気の API の URL",
        description: "Open-Meteo の forecast API。ふつうは変えない",
        ui: "url",
      }),
      timeoutSeconds: z.number().int().min(3).max(120).default(15).meta({
        title: "天気とニュースの応答を待つ時間",
        unit: "秒",
      }),
    },
  ),

  system: defineSection(
    {
      title: "システム",
      description:
        "キオスク本体の音量・再起動・ログ。本番機に入れた acs-host を通して操作する(開発環境では効かない)",
    },
    {
      volume: z.number().int().min(0).max(100).default(70).meta({
        title: "本体の音量",
        description:
          "スピーカーから出る音全体の大きさ。保存するとすぐに変わる。効果音と読み上げの音量は、この中での大きさになる",
        unit: "%",
        ui: "slider",
        step: 5,
      }),
      rebootEnabled: z.boolean().default(false).meta({
        title: "毎日決まった時刻に再起動する",
        description: "本体ごと再起動する。更新している間は再起動しない",
      }),
      rebootTime: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM の形式で入力してください")
        .default("04:00")
        .meta({ title: "再起動する時刻", ui: "time" }),
      logLines: z.number().int().min(50).max(5000).default(500).meta({
        title: "ログを読む行数",
        description: "ログの欄で、新しいほうからこの行数だけ読む",
        unit: "行",
        step: 50,
      }),
      hostTimeoutSeconds: z.number().int().min(3).max(120).default(20).meta({
        title: "本体の返事を待つ時間",
        description:
          "音量・ログ・再起動などを頼んでから、acs-host の返事をこの時間まで待つ。過ぎたら「本体が応答しません」にする",
        unit: "秒",
      }),
    },
  ),

  update: defineSection(
    {
      title: "更新",
      description:
        "GitHub のリリースに今より新しいバージョンが出たら、設定画面から更新できるようにする",
    },
    {
      repository: z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, "持ち主/名前 の形式で入力してください")
        .default("CHACCHAN/access-control-system")
        .meta({
          title: "リポジトリ",
          description:
            "GitHub のリポジトリ(持ち主/名前)。ここのリリースのバージョンを今のバージョンと比べる。入れ替えるイメージは本番機の compose.yaml で決まっていて、ここでは変わらない",
        }),
      checkHours: z.number().int().min(1).max(168).default(6).meta({
        title: "新しいバージョンを確かめる間隔",
        description: "GitHub に問い合わせる間隔。設定画面の「今すぐ確かめる」でも確かめられる",
        unit: "時間",
      }),
      prereleases: z.boolean().default(false).meta({
        title: "プレリリースも更新の対象にする",
        description: "切っているときは、正式なリリースだけを比べる",
      }),
      apiUrl: z.string().trim().default("https://api.github.com").meta({
        title: "GitHub API の URL",
        description: "リリースの一覧を取る API の場所。ふつうは変えない",
        ui: "url",
      }),
      timeoutSeconds: z.number().int().min(3).max(120).default(15).meta({
        title: "GitHub の応答を待つ時間",
        unit: "秒",
      }),
    },
  ),
};
