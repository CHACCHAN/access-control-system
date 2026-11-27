import type { AttendanceStatus, Settings } from "@acs/contracts";
import type { HandGesture } from "@acs/vision";
import type { HandResult } from "@acs/vision/engine";
import { useEffect, useRef, useState } from "react";
import { sound } from "../sound/sound";
import { isStatusGesture, type StatusGesture, statusOf } from "./gestures";

export interface GestureCountdown {
  gesture: StatusGesture;
  status: AttendanceStatus;
  secondsLeft: number;
  totalSeconds: number;
}

interface Options {
  /** 本人確認している人の id。替わったら最初から数え直す。null の間は何もしない */
  session: string | null;
  /** 解析のたびに新しくなる結果。手を判定していなければ null */
  sample: { hand: HandResult | null } | null;
  settings: Settings;
  /** 今の状態。同じ状態への手の形は無視する */
  currentStatus: AttendanceStatus | null;
  onStatus: (status: AttendanceStatus) => void;
  onReject: () => void;
}

/**
 * 本人確認の画面での手の形。旧実装の useGestureStatusLoop の考え方を引き継ぐ。
 * 同じ形が設定の回数続いたら、割り当てた状態のカウントダウンを始め、0 になったら確定する。
 * カウント中に手を下ろす・形を変えると取り消す。親指を下に向けると「ちがいます」。
 * 手を見失っても gesture.missTolerance 回までは、手を出したままとみなす(検出のちらつきで取り消さない)。
 */
export function useGesture({
  session,
  sample,
  settings,
  currentStatus,
  onStatus,
  onReject,
}: Options) {
  const [detected, setDetected] = useState<HandGesture | null>(null);
  const [countdown, setCountdown] = useState<GestureCountdown | null>(null);
  /** 手を出している最中か(少し取りこぼしても続いているとみなす) */
  const [engaged, setEngaged] = useState(false);
  const state = useRef({
    session: null as string | null,
    last: null as HandGesture | null,
    streak: 0,
    pending: null as { gesture: StatusGesture; status: AttendanceStatus } | null,
    misses: 0,
    /** 手が続けて見えなかった回数(まだ一度も見えていなければ無限大) */
    handMisses: Number.POSITIVE_INFINITY,
    timer: undefined as ReturnType<typeof setInterval> | undefined,
    fired: false,
  });
  const live = useRef({ settings, currentStatus, onStatus, onReject });
  live.current = { settings, currentStatus, onStatus, onReject };

  // 画面を離れたら、数えている途中のカウントダウンを止める
  useEffect(() => {
    const s = state.current;
    return () => clearInterval(s.timer);
  }, []);

  useEffect(() => {
    const s = state.current;
    // 人が替わったら、最初から数え直す
    if (s.session !== session) {
      clearInterval(s.timer);
      Object.assign(s, {
        session,
        last: null,
        streak: 0,
        pending: null,
        misses: 0,
        handMisses: Number.POSITIVE_INFINITY,
        fired: false,
      });
      setCountdown(null);
    }
    const { gesture: rules } = live.current.settings;
    const gesture = session && sample ? (sample.hand?.gesture ?? null) : null;
    setDetected(gesture);
    s.handMisses = gesture ? 0 : s.handMisses + 1;
    setEngaged(
      session !== null &&
        sample !== null &&
        (s.handMisses <= rules.missTolerance || s.pending !== null),
    );
    if (!session || !sample || s.fired) return;

    const cancel = () => {
      clearInterval(s.timer);
      s.pending = null;
      s.misses = 0;
      // 取り消したあとは、同じ形でも stableCount 回続くまで始めない
      s.last = null;
      s.streak = 0;
      setCountdown(null);
    };

    if (s.pending) {
      if (gesture === s.pending.gesture) s.misses = 0;
      else if (++s.misses > rules.missTolerance) cancel();
      return;
    }

    if (gesture && gesture === s.last) s.streak += 1;
    else s.streak = gesture ? 1 : 0;
    s.last = gesture;
    if (!gesture || s.streak < rules.stableCount) return;

    if (gesture === "thumbsDown") {
      if (!rules.rejectByThumbsDown) return;
      s.fired = true;
      live.current.onReject();
      return;
    }
    // 状態を割り当てられない形(不明)・割り当てのない形・今の状態と同じ状態の形は無視する
    if (!isStatusGesture(gesture)) return;
    const status = statusOf(rules.statusMap, gesture);
    if (status === null || status === live.current.currentStatus) return;

    if (rules.countdownSeconds <= 0) {
      s.fired = true;
      live.current.onStatus(status);
      return;
    }
    const total = rules.countdownSeconds;
    let left = total;
    s.pending = { gesture, status };
    s.misses = 0;
    sound.play("begin");
    setCountdown({ gesture, status, secondsLeft: left, totalSeconds: total });
    s.timer = setInterval(() => {
      left -= 1;
      if (left > 0) {
        sound.play("shutter", total - left);
        setCountdown({ gesture, status, secondsLeft: left, totalSeconds: total });
        return;
      }
      cancel();
      s.fired = true;
      live.current.onStatus(status);
    }, 1000);
  }, [session, sample]);

  return { detected, countdown, engaged };
}
