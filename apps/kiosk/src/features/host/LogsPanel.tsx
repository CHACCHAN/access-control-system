import { HOST_LOG_SOURCES, type HostLogSource, type HostLogsResponse } from "@acs/contracts";
import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { formatDateTime } from "./parts";

const LABELS: Record<HostLogSource, string> = {
  app: "サーバー",
  postgres: "データベース",
  voicevox: "読み上げ",
  redis: "Redis",
  llm: "LLM",
  kiosk: "画面の起動",
  chromium: "ブラウザ",
  sway: "Sway",
  system: "OS",
  update: "更新",
};

/**
 * 設定の「キオスク本体」の下に出すログの欄。出どころを選ぶと、acs-host が本体から集めた新しいほうの行を出す
 * (コンテナのログ・キオスクの画面のログ・OS の journal・更新の記録)
 */
export function LogsPanel({ lines }: { lines: number }) {
  const [source, setSource] = useState<HostLogSource>("app");
  const [log, setLog] = useState<HostLogsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const view = useRef<HTMLPreElement>(null);
  /** 選び直したときに、前の読み込みの結果で上書きしないための番号 */
  const seq = useRef(0);

  const load = async (target: HostLogSource) => {
    const current = ++seq.current;
    setSource(target);
    setLoading(true);
    setError(null);
    try {
      const res = await api.host.logs[":source"].$get({ param: { source: target } });
      const body = (await res.json()) as HostLogsResponse | { error: string };
      if (current !== seq.current) return;
      if ("error" in body) {
        setLog(null);
        setError(body.error);
      } else {
        setLog(body);
      }
    } catch (cause) {
      if (current !== seq.current) return;
      console.warn("[host] ログを読めませんでした", cause);
      setLog(null);
      setError("サーバーに頼めませんでした");
    } finally {
      if (current === seq.current) setLoading(false);
    }
  };

  // 新しい行が下にあるので、読んだら下の端を見せる
  useEffect(() => {
    if (log && view.current) view.current.scrollTop = view.current.scrollHeight;
  }, [log]);

  return (
    <section className="mt-16" aria-labelledby="logs-heading">
      <h3 id="logs-heading" className="display text-4xl font-light">
        ログ
      </h3>
      <p className="mt-3 text-lg text-field/70">
        本体から、新しいほうの {lines} 行を読みます。更新は、最後の更新の記録をすべて出します
      </p>

      <div className="mt-6 flex flex-wrap gap-2">
        {HOST_LOG_SOURCES.map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={item === source && log !== null}
            onClick={() => void load(item)}
            disabled={loading}
            className={`btn px-5 py-2 ${item === source && (log || loading) ? "btn-solid" : ""}`}
          >
            {LABELS[item]}
          </button>
        ))}
      </div>

      <p className="mt-4 min-h-7 text-base text-field/70" role="status">
        {loading
          ? `${LABELS[source]}のログを読んでいます`
          : error
            ? null
            : log
              ? `${LABELS[log.source]}のログ。${formatDateTime(log.collectedAt)} に集めました`
              : "出どころを選ぶと読み込みます"}
      </p>
      {error && <p className="font-medium text-warn-ink">{error}</p>}
      <pre
        ref={view}
        className="mt-2 h-[32rem] overflow-auto border border-dotted border-field/30 bg-field/5 p-4 font-mono text-sm leading-relaxed break-all whitespace-pre-wrap"
      >
        {log ? log.text || "(空です)" : ""}
      </pre>
    </section>
  );
}
