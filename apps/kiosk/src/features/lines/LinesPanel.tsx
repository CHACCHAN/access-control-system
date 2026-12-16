import {
  ATTENDANCE_STATUSES,
  type AttendanceStatus,
  type LinesStatus,
  type LineTryResponse,
  type LlmState,
  type Settings,
} from "@acs/contracts";
import { useState } from "react";
import { api } from "../../api";
import { formatDateTime, Note, Row } from "../host/parts";
import { useMembers } from "../members/MembersProvider";
import { speak } from "../sound/speech";
import { errorOf, useLinesStatus } from "./useLinesStatus";

const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000).toLocaleString()} MB`;

/** LLM のサーバーとモデル */
function LlmRow({ llm }: { llm: LlmState }) {
  switch (llm.state) {
    case "off":
      return <>使っていません</>;
    case "checking":
      return <>確かめています</>;
    case "downloading": {
      const percent = llm.total > 0 ? Math.floor((llm.done / llm.total) * 100) : 0;
      return (
        <>
          モデルを取得しています{llm.total > 0 && `(${percent}%)`}
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="mt-2 h-2 max-w-md border border-field/40"
          >
            <div className="h-full bg-field" style={{ width: `${percent}%` }} />
          </div>
          {llm.total > 0 && (
            <Note>
              {megabytes(llm.done)} / {megabytes(llm.total)}
            </Note>
          )}
        </>
      );
    }
    case "ready":
      return <>使えます</>;
    case "unreachable":
      return (
        <>
          <span className="text-warn-ink">応答しません</span>
          <Note warn>{llm.error}</Note>
          <Note>
            {formatDateTime(llm.checkedAt)} に確かめました。本番機では llm
            のコンテナが動いているかを確かめる
          </Note>
        </>
      );
    case "failed":
      return (
        <>
          <span className="text-warn-ink">モデルを使えません</span>
          <Note warn>{llm.error}</Note>
          <Note>{formatDateTime(llm.checkedAt)} に確かめました</Note>
        </>
      );
  }
}

const ACTIVITY_TEXT: Record<LinesStatus["activity"], string> = {
  off: "作っていません",
  preparing: "LLM の用意を待っています",
  waiting: "人がいるので待っています",
  generating: "作っています",
  done: "全員分そろっています",
};

/** 試すセリフ: 状態ごとのセリフか、キャラクタを押したときのひとこと */
type TryKind = AttendanceStatus | "click";

/** 今の設定で 1 つ作って読み上げる */
function TryLine({ settings, status }: { settings: Settings; status: LinesStatus }) {
  const { members } = useMembers();
  const [kind, setKind] = useState<TryKind>("present");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LineTryResponse | null>(null);
  const fallbackName = members?.[0]?.name ?? "";
  const usedName = name.trim() || fallbackName;
  const click = kind === "click";
  const canTry = status.enabled && status.ttsEnabled && (click || usedName !== "") && !busy;
  const kinds: { value: TryKind; label: string }[] = [
    ...ATTENDANCE_STATUSES.map((s) => ({ value: s, label: settings.status.labels[s] })),
    { value: "click", label: "押したとき" },
  ];

  const run = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const json = click ? { kind: "click" as const } : { status: kind, name: usedName };
      const res = await api.lines.try.$post({ json });
      if (!res.ok) throw new Error(await errorOf(res));
      const body = await res.json();
      setResult(body);
      if (body.text) await speak(body.text);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "試せませんでした");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-8">
      <h4 className="text-xl font-medium">試しに作る</h4>
      <p className="mt-1 text-base text-field/70">
        保存してある設定で 1 つ作り、読み上げます。作ったものは置いておきません。CPU
        で作るので、数十秒かかることがあります
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <fieldset className="flex gap-2">
          <legend className="sr-only">どのセリフ</legend>
          {kinds.map((k) => (
            <button
              key={k.value}
              type="button"
              aria-pressed={kind === k.value}
              onClick={() => setKind(k.value)}
              className={`btn px-5 py-2 ${kind === k.value ? "btn-solid" : ""}`}
            >
              {k.label}
            </button>
          ))}
        </fieldset>
        <label className={`flex items-center gap-3 ${click ? "invisible" : ""}`}>
          <span className="text-field/70">名前</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={fallbackName}
            maxLength={40}
            className="field w-48"
          />
        </label>
        <button
          type="button"
          disabled={!canTry}
          onClick={() => void run()}
          className="btn btn-solid px-8 py-3"
        >
          {busy ? "作っています…" : "作って聞く"}
        </button>
      </div>
      {!status.enabled && <Note>「セリフを作る」をオンにして保存すると試せます</Note>}
      {click && <Note>押したときのひとことには名前を入れません</Note>}
      {error && <p className="mt-3 font-medium text-warn-ink">{error}</p>}
      {result && (
        <dl className="mt-4">
          <Row label="できたセリフ">
            {result.text ?? <span className="text-warn-ink">使えないセリフでした</span>}
            {result.problem && <Note warn>{result.problem}</Note>}
            {result.problem && <Note>LLM が返したもの: {result.raw}</Note>}
            <Note>{(result.elapsedMs / 1000).toFixed(1)} 秒かかりました</Note>
          </Row>
          <Row label="渡した話題">
            {result.weather || result.news ? (
              <>
                {result.weather && <p>天気: {result.weather}</p>}
                {result.news && <p>ニュース: {result.news}</p>}
              </>
            ) : (
              "なし"
            )}
          </Row>
        </dl>
      )}
    </div>
  );
}

/** 設定の「セリフの生成」の上に出す欄。LLM とモデルの様子、作り置きの数、試しに作るボタン */
export function LinesPanel({ settings }: { settings: Settings }) {
  const status = useLinesStatus();
  if (!status) return <p className="mt-10 text-lg text-field/70">読み込み中…</p>;
  return (
    <section className="mt-16" aria-labelledby="lines-heading">
      <h3 id="lines-heading" className="display text-4xl font-light">
        いまの様子
      </h3>
      <dl className="mt-6">
        <Row label="作り置き">
          {ACTIVITY_TEXT[status.activity]}
          {!status.ttsEnabled && <Note warn>「読み上げ」がオフなので、セリフも作りません</Note>}
          {status.total > 0 && (
            <Note>
              {status.total} 件のうち、まだ使っていないもの {status.fresh} 件、使えるもの{" "}
              {status.ready} 件
            </Note>
          )}
          {status.click.total > 0 && (
            <Note>
              押したときのひとこと: {status.click.total} 件のうち、まだ使っていないもの{" "}
              {status.click.fresh} 件、使えるもの {status.click.ready} 件
            </Note>
          )}
          {status.lastGeneratedAt && (
            <Note>最後に作った時刻: {formatDateTime(status.lastGeneratedAt)}</Note>
          )}
          {status.lastError && (
            <Note warn>
              {formatDateTime(status.lastError.at)}: {status.lastError.message}
            </Note>
          )}
        </Row>
        <Row label="LLM">
          <LlmRow llm={status.llm} />
          <Note>{status.model}</Note>
        </Row>
        <Row label="置き場所">
          {status.store === "redis" ? "Redis" : "app のメモリ"}
          {status.store === "memory" && (
            <Note>REDIS_URL を渡していないので、app を再起動すると作り直します</Note>
          )}
        </Row>
      </dl>
      <TryLine settings={settings} status={status} />
    </section>
  );
}
