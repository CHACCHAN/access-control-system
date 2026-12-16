import { type AttendanceStatus, characterVoice, type StatusChange } from "@acs/contracts";
import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api } from "../api";
import { ParticleField } from "../features/atmosphere/ParticleField";
import { PhotoBackdrop } from "../features/backdrop/PhotoBackdrop";
import { useCamera } from "../features/camera/useCamera";
import type { CharacterCue } from "../features/character/options";
import { ConfirmScene } from "../features/confirm/ConfirmScene";
import { ScreenDimmer } from "../features/display/ScreenDimmer";
import { useScreenIdle } from "../features/display/useScreenIdle";
import { useGesture } from "../features/gesture/useGesture";
import { usePresenceReport } from "../features/lines/presence";
import { speakClick, speakLine } from "../features/lines/speakLine";
import { MemberBoard } from "../features/members/MemberBoard";
import { MemberSheet } from "../features/members/MemberSheet";
import { useMembers } from "../features/members/MembersProvider";
import type { Member } from "../features/members/types";
import { StatusStrip } from "../features/monitor/StatusStrip";
import { useRecognition } from "../features/recognition/useRecognition";
import { ScannerPanel } from "../features/scanner/ScannerPanel";
import { useSettings, useSettingsContext } from "../features/settings/SettingsProvider";
import { sound } from "../features/sound/sound";
import { speak } from "../features/sound/speech";
import { useVision } from "../features/vision/VisionProvider";
import { useNow } from "../shared/hooks/useNow";
import { usePausableTimeout } from "../shared/hooks/usePausableTimeout";
import { Notice } from "../shared/Notice";
import { fill } from "../shared/text";
import { useMotion, usePalette } from "../shared/theme/Theme";

type StatusTrigger = StatusChange["trigger"];

/** キャラクタは Three.js ごと遅れて読み込む(待ち受けの画面を先に出すため) */
const CharacterLayer = lazy(() => import("../features/character/CharacterLayer"));

/** 時計。数字が変わった桁だけ、下から繰り上がる */
function Clock() {
  const now = useNow();
  const time = now.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
  const progress = now.getSeconds() / 60;

  return (
    <div className="w-fit">
      <time
        dateTime={now.toISOString()}
        className="flex font-figure text-[9.5rem] leading-[0.8] font-extralight tabular-nums"
      >
        {Array.from(time).map((char, index) => (
          <span
            // 桁の位置と数字の組をキーにして、変わった桁だけ作り直す
            // biome-ignore lint/suspicious/noArrayIndexKey: 桁の位置そのものが意味を持つ
            key={`${index}-${char}`}
            className={`inline-block motion-safe:animate-roll ${char === ":" ? "px-1 text-haze" : ""}`}
          >
            {char}
          </span>
        ))}
      </time>
      {/* 1 分の経過を細い線で示す */}
      <div className="mt-4 h-px bg-rule">
        <div
          className="h-px origin-left bg-paper transition-transform duration-1000 ease-linear"
          style={{ transform: `scaleX(${progress})` }}
        />
      </div>
    </div>
  );
}

function Today() {
  const now = useNow(30_000);
  const date = now.toLocaleDateString("ja-JP", { month: "long", day: "numeric" });
  const weekday = now.toLocaleDateString("ja-JP", { weekday: "long" });
  return (
    <p className="pb-6 text-right leading-snug">
      <span className="block text-2xl font-light">{date}</span>
      <span className="block text-lg text-haze">{weekday}</span>
    </p>
  );
}

/** いちばん大きな顔の中心を、映像の中の位置(0〜1。画面と同じく鏡に映した向き)で返す */
function faceSpot(
  face: { bbox: readonly [number, number, number, number] } | null,
  video: { width: number; height: number },
) {
  if (!face || video.width <= 0 || video.height <= 0) return null;
  const [x1, y1, x2, y2] = face.bbox;
  return { x: 1 - (x1 + x2) / 2 / video.width, y: (y1 + y2) / 2 / video.height };
}

export function KioskPage() {
  const settings = useSettings();
  if (!settings) {
    return <div className="grid h-full place-items-center text-haze">準備しています</div>;
  }
  return <Kiosk settings={settings} />;
}

