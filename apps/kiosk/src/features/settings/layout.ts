import { type SectionKey, type SettingKey, settingsSections } from "@acs/contracts";

/**
 * 設定画面の並べ方。保存のキー(セクション.項目)とは切り離して、画面での置き場所だけを決める。
 * キーを変えずに並べ替えられるので、保存してある設定はそのまま使える。
 * 設定の項目を足したら、ここにも置き場所を足す(layout.test.ts が置き忘れを見つける)。
 */

/** ページの中の 1 つのまとまり */
export interface LayoutGroup {
  /** 小見出し。なければ見出しを出さない */
  title?: string;
  /** ふだん出す項目 */
  keys: SettingKey[];
  /** めったに変えない細かい項目。ページの下の「詳しい設定」にたたむ */
  advanced?: SettingKey[];
  /**
   * このスイッチ(boolean の項目)がオフのあいだ、まとまりの項目は使われない。
   * 画面では項目を薄くし、そのことを書き添える(触れなくはしない)
   */
  enabledBy?: SettingKey;
}

export interface LayoutPage {
  /** URL などには使わない、画面の中だけの名前 */
  id: string;
  title: string;
  description?: string;
  groups: LayoutGroup[];
  /** 項目の上(top)と下(bottom)に出す、いまの様子や操作の欄 */
  panels?: {
    top?: "upstream" | "update" | "power" | "lines" | "topics" | "character";
    bottom?: "about" | "logs";
  };
}

export interface LayoutCategory {
  title: string;
  pages: LayoutPage[];
}

/** セクションの名前と説明をそのまま使うページ */
const fromSection = (
  section: SectionKey,
  groups: LayoutGroup[],
  extra: Partial<Omit<LayoutPage, "groups">> = {},
): LayoutPage => ({
  id: section,
  title: settingsSections[section].title,
  description: settingsSections[section].description,
  groups,
  ...extra,
});

