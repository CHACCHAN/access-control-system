import { ATTENDANCE_STATUSES, type AttendanceStatus, type Settings } from "@acs/contracts";
import type { HandGesture } from "@acs/vision";
import { useEffect, useRef } from "react";
import { endsAtOf, type PausableTimer } from "../../shared/hooks/usePausableTimeout";
import { TimeGauge } from "../../shared/TimeGauge";
import type { Palette } from "../../shared/theme/Theme";
import { atmosphere } from "../atmosphere/atmosphere";
import { GESTURES } from "../gesture/GestureGuide";
import { STATUS_GESTURES, statusOf } from "../gesture/gestures";
import type { GestureCountdown } from "../gesture/useGesture";
import { useGesturesReady } from "../gesture/useGesturesReady";
import type { Member } from "../members/types";
import type { RecognitionView } from "../recognition/useRecognition";
import { FollowCamera } from "./FollowCamera";

/** その状態に割り当てた手の形(グー・チョキ・パー・親指を上の順) */
function gesturesFor(settings: Settings, status: AttendanceStatus) {
  return GESTURES.filter((g) => settings.gesture.statusMap[g.key] === status);
}

interface Props {
  member: Member;
  settings: Settings;
  video: HTMLVideoElement;
  palette: Palette;
  motion: boolean;
  /** 手の形の判定(いま見えている形と、確定までのカウントダウン) */
  gesture: { detected: HandGesture | null; countdown: GestureCountdown | null };
  /** 照合の結果。カメラが追う顔と、顔も手も映らなくなった時刻(absentSince)に使う */
  recognition: RecognitionView;
  /** 自動で閉じるまでのタイマー(手を見せている間は止まる) */
  timer: PausableTimer | null;
  onSelect: (status: AttendanceStatus) => void;
  onReject: () => void;
}

/**
 * 顔が分かったときの画面。カメラは顔に寄って追い、粒子がその周りに集まる。
 * 名前がぼけた状態から焼き付き、状態のボタンが下から順に出る。
 * 手の形の案内とボタンの手の形は、手の形が実際に使えるとき(手のモデルを読み込めているとき)だけ出す。
 */
