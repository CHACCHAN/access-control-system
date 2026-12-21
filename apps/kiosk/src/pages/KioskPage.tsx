import { type AttendanceStatus, characterVoice, type StatusChange } from "@acs/contracts";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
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
import { usePausableTimeout } from "../shared/hooks/usePausableTimeout";
import { Icon, Identity, Startup } from "../shared/Identity";
import { Notice } from "../shared/Notice";
import { fill } from "../shared/text";
import { useMotion, usePalette } from "../shared/theme/Theme";

type StatusTrigger = StatusChange["trigger"];

/** キャラクタは Three.js ごと遅れて読み込む(待ち受けの画面を先に出すため) */
const CharacterLayer = lazy(() => import("../features/character/CharacterLayer"));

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
    return <Startup />;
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
  const openSheet = useCallback((member: Member) => setSheetId(member.id), []);
  const [notice, setNotice] = useState<{ id: number; text: string; success?: boolean } | null>(
    null,
  );
  /** キャラクタに知らせた最後の出来事(状態を変えた) */
  const [characterCue, setCharacterCue] = useState<CharacterCue | null>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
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
  useLayoutEffect(() => {
    if (!busy) lastFocus.current?.focus({ preventScroll: true });
  }, [busy]);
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
      if (!res.ok) return failed(res.status);
    } catch (error) {
      return failed(error);
    }
    setNotice({
      id: Date.now(),
      text: `${member.name}さんを「${settings.status.labels[status]}」に変更しました`,
      success: true,
    });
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
  };

  return (
    <div className="relative h-full" data-paused={screenOff}>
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

      <div
        className="kiosk-shell"
        onFocusCapture={(event) => {
          lastFocus.current = event.target;
        }}
        inert={Boolean(current || sheetMember)}
      >
        <header className="masthead">
          <Identity title={kioskText.title} />
          <nav className="ml-auto flex gap-3">
            {kioskText.registerButton && (
              <Link to="/register" className="btn btn-solid">
                <Icon name="add" />
                {kioskText.registerButton}
              </Link>
            )}
            <Link to="/settings" className="btn" aria-label="設定">
              <Icon name="settings" />
              <span className="max-sm:hidden">設定</span>
            </Link>
          </nav>
        </header>
        <main className="kiosk-main">
          <ScannerPanel
            settings={settings}
            hasMembers={!!members?.length}
            video={video}
            camera={camera}
            vision={vision.state}
            recognition={recognition}
            palette={palette}
            motion={motion}
            paused={current !== null || sheetMember !== null || screenOff}
          />
          <MemberBoard
            members={members}
            settings={settings}
            idle={screen.state !== "on"}
            changeId={characterCue?.id}
            onSelect={sheetEnabled ? openSheet : undefined}
          />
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
          success={notice.success}
          seconds={
            notice.success
              ? Math.min(3, settings.display.noticeSeconds)
              : settings.display.noticeSeconds
          }
          onDone={() => setNotice(null)}
        />
      )}

      <ScreenDimmer state={screen.state} dimOpacity={settings.display.dimOpacity} />
    </div>
  );
}