function Kiosk({ settings }: { settings: NonNullable<ReturnType<typeof useSettings>> }) {
  const { connection } = useSettingsContext();
  const palette = usePalette();
  const motion = useMotion();
  const { video, state: camera } = useCamera();
  const vision = useVision();
  const { members } = useMembers();
  const [params] = useSearchParams();
  const [confirming, setConfirming] = useState<Member | null>(null);
  /** 一覧で押して開いたメンバーの ID(メンバーの操作の画面) */
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ id: number; text: string } | null>(null);
  /** キャラクタに知らせた最後の出来事(状態を変えた) */
  const [characterCue, setCharacterCue] = useState<CharacterCue | null>(null);
  // 一覧が変わったら、本人確認中の人の情報(今の状態など)も新しくする
  const current = confirming && (members?.find((m) => m.id === confirming.id) ?? null);
  const sheetMember = sheetId ? (members?.find((m) => m.id === sheetId) ?? null) : null;

  // 開いている人が一覧から消えたら(ほかの画面で消されたなど)、その画面を閉じる
  useEffect(() => {
    if (!members) return;
    if (confirming && !members.some((m) => m.id === confirming.id)) setConfirming(null);
    if (sheetId && !members.some((m) => m.id === sheetId)) setSheetId(null);
  }, [members, confirming, sheetId]);

  // 設定で一覧から開けなくしたら、開いている画面も閉じる
  const sheetEnabled = settings.memberSheet.enabled;
  useEffect(() => {
    if (!sheetEnabled) setSheetId(null);
  }, [sheetEnabled]);

  // 人がいないときに暗くする・消す。本人確認やメンバーの操作の画面を出している間は人がいるとみなす
  const busy = confirming !== null || sheetId !== null;
  // 人がいる間は、サーバーにセリフを作らせない(顔認識と CPU を取り合わないように)
  const reportPresence = usePresenceReport({
    enabled: settings.lines.enabled && settings.tts.enabled,
    idleAfterSeconds: settings.lines.idleAfterSeconds,
    busy,
  });
  const screen = useScreenIdle(settings.display, busy, reportPresence);
  const screenOff = screen.state === "off";

  // 手の形は、本人確認の最中で、手のモデルを読み込めているときだけ判定する
  const handsOn =
    confirming !== null &&
    settings.gesture.enabled &&
    vision.state.phase === "ready" &&
    vision.state.hands;

  const { view: recognition, hold } = useRecognition({
    video,
    settings,
    // メンバーの操作の画面を開いている間は、顔で呼ばない
    active: camera === "live" && sheetId === null,
    confirming,
    hands: handsOn,
    idle: screenOff,
    onSeen: screen.wake,
    onRecognized: (member) => {
      sound.play("recognized");
      setConfirming(member);
    },
    // 選ばないまま立ち去った人は、戻ってきたらまた呼べるよう、呼ばない時間にはしない
    onLeft: () => setConfirming(null),
  });

  const gesture = useGesture({
    session: confirming?.id ?? null,
    sample: handsOn ? recognition : null,
    settings,
    currentStatus: current?.status ?? null,
    onStatus: (status) => {
      if (!current) return;
      sound.play("confirm");
      void applyStatus(current, status, "gesture");
    },
    onReject: () => {
      if (!current) return;
      sound.play("back");
      close(current, "reject");
    },
  });

  // 本人確認の画面で、なにも選ばれないまま時間が過ぎたら閉じる。手を見せている間は止める
  const confirmTimer = usePausableTimeout({
    resetKey: confirming,
    seconds: settings.recognition.confirmTimeoutSeconds,
    paused: settings.gesture.pauseConfirmTimeout && gesture.engaged,
    onExpire: () => {
      if (!confirming) return;
      // だれも選ばないまま映り続けていたなら、映っている顔とその人を取り違えている見込みが高い
      hold(confirming.id, "reject");
      setConfirming(null);
    },
  });

  const { appearance, kioskText } = settings;

  /** キャラクタの体を押した。読み上げが鳴っていなければ、ひとことを読む(いま出ているモデルの声で) */
  const poke = (model: string) => {
    if (!settings.tts.enabled || sound.speaking()) return;
    speakClick(model).catch((error) =>
      console.warn("[lines] 押したときのひとことを読めませんでした", error),
    );
  };

  const close = (member: Member, reason: "status" | "reject") => {
    hold(member.id, reason);
    setConfirming(null);
  };

  const applyStatus = async (member: Member, status: AttendanceStatus, trigger: StatusTrigger) => {
    close(member, "status");
    setSheetId(null);
    setCharacterCue({ id: Date.now(), status });
    if (settings.tts.enabled) {
      const text = fill(settings.tts.phrases[status], { name: member.name }).trim();
      const warn = (error: unknown) => console.warn("[tts] 読み上げられませんでした", error);
      // キャラクタの切り替えのルールで、この状態を選んだときに出るモデルの声で読む(サーバーも同じ声を選ぶ)
      const voice = characterVoice(settings.character, status, new Date());
      if (text && settings.lines.enabled) {
        // 作り置きのセリフ(なければサーバーが「読み上げ」の文を読む)。サーバーに頼めなければ、ここで文を読む
        speakLine(member.id, status).catch((error) => {
          console.warn("[lines] セリフを読み上げられませんでした", error);
          speak(text, voice).catch(warn);
        });
      } else if (text) {
        speak(text, voice).catch(warn);
      }
    }
    // 記録できなかったときは、画面の下にお知らせを出す(選んだ人が気づけるように)
    const failed = (reason: unknown) => {
      console.warn("[attendance] 状態を変えられませんでした", reason);
      sound.play("failed");
      const text = fill(kioskText.attendanceFailed, {
        name: member.name,
        status: settings.status.labels[status],
      });
      if (text) setNotice({ id: Date.now(), text });
    };
    try {
      const res = await api.attendance[":memberId"].$post({
        param: { memberId: member.id },
        json: { status, trigger },
      });
      if (!res.ok) failed(res.status);
    } catch (error) {
      failed(error);
    }
  };

  return (
    <div className="relative h-full">
      <PhotoBackdrop
        source={appearance.photos}
        opacity={appearance.photoOpacity}
        intervalSeconds={appearance.photoIntervalSeconds}
        initialIndex={Number(params.get("photo") ?? 0) || 0}
        paused={screenOff}
      />
      {appearance.particlesEnabled && (
        <ParticleField
          count={appearance.particleCount}
          speed={appearance.particleSpeed}
          color={palette.paper}
          motion={motion}
          paused={screenOff}
        />
      )}

      <div className="relative z-10 grid h-full grid-rows-[auto_1fr_auto] px-14 pt-7 pb-6">
        <header className="flex items-center gap-8 motion-safe:animate-fade">
          {kioskText.title && (
            <p className="text-lg font-medium tracking-wide">{kioskText.title}</p>
          )}
          <nav className="ml-auto flex gap-3">
            {kioskText.registerButton && (
              <Link to="/register" className="btn px-5 py-2">
                {kioskText.registerButton}
              </Link>
            )}
            <Link to="/settings" className="btn px-5 py-2">
              設定
            </Link>
          </nav>
        </header>

        <main className="grid min-h-0 grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] gap-20 pt-8 pb-6">
          <ScannerPanel
            settings={settings}
            video={video}
            camera={camera}
            vision={vision.state}
            recognition={recognition}
            palette={palette}
            motion={motion}
            paused={current !== null || sheetMember !== null || screenOff}
          />
          <div className="flex min-h-0 flex-col gap-10">
            <div className="flex items-end justify-between motion-safe:animate-fade">
              <Clock />
              <Today />
            </div>
            {/*
              スクロールバーは右の余白(px-14)に出して、一覧の右端を時計の行と揃えたままにする。
              下端は溶かして消し、最後の行がその陰に残らないよう同じだけ下に余白を足す
            */}
            {/* 行を押したときの地は左右にはみ出すので、左にも同じだけ余白を足す */}
            <div
              data-character-spot="climb"
              className="scroll-fade -mr-8 -ml-3 min-h-0 overflow-y-auto pr-[calc(2rem-9px)] pb-12 pl-3 [scrollbar-gutter:stable]"
            >
              <MemberBoard
                members={members ?? []}
                settings={settings}
                onSelect={sheetEnabled ? (member) => setSheetId(member.id) : undefined}
              />
            </div>
          </div>
        </main>

        <StatusStrip settings={settings} connection={connection} />
      </div>

      {current && (
        <ConfirmScene
          member={current}
          settings={settings}
          video={video}
          palette={palette}
          motion={motion}
          gesture={gesture}
          recognition={recognition}
          timer={confirmTimer}
          onSelect={(status) => void applyStatus(current, status, "tap")}
          onReject={() => close(current, "reject")}
        />
      )}

      {sheetMember && !current && (
        <MemberSheet
          key={sheetMember.id}
          member={sheetMember}
          settings={settings}
          onSelect={(status) => void applyStatus(sheetMember, status, "board")}
          onClose={() => setSheetId(null)}
        />
      )}

      {settings.character.enabled && (
        <Suspense fallback={null}>
          <CharacterLayer
            character={settings.character}
            grainSize={appearance.grainSize}
            palette={palette}
            motion={motion}
            paused={screenOff}
            grabbable={!busy}
            attention={confirming !== null}
            home={Boolean(current) || Boolean(sheetMember)}
            cue={characterCue}
            gaze={faceSpot(recognition.primary, recognition.video)}
            onPoke={poke}
            liveInUi
          />
        </Suspense>
      )}

      {notice && (
        <Notice
          key={notice.id}
          text={notice.text}
          seconds={settings.display.noticeSeconds}
          onDone={() => setNotice(null)}
        />
      )}

      <ScreenDimmer state={screen.state} dimOpacity={settings.display.dimOpacity} />
    </div>
  );
}