export const settingsLayout: LayoutCategory[] = [
  {
    title: "認識",
    pages: [
      fromSection("recognition", [
        {
          title: "本人確認の画面",
          keys: [
            "recognition.confirmTimeoutSeconds",
            "recognition.confirmLeaveSeconds",
            "recognition.switchToNewFace",
          ],
        },
        {
          title: "同じ人を続けて呼ばない",
          keys: ["recognition.repeatCooldownSeconds", "recognition.rejectCooldownSeconds"],
        },
        {
          title: "見分ける基準",
          keys: ["recognition.matchThreshold"],
          advanced: [
            "recognition.matchMargin",
            "recognition.stableFrames",
            "recognition.minFaceWidthRatio",
            "recognition.maxFaces",
            "recognition.intervalMs",
          ],
        },
      ]),
      fromSection("gesture", [
        {
          keys: [
            "gesture.enabled",
            "gesture.statusMap",
            "gesture.countdownSeconds",
            "gesture.rejectByThumbsDown",
            "gesture.pauseConfirmTimeout",
          ],
          enabledBy: "gesture.enabled",
        },
        {
          title: "手の形の見分け方",
          keys: [],
          advanced: [
            "gesture.pollIntervalMs",
            "gesture.stableCount",
            "gesture.missTolerance",
            "gesture.palmScore",
            "gesture.handConfidence",
            "gesture.fingerRatio",
            "gesture.thumbMargin",
          ],
          enabledBy: "gesture.enabled",
        },
      ]),
      fromSection("registration", [
        {
          title: "撮り方",
          keys: ["registration.sampleCount", "registration.checkDuplicate"],
          advanced: [
            "registration.sampleIntervalMs",
            "registration.maxTurn",
            "registration.bystanderRatio",
          ],
        },
        { title: "追加した人", keys: ["registration.initialStatus"] },
        {
          title: "待ち受けに戻る",
          keys: ["registration.idleTimeoutSeconds", "registration.doneReturnSeconds"],
        },
      ]),
      fromSection("camera", [{ keys: ["camera.resolution"], advanced: ["camera.retrySeconds"] }]),
      fromSection("vision", [
        { title: "顔の見つけ方", keys: ["vision.detectionSize", "vision.detectionScore"] },
        { title: "動かし方", keys: ["vision.threads", "vision.restartSeconds"] },
        {
          title: "モデルの取得",
          keys: [],
          advanced: [
            "vision.modelArchiveUrl",
            "vision.palmModelUrl",
            "vision.handposeModelUrl",
            "vision.downloadRetrySeconds",
          ],
        },
      ]),
    ],
  },
  {
    title: "画面",
    pages: [
      fromSection("appearance", [
        {
          title: "色",
          keys: ["appearance.fieldColor", "appearance.deepColor", "appearance.paperColor"],
        },
        { title: "カメラ映像", keys: ["appearance.cameraTreatment", "appearance.grainSize"] },
        {
          title: "本人確認の画面",
          keys: [
            "appearance.confirmZoom",
            "appearance.confirmFaceY",
            "appearance.confirmFollowSeconds",
          ],
        },
        {
          title: "写真",
          keys: ["appearance.photos", "appearance.photoOpacity", "appearance.photoIntervalSeconds"],
        },
        {
          title: "粒子",
          keys: [
            "appearance.particlesEnabled",
            "appearance.particleCount",
            "appearance.particleSpeed",
          ],
          enabledBy: "appearance.particlesEnabled",
        },
        { title: "動き", keys: ["appearance.motion"] },
      ]),
      fromSection("display", [
        { title: "お知らせ", keys: ["display.noticeSeconds"] },
        {
          title: "暗くする",
          keys: ["display.dimEnabled", "display.dimAfterSeconds", "display.dimOpacity"],
          enabledBy: "display.dimEnabled",
        },
        {
          title: "画面を消す",
          keys: ["display.screenOffEnabled", "display.screenOffMinutes"],
          advanced: ["display.offIntervalMs"],
          enabledBy: "display.screenOffEnabled",
        },
        { title: "人がいるかの見分け方", keys: [], advanced: ["display.wakeFaceRatio"] },
      ]),
      fromSection("memberSheet", [
        {
          keys: ["memberSheet.enabled", "memberSheet.allowEdit", "memberSheet.timeoutSeconds"],
          enabledBy: "memberSheet.enabled",
        },
      ]),
    ],
  },
  {
    title: "キャラクタ",
    pages: [
      fromSection(
        "character",
        [
          {
            keys: ["character.enabled", "character.colorMode"],
            enabledBy: "character.enabled",
          },
          {
            title: "立つ場所",
            keys: ["character.floor", "character.areaStart", "character.areaEnd"],
            enabledBy: "character.enabled",
          },
          {
            title: "歩き方",
            keys: ["character.pauseMinSeconds", "character.pauseMaxSeconds", "character.walkYaw"],
            advanced: ["character.minWalk", "character.turnSeconds"],
            enabledBy: "character.enabled",
          },
          {
            title: "寄り道",
            keys: [
              "character.visits",
              "character.visitPercent",
              "character.visitWatch",
              "character.visitClimb",
            ],
            advanced: [
              "character.visitMinSeconds",
              "character.visitMaxSeconds",
              "character.climbSpeed",
            ],
            enabledBy: "character.visits",
          },
          {
            title: "まばたき",
            keys: [],
            advanced: ["character.blinkMinSeconds", "character.blinkMaxSeconds"],
            enabledBy: "character.enabled",
          },
          {
            title: "光",
            keys: [
              "character.exposure",
              "character.environmentLight",
              "character.keyLight",
              "character.shadowOpacity",
            ],
            enabledBy: "character.enabled",
          },
          {
            title: "描き方",
            keys: ["character.renderScale", "character.maxFps"],
            advanced: ["character.fov"],
            enabledBy: "character.enabled",
          },
        ],
        { panels: { top: "character" } },
      ),
      {
        id: "characterReactions",
        title: "反応",
        panels: { top: "character" },
        description:
          "本人確認や状態の変更に合わせたしぐさ、本人確認の画面での定位置、押したときのひとこと、前に立った人への顔の向け方、声に合わせた口の動き、掴まれたときの動き",
        groups: [
          {
            title: "しぐさ",
            keys: ["character.confirmGesture", "character.statusGestures"],
            advanced: ["character.gestureSpeed", "character.gestureFiles"],
            enabledBy: "character.enabled",
          },
          {
            title: "定位置",
            keys: [
              "character.home",
              "character.homeOpacity",
              "character.homeSize",
              "character.homeAlign",
            ],
            enabledBy: "character.home",
          },
          {
            title: "押したとき",
            keys: ["character.click", "character.clickGestures", "character.clickPhrases"],
            advanced: ["character.clickCooldownSeconds"],
            enabledBy: "character.click",
          },
          {
            title: "顔を向ける",
            keys: ["character.lookAtFace", "character.lookMaxAngle"],
            advanced: ["character.lookDistance", "character.lookSpread", "character.lookHeight"],
            enabledBy: "character.enabled",
          },
          {
            title: "口の動き",
            keys: ["character.lipSync"],
            advanced: ["character.lipSyncThreshold"],
            enabledBy: "character.enabled",
          },
          {
            title: "掴んだとき",
            keys: [
              "character.grab",
              "character.throwStrength",
              "character.gravity",
              "character.bounce",
            ],
            advanced: [
              "character.grabHoldMs",
              "character.grabMoveDistance",
              "character.swingDamping",
              "character.recoverSeconds",
              "character.flailSpeed",
            ],
            enabledBy: "character.enabled",
          },
        ],
      },
      {
        id: "characterSwitch",
        title: "切り替え",
        panels: { top: "character" },
        description:
          "場面・曜日・時間帯ごとに出すモデルと、入れ替わるときの見せ方。モデルごとの声は「モデル」で決める",
        groups: [
          {
            keys: ["character.model", "character.rules"],
            enabledBy: "character.enabled",
          },
          {
            title: "入れ替わり方",
            keys: ["character.swapEffect", "character.swapSeconds"],
            advanced: ["character.swapParticles", "character.statusSceneSeconds"],
            enabledBy: "character.enabled",
          },
        ],
      },
      {
        id: "characterModels",
        title: "モデル",
        panels: { top: "character" },
        description: "キャラクタに使う VRM モデル。モデルごとに、画面での大きさと歩く速さを決める",
        groups: [{ keys: ["character.models"] }],
      },
    ],
  },
  {
    title: "声と音",
    pages: [
      fromSection("sound", [
        {
          keys: ["sound.enabled", "sound.volume", "sound.tapEnabled"],
          enabledBy: "sound.enabled",
        },
        {
          title: "音の作り",
          keys: ["sound.pitch", "sound.brightness", "sound.reverb", "sound.reverbSeconds"],
          enabledBy: "sound.enabled",
        },
      ]),
      fromSection("tts", [
        { keys: ["tts.enabled"] },
        {
          title: "声",
          keys: [
            "tts.speaker",
            "tts.previewText",
            "tts.speedScale",
            "tts.volumeScale",
            "tts.pitchScale",
            "tts.intonationScale",
          ],
          advanced: ["tts.timeoutSeconds", "tts.cacheEntries"],
          enabledBy: "tts.enabled",
        },
        { title: "読み上げる文", keys: ["tts.phrases"], enabledBy: "tts.enabled" },
      ]),
      fromSection(
        "lines",
        [
          { keys: ["lines.enabled", "lines.model"], enabledBy: "lines.enabled" },
          {
            title: "いつ作るか",
            keys: ["lines.idleOnly", "lines.idleAfterSeconds", "lines.maxAgeMinutes"],
            enabledBy: "lines.enabled",
          },
          {
            title: "話題にふれる割合",
            keys: ["lines.weatherPercent", "lines.newsPercent"],
            enabledBy: "lines.enabled",
          },
          {
            title: "セリフの中身",
            keys: ["lines.situations", "lines.maxLength", "lines.systemPrompt"],
            advanced: ["lines.userPrompt"],
            enabledBy: "lines.enabled",
          },
          {
            title: "押したときのひとこと",
            keys: [
              "lines.clickEnabled",
              "lines.clickCount",
              "lines.clickMaxLength",
              "lines.clickSystemPrompt",
            ],
            advanced: ["lines.clickUserPrompt"],
            enabledBy: "lines.enabled",
          },
          {
            title: "LLM の動かし方",
            keys: [],
            advanced: [
              "lines.temperature",
              "lines.topP",
              "lines.maxTokens",
              "lines.timeoutSeconds",
              "lines.retrySeconds",
            ],
            enabledBy: "lines.enabled",
          },
        ],
        { panels: { top: "lines" } },
      ),
      fromSection(
        "topics",
        [
          {
            title: "天気",
            keys: [
              "topics.weatherPlace",
              "topics.latitude",
              "topics.longitude",
              "topics.weatherNow",
              "topics.weatherToday",
              "topics.weatherRain",
              "topics.weatherTomorrow",
            ],
            advanced: ["topics.weatherRefreshMinutes", "topics.weatherApiUrl"],
          },
          {
            title: "ニュース",
            keys: ["topics.newsFeeds", "topics.newsExclude", "topics.newsMaxAgeHours"],
            advanced: ["topics.newsRefreshMinutes"],
          },
          { title: "取りに行くとき", keys: [], advanced: ["topics.timeoutSeconds"] },
        ],
        { panels: { top: "topics" } },
      ),
    ],
  },
  {
    title: "文言",
    pages: [
      {
        id: "statusLabels",
        title: "状態の名前",
        description: "在室・外出・帰宅を画面に出すときの名前",
        groups: [{ keys: ["status.labels"] }],
      },
      fromSection(
        "kioskText",
        [
          {
            title: "見出しと呼びかけ",
            keys: [
              "kioskText.title",
              "kioskText.headline",
              "kioskText.subline",
              "kioskText.gestureHint",
            ],
          },
          {
            title: "顔をさがしているとき",
            keys: ["kioskText.scanning", "kioskText.unknownFace", "kioskText.heldFace"],
          },
          {
            title: "メンバーの一覧",
            keys: [
              "kioskText.empty",
              "kioskText.sinceSuffix",
              "kioskText.countUnit",
              "kioskText.registerButton",
            ],
          },
          {
            title: "準備中と、うまくいかないとき",
            keys: [
              "kioskText.cameraStarting",
              "kioskText.cameraUnavailable",
              "kioskText.modelsPreparing",
              "kioskText.modelsFailed",
              "kioskText.attendanceFailed",
            ],
          },
        ],
        { title: "待ち受け" },
      ),
      fromSection(
        "confirmText",
        [
          {
            title: "問いかけ",
            keys: [
              "confirmText.lead",
              "confirmText.question",
              "confirmText.current",
              "confirmText.currentBadge",
            ],
          },
          {
            title: "操作の案内",
            keys: [
              "confirmText.hintGesture",
              "confirmText.hintButton",
              "confirmText.hintThumbsDown",
              "confirmText.reject",
            ],
          },
        ],
        { title: "本人確認" },
      ),
      fromSection(
        "registerText",
        [
          { title: "見出し", keys: ["registerText.title", "registerText.back"] },
          {
            title: "人を選ぶ",
            keys: [
              "registerText.pickLead",
              "registerText.pickHint",
              "registerText.searchPlaceholder",
              "registerText.addButton",
              "registerText.emptyList",
              "registerText.noMatch",
              "registerText.faceCount",
              "registerText.noFace",
            ],
          },
          {
            title: "撮る",
            keys: [
              "registerText.captureLead",
              "registerText.captureHint",
              "registerText.replaceNote",
              "registerText.start",
              "registerText.capturing",
              "registerText.progress",
            ],
          },
          {
            title: "顔の写り",
            keys: [
              "registerText.lookNoFace",
              "registerText.lookTooSmall",
              "registerText.lookMany",
              "registerText.lookTurn",
              "registerText.lookOk",
            ],
          },
          {
            title: "ほかの人と同じ顔のとき",
            keys: [
              "registerText.duplicate",
              "registerText.duplicateContinue",
              "registerText.retake",
            ],
          },
          {
            title: "保存",
            keys: ["registerText.saving", "registerText.saved", "registerText.savedHint"],
          },
          {
            title: "うまくいかなかったとき",
            keys: [
              "registerText.failed",
              "registerText.failedAdd",
              "registerText.failedFaces",
              "registerText.failedFacesAfterAdd",
            ],
          },
          {
            title: "人を消す",
            keys: [
              "registerText.deleteMember",
              "registerText.deleteConfirm",
              "registerText.deleteYes",
              "registerText.cancel",
            ],
          },
        ],
        { title: "顔の登録" },
      ),
      fromSection(
        "memberText",
        [
          {
            title: "見出しと説明",
            keys: [
              "memberText.lead",
              "memberText.current",
              "memberText.local",
              "memberText.upstream",
            ],
          },
          {
            title: "ボタン",
            keys: [
              "memberText.addFace",
              "memberText.rename",
              "memberText.renameSave",
              "memberText.deleteFaces",
              "memberText.deleteMember",
              "memberText.merge",
              "memberText.close",
            ],
          },
          {
            title: "確かめるとき",
            keys: [
              "memberText.mergeLead",
              "memberText.confirmMerge",
              "memberText.confirmMergeYes",
              "memberText.confirmDeleteFaces",
              "memberText.confirmDeleteMember",
              "memberText.confirmYes",
              "memberText.cancel",
            ],
          },
          { title: "うまくいかなかったとき", keys: ["memberText.failed"] },
        ],
        { title: "メンバーの操作" },
      ),
    ],
  },
  {
    title: "つながりと本体",
    pages: [
      fromSection(
        "upstream",
        [
          { keys: ["upstream.enabled", "upstream.apiToken"], enabledBy: "upstream.enabled" },
          {
            title: "メンバーの取り込み",
            keys: ["upstream.membersEndpoint", "upstream.linkByName", "upstream.removeMissing"],
            advanced: ["upstream.membersTemplate", "upstream.syncIntervalSeconds"],
            enabledBy: "upstream.enabled",
          },
          {
            title: "状態の送信",
            keys: ["upstream.attendanceEndpoint", "upstream.collapseQueued"],
            advanced: ["upstream.attendanceTemplate", "status.upstreamValues"],
            enabledBy: "upstream.enabled",
          },
          {
            title: "顔の送信",
            keys: ["upstream.faceEndpoint", "upstream.sendFaces"],
            advanced: ["upstream.faceTemplate"],
            enabledBy: "upstream.enabled",
          },
          {
            title: "ほかの端末からの通知(Socket.IO)",
            keys: ["upstream.socketEndpoint"],
            advanced: [
              "upstream.socketEvent",
              "upstream.socketTemplate",
              "upstream.reconnectSeconds",
            ],
            enabledBy: "upstream.enabled",
          },
          {
            title: "待ち時間と送り直し",
            keys: [],
            advanced: [
              "upstream.requestTimeoutMs",
              "upstream.retryMinSeconds",
              "upstream.retryMaxSeconds",
            ],
            enabledBy: "upstream.enabled",
          },
        ],
        { panels: { top: "upstream" } },
      ),
      {
        id: "machine",
        title: "キオスク本体",
        description:
          "再起動・電源オフ・音量・ログと、本体の状態を画面の下に出すかどうか。本体の操作は本番機の acs-host が行う",
        groups: [
          { title: "音量", keys: ["system.volume"] },
          {
            title: "毎日の再起動",
            keys: ["system.rebootEnabled", "system.rebootTime"],
            enabledBy: "system.rebootEnabled",
          },
          {
            title: "状態の表示",
            keys: ["monitor.showOnKiosk", "monitor.hiddenInterfaces"],
            advanced: ["monitor.intervalSeconds", "monitor.upstreamCheckSeconds"],
          },
          { title: "ログの読み方", keys: ["system.logLines"] },
          { title: "本体とのやり取り", keys: [], advanced: ["system.hostTimeoutSeconds"] },
        ],
        panels: { top: "power", bottom: "logs" },
      },
      fromSection(
        "update",
        [
          {
            title: "新しいバージョンの確かめ方",
            keys: ["update.repository", "update.checkHours", "update.prereleases"],
            advanced: ["update.apiUrl", "update.timeoutSeconds"],
          },
        ],
        { panels: { top: "update", bottom: "about" } },
      ),
    ],
  },
];

/** すべてのページ(並び順) */
export const layoutPages: LayoutPage[] = settingsLayout.flatMap((category) => category.pages);

/** ページに置いた項目(ふだんの項目と詳しい設定の両方) */
export const pageKeys = (page: LayoutPage): SettingKey[] =>
  page.groups.flatMap((group) => [...group.keys, ...(group.advanced ?? [])]);

/** 項目を置いたページ */
export const pageOfKey = (key: string): LayoutPage | undefined =>
  layoutPages.find((page) => pageKeys(page).includes(key as SettingKey));

/** 詳しい設定にたたんだ項目か */
export const isAdvancedKey = (key: string): boolean =>
  layoutPages.some((page) =>
    page.groups.some((group) => group.advanced?.includes(key as SettingKey)),
  );
