/**
 * 照合の結果を数えて、本人確認を開く(切り替える)かどうかを決める。
 * React に頼らない純粋なロジックにして、useRecognition から使い、テストもここで行う。
 */

/** 呼ばない時間。また呼ぶようになる時刻(Date.now() の値)と、その長さ(秒) */
export interface Hold {
  until: number;
  seconds: number;
}

export interface Tracker {
  /** 同じ人と続けて一致した回数 */
  streak: { memberId: string | null; count: number };
  /** これより前に撮ったコマの一致は数えない(Date.now() の値) */
  countFrom: number;
  /** メンバーの ID ごとの呼ばない時間 */
  holds: Map<string, Hold>;
}

export interface ObserveRules {
  /** この回数続けて一致したら開く */
  stableFrames: number;
  /** 本人確認の画面に出している人。いなければ null */
  confirmingId: string | null;
  /** 本人確認の最中に、別の人と続けて一致したら切り替えるか */
  switchToNewFace: boolean;
}

export function createTracker(): Tracker {
  return { streak: { memberId: null, count: 0 }, countFrom: 0, holds: new Map() };
}

/** 続けて一致した回数を 0 に戻す */
export function resetStreak(tracker: Tracker) {
  tracker.streak = { memberId: null, count: 0 };
}

/**
 * その人を seconds 秒のあいだ呼ばない(本人確認の画面を閉じたときに呼ぶ)。
 * 続けて一致した回数も 0 に戻し、閉じる前に撮ったコマの結果は数えないようにする。
 * 本人確認の画面を出している間もその人との一致は数え続けているので、戻さないと、
 * 呼ばない時間が 0 秒(または解析の間隔より短い)とき、閉じた直後の 1 回の一致だけで、また本人確認が開いてしまう。
 */
export function holdMember(tracker: Tracker, memberId: string, seconds: number, now: number) {
  tracker.holds.set(memberId, { until: now + seconds * 1000, seconds });
  resetStreak(tracker);
  tracker.countFrom = now;
}

/** 呼ばない時間の切れたものを消し、いま呼ばない人を返す */
export function heldMembers(tracker: Tracker, now: number): Set<string> {
  const held = new Set<string>();
  for (const [id, { until }] of tracker.holds) {
    if (until > now) held.add(id);
    else tracker.holds.delete(id);
  }
  return held;
}

/**
 * 1 回の照合の結果(一致した人。なければ null)を数える。capturedAt はそのコマを撮った時刻。
 * 本人確認を開く(切り替える)ときはその人の ID を返し、数えた回数を 0 に戻す。
 */
export function observeMatch(
  tracker: Tracker,
  matchedId: string | null,
  capturedAt: number,
  rules: ObserveRules,
): string | null {
  // 画面を閉じる前に撮り始めていたコマは、閉じたあとの一致として数えない
  if (capturedAt < tracker.countFrom) return null;
  const { streak } = tracker;
  if (matchedId && streak.memberId === matchedId) streak.count += 1;
  else tracker.streak = { memberId: matchedId, count: matchedId ? 1 : 0 };

  if (!matchedId || tracker.streak.count < rules.stableFrames) return null;
  // 本人確認の最中は、別の人に替わったときだけ切り替える
  if (rules.confirmingId && (matchedId === rules.confirmingId || !rules.switchToNewFace)) {
    return null;
  }
  resetStreak(tracker);
  return matchedId;
}
