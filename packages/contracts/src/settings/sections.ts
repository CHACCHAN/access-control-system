import { z } from "zod";
import { ATTENDANCE_STATUSES } from "../attendance";
import { defineSection } from "./define";

/**
 * 設定項目の定義。ここに項目を足すと、設定画面・保存・検証・変更通知のすべてに反映される。
 * コード側に値を直接書かず、必ずここを通すこと。
 */

const statusLabels = { present: "在室", away: "外出", left: "帰宅" };

const gestureTarget = z.enum([...ATTENDANCE_STATUSES, "none"]).meta({
  enumLabels: { ...statusLabels, none: "割り当てなし" },
});

const statusText = (title: string, description: string, defaults: Record<string, string>) =>
  z
    .object({
      present: z
        .string()
        .default(defaults.present ?? "")
        .meta({ title: "在室" }),
      away: z
        .string()
        .default(defaults.away ?? "")
        .meta({ title: "外出" }),
      left: z
        .string()
        .default(defaults.left ?? "")
        .meta({ title: "帰宅" }),
    })
    .prefault({})
    .meta({ title, description });

/** 写真の初期値。キオスクに同梱したパブリックドメインの写真(出典は apps/kiosk/public/photos/CREDITS.md) */
const DEFAULT_PHOTOS = [
  "/photos/mission-control.webp",
  "/photos/eniac.webp",
  "/photos/earth.webp",
  "/photos/hamilton.webp",
];

/** 画面に出す文言。長すぎる文は画面が崩れるので上限を付ける */
const text = (title: string, description: string, fallback: string, ui?: "textarea") =>
  z
    .string()
    .max(200)
    .default(fallback)
    .meta({ title, ...(description ? { description } : {}), ...(ui ? { ui } : {}) });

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
      labels: statusText("表示名", "画面に出す状態の名前", statusLabels),
      upstreamValues: statusText(
        "上流での値",
        "上流 API がこの状態を表すのに使っている文字列",
        statusLabels,
      ),
    },
  ),

  upstream: defineSection(
    { title: "上流 API", description: "メンバーと在室状態の正本を持つ外部サーバーとの接続" },
    {
      membersEndpoint: z
        .string()
        .default("")
        .meta({ title: "メンバー一覧の URL", description: "GET で取得する", ui: "url" }),
      attendanceEndpoint: z
        .string()
        .default("")
        .meta({ title: "状態更新の URL", description: "POST で送る", ui: "url" }),
      faceEndpoint: z.string().default("").meta({
        title: "顔登録の URL",
        description: "POST で送る。末尾にメンバーの ID が付く",
        ui: "url",
      }),
      socketEndpoint: z.string().default("").meta({
        title: "Socket.IO の URL",
        description: "状態が変わったときの通知を受け取る",
        ui: "url",
      }),
      apiToken: z.string().default("").meta({
        title: "API トークン",
        description: "Authorization ヘッダーにそのまま入れる(例: Bearer xxxx)",
        ui: "secret",
      }),
      requestTimeoutMs: z.number().int().min(1000).max(60000).default(10000).meta({
        title: "タイムアウト",
        unit: "ミリ秒",
        step: 500,
      }),
      syncIntervalSeconds: z.number().int().min(10).max(3600).default(300).meta({
        title: "全件同期の間隔",
        description: "上流からメンバー一覧を取り直す間隔",
        unit: "秒",
        step: 10,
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
        })
        .prefault({})
        .meta({ title: "ジェスチャーの割り当て" }),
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
      rejectByThumbsDown: z.boolean().default(true).meta({
        title: "親指を下に向けて「ちがう」にする",
        description: "本人確認で別人だったときに、手で否定できるようにする",
      }),
    },
  ),

  display: defineSection(
    { title: "画面", description: "人がいないときの減光と消灯" },
    {
      dimEnabled: z.boolean().default(true).meta({ title: "人がいないとき暗くする" }),
      dimAfterSeconds: z.number().int().min(1).max(600).default(10).meta({
        title: "暗くするまでの時間",
        unit: "秒",
      }),
      dimOpacity: z.number().min(0).max(1).default(0.55).meta({
        title: "暗さ",
        ui: "slider",
        step: 0.05,
      }),
      screenOffEnabled: z.boolean().default(true).meta({ title: "一定時間で画面を消す" }),
      screenOffMinutes: z.number().int().min(1).max(240).default(10).meta({
        title: "画面を消すまでの時間",
        unit: "分",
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
      reject: text("取り消しボタン", "", "ちがいます"),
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

  tts: defineSection(
    { title: "読み上げ", description: "VOICEVOX による音声" },
    {
      enabled: z.boolean().default(true).meta({ title: "読み上げを使う" }),
      speaker: z.number().int().min(0).default(3).meta({
        title: "話者 ID",
        description: "VOICEVOX のスタイル ID",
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
      phrases: statusText("状態ごとの文", "{name} はメンバーの名前に置き換わる", {
        present: "{name}さん、こんにちは",
        away: "{name}さん、いってらっしゃい",
        left: "{name}さん、おつかれさまでした",
      }),
    },
  ),

  system: defineSection(
    { title: "システム", description: "キオスク本体の動作" },
    {
      rebootEnabled: z.boolean().default(false).meta({ title: "毎日決まった時刻に再起動する" }),
      rebootTime: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM の形式で入力してください")
        .default("04:00")
        .meta({ title: "再起動する時刻", ui: "time" }),
    },
  ),
};
