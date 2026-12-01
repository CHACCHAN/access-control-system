import type { UpstreamStatus, UpstreamSyncResult } from "@acs/contracts";
import { type ReactNode, useState } from "react";
import { api } from "../../api";
import { useUpstreamStatus } from "./useUpstreamStatus";

const formatTime = (iso: string) =>
  new Date(iso).toLocaleString("ja-JP", {
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

/** 設定の項目と同じ並び(左に名前、右に値)で 1 行出す */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-2 border-t border-dotted border-field/30 py-5 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-10">
      <dt className="text-lg font-medium">{label}</dt>
      <dd className="min-w-0 text-lg">{children}</dd>
    </div>
  );
}

const Note = ({ children, warn }: { children: ReactNode; warn?: boolean }) => (
  <p className={`mt-1 text-base break-words ${warn ? "text-warn-ink" : "text-field/70"}`}>
    {children}
  </p>
);

/** 取り込みで変えたことを 1 文にする */
function summary(result: UpstreamSyncResult) {
  const parts = (
    [
      [result.created, "足し"],
      [result.linked, "この端末の人とひも付け"],
      [result.merged, "この端末の人をまとめ"],
      [result.updated, "直し"],
      [result.removed, "上流にいないので消し"],
    ] as const
  )
    .filter(([count]) => count > 0)
    .map(([count, verb]) => `${count} 人を${verb}`);
  const head = `上流の ${result.received} 件を読みました。`;
  return parts.length === 0
    ? `${head}変わったところはありません`
    : `${head}${parts.join("、")}ました`;
}

function SyncRow({ sync }: { sync: UpstreamStatus["sync"] }) {
  switch (sync.state) {
    case "off":
      return <>止めています(つなぐ設定がオフか、メンバー一覧の URL が空です)</>;
    case "syncing":
      return <>取り込んでいます</>;
    case "error":
      return (
        <>
          <span className="text-warn-ink">取り込めません</span>
          {sync.error && <Note warn>{sync.error}</Note>}
          {sync.lastSuccessAt && <Note>最後に取り込めたのは {formatTime(sync.lastSuccessAt)}</Note>}
        </>
      );
    case "idle":
      return (
        <>
          {sync.lastSuccessAt
            ? `${formatTime(sync.lastSuccessAt)} に取り込みました`
            : "まだ取り込んでいません"}
          {sync.result && <Note>{summary(sync.result)}</Note>}
          {sync.result?.notes.map((note) => (
            <Note key={note} warn>
              {note}
            </Note>
          ))}
        </>
      );
  }
}

function SocketRow({ socket }: { socket: UpstreamStatus["socket"] }) {
  const last = socket.lastEventAt && <Note>最後の通知は {formatTime(socket.lastEventAt)}</Note>;
  switch (socket.state) {
    case "off":
      return <>使っていません(つなぐ設定がオフか、Socket.IO の URL が空です)</>;
    case "connecting":
      return <>つないでいます</>;
    case "connected":
      return (
        <>
          つながっています。ほかの端末で変えた状態がすぐに届きます
          {last}
        </>
      );
    case "disconnected":
      return (
        <>
          <span className="text-warn-ink">つながっていません</span>
          {socket.error && <Note warn>{socket.error}</Note>}
          <Note>つながるまで、ほかの端末で変えた状態は定期の取り込みで反映します</Note>
          {last}
        </>
      );
  }
}

function QueueRow({ queue }: { queue: UpstreamStatus["queue"] }) {
  return (
    <>
      {queue.pending === 0 && queue.failed === 0 ? "送るものはありません" : null}
      {queue.pending > 0 && <span className="block">{queue.pending} 件が送るのを待っています</span>}
      {queue.failed > 0 && (
        <span className="block text-warn-ink">
          {queue.failed} 件を上流に断られたので止めています
        </span>
      )}
      {queue.lastError && <Note warn>{queue.lastError}</Note>}
      {queue.lastSentAt && <Note>最後に送れたのは {formatTime(queue.lastSentAt)}</Note>}
    </>
  );
}

/**
 * 設定の「上流 API」の下に出す、いまのつながり。取り込み・Socket.IO の通知・送信キューの様子と、
 * 今すぐ取り込むボタン・止めた送信を送り直すボタンを置く
 */
export function UpstreamPanel() {
  const { status, setStatus } = useUpstreamStatus();
  const [busy, setBusy] = useState<"sync" | "retry" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (kind: "sync" | "retry") => {
    setBusy(kind);
    setError(null);
    try {
      const res =
        kind === "sync" ? await api.upstream.sync.$post() : await api.upstream.retry.$post();
      if (!res.ok) throw new Error(String(res.status));
      setStatus(await res.json());
    } catch (cause) {
      console.warn("[upstream] サーバーに頼めませんでした", cause);
      setError("サーバーに頼めませんでした。サーバーとの接続を確かめてください");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="mt-16" aria-labelledby="upstream-heading">
      <h3 id="upstream-heading" className="display text-4xl font-light">
        いまのつながり
      </h3>
      <p className="mt-3 text-lg text-field/70">
        設定を保存すると、すぐにメンバーを取り込み直し、Socket.IO もつなぎ直します
      </p>

      {status ? (
        <>
          <dl className="mt-6">
            <Row label="メンバーの取り込み">
              <SyncRow sync={status.sync} />
            </Row>
            <Row label="状態の通知(Socket.IO)">
              <SocketRow socket={status.socket} />
            </Row>
            <Row label="上流への送信">
              <QueueRow queue={status.queue} />
            </Row>
          </dl>

          <div className="mt-6 flex flex-wrap items-center gap-4">
            <button
              type="button"
              disabled={!status.active || busy !== null || status.sync.state === "syncing"}
              onClick={() => void run("sync")}
              className="btn px-8 py-3"
            >
              {busy === "sync" ? "取り込んでいます" : "今すぐ取り込む"}
            </button>
            {status.queue.failed > 0 && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void run("retry")}
                className="btn px-8 py-3"
              >
                {busy === "retry" ? "送り直しています" : "止めた送信を送り直す"}
              </button>
            )}
            {error && <p className="font-medium text-warn-ink">{error}</p>}
          </div>
        </>
      ) : (
        <p className="mt-6 text-lg text-field/70">読み込み中…</p>
      )}
    </section>
  );
}
