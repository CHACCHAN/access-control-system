import { useCallback, useEffect, useRef } from "react";
import { api } from "../../api";

/** 知らせる間隔の上限。サーバーが「人がいない」とみなす時間の半分より短くする */
const MAX_INTERVAL_MS = 10_000;

/**
 * キオスクに人がいることをサーバーに知らせる(POST /api/lines/activity)。
 * サーバーは、人がいない間だけ LLM でセリフを作り、知らせが来たら作りかけを止める(docs/audio/lines.md)。
 *
 * - 返す関数は、顔が映った・画面に触れたときに呼ぶ。何度呼んでも、知らせるのは決まった間隔に 1 回
 * - busy の間(本人確認や登録の画面を出している間)は、その間隔でずっと知らせる
 * - enabled がオフ(セリフを作らない)なら何もしない
 */
export function usePresenceReport(options: {
  enabled: boolean;
  /** 設定 lines.idleAfterSeconds */
  idleAfterSeconds: number;
  busy?: boolean;
}) {
  const { enabled, idleAfterSeconds, busy = false } = options;
  const interval = Math.min(MAX_INTERVAL_MS, (idleAfterSeconds * 1000) / 2);
  const last = useRef(0);
  const live = useRef({ enabled, interval });
  live.current = { enabled, interval };

  const report = useCallback(() => {
    const { enabled, interval } = live.current;
    if (!enabled) return;
    const now = Date.now();
    if (now - last.current < interval) return;
    last.current = now;
    api.lines.activity.$post().catch(() => {
      // 届かなくてもかまわない(サーバーは人がいないとみなすだけ)
      last.current = 0;
    });
  }, []);

  useEffect(() => {
    if (!enabled || !busy) return;
    report();
    const timer = setInterval(report, interval);
    return () => clearInterval(timer);
  }, [enabled, busy, interval, report]);

  return report;
}
