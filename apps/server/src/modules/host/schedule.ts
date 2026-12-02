/**
 * 次に毎日の時刻 time(HH:MM、この端末の時刻帯)になる時刻。now がその時刻ちょうどか過ぎていれば翌日。
 * 夏時間のない時刻帯を前提にする(本番機は Asia/Tokyo)。
 */
export function nextDailyAt(time: string, now: Date): Date {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  const next = new Date(now);
  next.setHours(hours, minutes, 0, 0);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
  return next;
}
