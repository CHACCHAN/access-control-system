import type { Settings } from "@acs/contracts";
import { pickMatch } from "@acs/vision";
import type { HandResult } from "@acs/vision/engine";
import { useCallback, useEffect, useRef, useState } from "react";
import { isSomeoneThere } from "../display/idle";
import { useMembers } from "../members/MembersProvider";
import type { Member } from "../members/types";
import type { AnalyzeResult, PrimaryFace } from "../vision/protocol";
import { useFaceLoop } from "../vision/useFaceLoop";
import { createTracker, heldMembers, holdMember, observeMatch, resetStreak } from "./tracker";

/** 映像に映っている顔の様子 */
export type Sighting =
  | { kind: "none" }
  /** 顔は見えるが、照合するには小さい */
  | { kind: "far"; face: PrimaryFace }
  /** 照合したが、登録された誰とも一致しない */
  | { kind: "unknown"; face: PrimaryFace }
  /** 呼ばない時間の人(状態を変えた直後や「ちがいます」を押した直後) */
  | {
      kind: "held";
      face: PrimaryFace;
      member: Member;
      /** また呼ぶようになる時刻(Date.now() の値)と、呼ばない時間の長さ(秒) */
      until: number;
      seconds: number;
    }
  /** 一致した(続けて一致したら本人確認に進む) */
  | { kind: "match"; face: PrimaryFace; member: Member };

export interface RecognitionView {
  sighting: Sighting;
  /** いちばん大きく映っている顔。なければ null */
  primary: PrimaryFace | null;
  video: { width: number; height: number };
  /** 手の形を判定していれば、その結果 */
  hand: HandResult | null;
  /** 顔が映らなくなった時刻(Date.now() の値)。映っていれば null */
  absentSince: number | null;
}

interface Options {
  video: HTMLVideoElement;
  settings: Settings;
  /** false の間は解析を止める(カメラが使えないときなど) */
  active: boolean;
  /** 本人確認の画面に出している人。いなければ null */
  confirming: Member | null;
  /** 手の形も判定する(本人確認の最中でジェスチャーが使えるとき) */
  hands: boolean;
  /**
   * 画面を消している(疑似消灯)。この間は設定 display.offIntervalMs の間隔で顔があるかだけを調べ、
   * 顔ベクトルも手も求めない(人が来たら onSeen で知らせ、画面を点けてもらう)
   */
  idle?: boolean;
  /** 人がいるとみなせる顔(設定 display.wakeFaceRatio 以上)か手が映った。解析のたびに呼ぶ */
  onSeen?: () => void;
  /** 同じ人と続けて一致した。本人確認の最中なら、別の人に替わったときだけ呼ぶ */
  onRecognized: (member: Member) => void;
  /** 本人確認の最中に、顔が映らないまま設定の時間がたった(その人が立ち去った) */
  onLeft: () => void;
}

/**
 * 顔認識。同じ人と続けて一致したら onRecognized を呼ぶ。
 * 状態を変えた・取り消した人は、設定の時間だけ続けて呼ばない(hold で登録する)。
 * 状態を変えた人は短い時間がたてば、映ったままでもまた呼ぶ。
 *
 * 呼ばない人は照合の相手から外す。そのため、
 * - 前の人がまだ映っていても、大きい順に次の顔を照合して後ろの人に気づける
 * - 「ちがいます」で外した人の代わりに、本当の人と照合し直せる
 *
 * 本人確認の画面を出している間も照合は続け、別の人が来たら切り替え、誰もいなくなったら閉じる。
 */