export function ConfirmScene({
  member,
  settings,
  video,
  palette,
  motion,
  gesture: hand,
  recognition,
  timer,
  onSelect,
  onReject,
}: Props) {
  const frameRef = useRef<HTMLElement>(null);
  const labels = settings.status.labels;
  const text = settings.confirmText;
  const { statusMap, rejectByThumbsDown } = settings.gesture;
  const { absentSince } = recognition;
  // 手の形が使えるのは、設定で使うことになっていて、手のモデルを読み込めているときだけ
  const gesturesOn = useGesturesReady(settings);
  const anyAssigned = STATUS_GESTURES.some((g) => statusMap[g] !== "none");
  const hint = gesturesOn && anyAssigned ? text.hintGesture : text.hintButton;
  const showThumbsDown = gesturesOn && rejectByThumbsDown && text.hintThumbsDown;
  // いま見えている手の形に割り当てた状態(明るくするボタン)
  const seenStatus = gesturesOn ? statusOf(statusMap, hand.detected) : null;

  // 自動で閉じるまでの残り。顔が映らなくなったら、立ち去ったとみなして閉じるまでの残りに替える
  const leave = settings.recognition.confirmLeaveSeconds;
  const timeoutEnds = timer ? endsAtOf(timer) : Infinity;
  const leaveEnds = absentSince !== null && leave > 0 ? absentSince + leave * 1000 : Infinity;
  const leaving = leaveEnds < timeoutEnds;

  useEffect(() => {
    atmosphere.gather(frameRef.current);
    return () => atmosphere.release();
  }, []);

  const select = (status: AttendanceStatus, button: HTMLElement) => {
    atmosphere.burstFrom(button);
    onSelect(status);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-name"
      className="fixed inset-0 z-30 grid grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] gap-16 bg-field px-14 py-12 motion-safe:animate-fade"
    >
      <figure ref={frameRef} className="relative min-h-0 overflow-hidden rounded-[3px] bg-deep">
        <FollowCamera
          video={video}
          palette={palette}
          settings={settings}
          motion={motion}
          memberId={member.id}
          recognition={recognition}
        />
      </figure>

      {/* キャラクタの定位置: この列の、状態のボタンより上に大きく出る */}
      <div data-character-home className="flex min-h-0 flex-col">
        {text.lead && <p className="text-xl text-haze motion-safe:animate-fade">{text.lead}</p>}
        <h2
          id="confirm-name"
          className="display mt-4 text-[8.5rem] leading-none font-light motion-safe:animate-develop"
          style={{ animationDelay: "250ms" }}
        >
          {member.name}
        </h2>
        {text.question && (
          <p
            className="display mt-5 text-6xl font-light motion-safe:animate-develop"
            style={{ animationDelay: "550ms" }}
          >
            {text.question}
          </p>
        )}
        {text.current && (
          <p
            className="mt-8 text-xl text-haze motion-safe:animate-fade"
            style={{ animationDelay: "800ms" }}
          >
            {text.current.replaceAll("{status}", labels[member.status])}
          </p>
        )}

        <div data-character-home-floor className="mt-auto grid grid-cols-3 gap-4">
          {ATTENDANCE_STATUSES.map((status, index) => {
            const shapes = gesturesOn ? gesturesFor(settings, status) : [];
            const isCurrent = status === member.status;
            const counting = hand.countdown?.status === status ? hand.countdown : null;
            const seen = !isCurrent && seenStatus === status;
            return (
              <button
                key={status}
                type="button"
                disabled={isCurrent}
                data-sound="confirm"
                onClick={(event) => select(status, event.currentTarget)}
                className={`btn relative h-40 flex-col items-start justify-between overflow-hidden p-6 text-left motion-safe:animate-rise ${seen || counting ? "bg-paper/12" : ""}`}
                style={{ animationDelay: `${900 + index * 90}ms` }}
              >
                <span className="flex w-full items-start justify-between gap-3">
                  {/* 同じ状態に手の形を 2 つ以上割り当てたときは、すべて並べる */}
                  <span className="flex gap-1">
                    {shapes.map(({ key, Icon }) => (
                      <Icon key={key} className="size-12" />
                    ))}
                  </span>
                  {counting ? (
                    <span className="font-figure text-5xl leading-none tabular-nums">
                      {counting.secondsLeft}
                    </span>
                  ) : (
                    shapes.length > 0 && (
                      <span className="text-right text-base opacity-75">
                        {shapes.map((g) => g.name).join("・")}
                      </span>
                    )
                  )}
                </span>
                <span className="flex w-full items-baseline justify-between">
                  <span className="display text-4xl font-medium">{labels[status]}</span>
                  {isCurrent && text.currentBadge && (
                    <span className="text-base">{text.currentBadge}</span>
                  )}
                </span>
                {/* 手の形で選んでいるときは、確定までの時間を下の線で示す */}
                {counting && (
                  <TimeGauge mode="fill" seconds={counting.totalSeconds} className="h-1.5" />
                )}
              </button>
            );
          })}
        </div>

        <div
          className="mt-6 flex items-center justify-between gap-6 motion-safe:animate-fade"
          style={{ animationDelay: "1200ms" }}
        >
          <div className="text-lg text-haze">
            {hint && <p>{hint}</p>}
            {showThumbsDown && <p>{text.hintThumbsDown}</p>}
          </div>
          <button
            type="button"
            data-sound="back"
            onClick={onReject}
            className={`btn px-8 py-4 text-xl ${gesturesOn && rejectByThumbsDown && hand.detected === "thumbsDown" ? "bg-paper/12" : ""}`}
          >
            {text.reject}
          </button>
        </div>
      </div>

      {leaving ? (
        <TimeGauge
          key={`leave-${absentSince}`}
          seconds={leave}
          endsAt={leaveEnds}
          className="h-1.5"
        />
      ) : (
        timer && (
          <TimeGauge
            key={`timeout-${timer.round}`}
            seconds={timer.seconds}
            endsAt={timeoutEnds}
            paused={timer.paused}
            className="h-1.5"
          />
        )
      )}
    </div>
  );
}