export function useRecognition({
  video,
  settings,
  active,
  confirming,
  hands,
  idle = false,
  onRecognized,
  onLeft,
  onSeen,
}: Options) {
  const { members, gallery } = useMembers();
  const [view, setView] = useState<RecognitionView>({
    sighting: { kind: "none" },
    primary: null,
    video: { width: 0, height: 0 },
    hand: null,
    absentSince: null,
  });
  /** 続けて一致した回数と、呼ばない時間 */
  const tracker = useRef(createTracker());
  /** 最後に顔が映っていた時刻 */
  const lastSeenAt = useRef(0);

  const { recognition } = settings;
  const confirmingId = confirming?.id ?? null;

  // 本人確認を出した(または切り替えた)時点から、いなくなるまでの時間を数え直す
  useEffect(() => {
    if (confirmingId) lastSeenAt.current = Date.now();
  }, [confirmingId]);

  const onResult = (result: AnalyzeResult) => {
    const size = { width: result.width, height: result.height };
    const face = result.primary;
    const now = Date.now();
    const held = heldMembers(tracker.current, now);

    const candidates = [face, ...result.others];
    const { found, primaryHeld } = pickMatch(
      candidates.map((c) => c?.embedding ?? null),
      gallery,
      { threshold: recognition.matchThreshold, margin: recognition.matchMargin, held },
    );
    const find = (id: string | null) => (id && members?.find((m) => m.id === id)) || null;
    const target = found ? candidates[found.index] : null;
    const matched = find(found?.memberId ?? null);

    let sighting: Sighting = { kind: "none" };
    if (target && matched) {
      sighting = { kind: "match", face: target, member: matched };
    } else if (face) {
      const heldMember = find(primaryHeld);
      const heldFor = primaryHeld ? tracker.current.holds.get(primaryHeld) : undefined;
      if (!face.embedding && face.widthRatio < recognition.minFaceWidthRatio) {
        sighting = { kind: "far", face };
      } else if (heldMember && heldFor) {
        // 呼ばない時間の人なら「知らない顔」とは言わず、だれかを示す
        sighting = { kind: "held", face, member: heldMember, ...heldFor };
      } else {
        sighting = { kind: "unknown", face };
      }
    }
    if (isSomeoneThere(face, result.hand !== null, settings.display.wakeFaceRatio)) onSeen?.();
    // 手で顔が隠れていても、手が見えていればその人はまだいる
    const present = face !== null || result.hand !== null;
    if (present) lastSeenAt.current = now;
    setView({
      sighting,
      primary: face,
      video: size,
      hand: result.hand,
      absentSince: present ? null : lastSeenAt.current,
    });

    if (confirmingId) {
      const leave = recognition.confirmLeaveSeconds;
      if (leave > 0 && now - lastSeenAt.current >= leave * 1000) {
        resetStreak(tracker.current);
        onLeft();
        return;
      }
    }

    // 撮った時刻は、結果が届いた時刻から推論にかかった時間を引いて見積もる
    const recognized = observeMatch(tracker.current, matched?.id ?? null, now - result.ms, {
      stableFrames: recognition.stableFrames,
      confirmingId,
      switchToNewFace: recognition.switchToNewFace,
    });
    if (recognized && matched) onRecognized(matched);
  };

  useFaceLoop(video, {
    active,
    intervalMs: idle
      ? settings.display.offIntervalMs
      : hands
        ? Math.min(recognition.intervalMs, settings.gesture.pollIntervalMs)
        : recognition.intervalMs,
    // 登録された顔がなければ、照合しても誰とも一致しないので顔ベクトルは求めない。
    // 画面を消している間は、人がいるかだけ分かればよいので求めない
    options: { embed: !idle && gallery.length > 0, hands: hands && !idle },
    onResult,
  });

  /**
   * その人を、設定の時間だけ続けて呼ばないようにする(本人確認の画面を閉じるときに呼ぶ)。
   * 状態を入れたあと(status)は短く、取り違え(reject)のあとは長く待つ。
   * 呼ばない時間が 0 秒でも、また recognition.stableFrames 回続けて一致するまでは呼ばない
   */
  const hold = useCallback(
    (memberId: string, reason: "status" | "reject") => {
      const seconds =
        reason === "status" ? recognition.repeatCooldownSeconds : recognition.rejectCooldownSeconds;
      holdMember(tracker.current, memberId, seconds, Date.now());
    },
    [recognition.repeatCooldownSeconds, recognition.rejectCooldownSeconds],
  );

  return { view, hold };
}
