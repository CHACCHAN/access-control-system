import type { HostReleaseCheck, HostStatus, HostUpdateReason, HostUpdateRun } from "@acs/contracts";
import { useState } from "react";
import { api } from "../../api";
import { AgentRow, ConfirmButton, formatDateTime, Note, Row } from "./parts";
import { readHostResponse, useHostStatus } from "./useHostStatus";

const STEPS: Record<HostUpdateRun["step"], string> = {
  fetch: "リリースのファイルを取り出しています",
  prepare: "新しいイメージを取っています(今のバージョンは動いたまま)",
  backup: "DB を退避しています",
  host: "本体のファイルを入れています",
  up: "入れ替えています",
  verify: "新しいバージョンが動き出すのを確かめています",
  rollback: "うまくいかなかったので、前のバージョンに戻しています",
  done: "終わりました",
  // 2.0 の acs-host が書いていた段階
  pull: "新しいイメージを取っています",
  restart: "入れ替えています",
  health: "新しいバージョンが起動するのを待っています",
};

const REASONS: Record<HostUpdateReason, string> = {
  "fetch-failed":
    "リリースのファイルを取り出せませんでした。本番機から GitHub に届くか、リポジトリにそのバージョンのタグがあるかを確かめてください。何も変えていません",
  "prepare-failed":
    "新しいイメージを取れませんでした。リリースのイメージができあがっているか、本番機から GitHub に届くかを確かめてください。何も変えていません",
  "backup-failed": "DB を退避できませんでした。何も変えていません",
  "host-failed": "本体のファイルかパッケージを入れられませんでした",
  "up-failed": "新しいバージョンに入れ替えられませんでした",
  "verify-failed":
    "新しいバージョンが決まった時間のうちに動き出しませんでした(応答しない、止まったサービスがある、acs-host が答えない)",
  "rollback-failed":
    "前のバージョンにも戻せませんでした。本番機で acs-compose ps と、ログ(更新)を確かめてください",
  "pull-failed": "新しいイメージを取れませんでした。何も変えていません",
  "restart-failed": "新しいバージョンに入れ替えられませんでした",
  "health-timeout": "新しいバージョンが決まった時間のうちに応答しませんでした",
};

const reasonText = (reason: string) =>
  (REASONS as Record<string, string | undefined>)[reason] ?? reason;

function UpdateRunView({ run }: { run: HostUpdateRun }) {
  const reason = run.reason ? reasonText(run.reason) : null;
  const backup = run.backup && (
    <Note>
      更新の前の DB は本番機の /srv/acs/shared/{run.backup} に退避しています。DB を戻すときは
      docs/system/production.md の「DB の退避と戻し方」
    </Note>
  );
  switch (run.state) {
    case "running":
      return (
        <>
          {run.from} から {run.to} へ: {STEPS[run.step] ?? run.step}
          <Note>
            {formatDateTime(run.startedAt)}{" "}
            に始めました。入れ替えの間は画面がサーバーとつながらなくなり、終わると自動で読み込み直します
          </Note>
        </>
      );
    case "succeeded":
      return (
        <>
          {run.to} に更新しました
          {run.finishedAt && <Note>{formatDateTime(run.finishedAt)}</Note>}
          {run.rebootRequired && (
            <Note warn>
              画面まわり(Sway・Chromium・自動ログイン)のファイルかパッケージが変わりました。下の「再起動する」で反映します
            </Note>
          )}
          {backup}
        </>
      );
    case "rolledBack":
      return (
        <>
          <span className="text-warn-ink">
            {run.to} に更新できなかったので、{run.from} に戻しました
          </span>
          {reason && <Note warn>{reason}</Note>}
          <Note>くわしくは「キオスク本体」のログ(更新)を見てください</Note>
          {backup}
        </>
      );
    case "failed":
      return (
        <>
          <span className="text-warn-ink">{run.to} に更新できませんでした</span>
          {reason && <Note warn>{reason}</Note>}
          <Note>くわしくは「キオスク本体」のログ(更新)を見てください</Note>
          {backup}
        </>
      );
  }
}

function ReleaseRow({ release }: { release: HostReleaseCheck }) {
  switch (release.state) {
    case "never":
      return <>まだ確かめていません</>;
    case "checking":
      return <>確かめています</>;
    case "error":
      return (
        <>
          <span className="text-warn-ink">確かめられません</span>
          <Note warn>{release.error}</Note>
          <Note>{formatDateTime(release.checkedAt)} に確かめました</Note>
        </>
      );
    case "ok": {
      const { latest } = release;
      if (!latest) {
        return (
          <>
            リリースがありません
            <Note>{formatDateTime(release.checkedAt)} に確かめました</Note>
          </>
        );
      }
      return (
        <>
          {latest.version}
          {latest.prerelease && "(プレリリース)"}
          {release.newer ? (
            <span className="ml-3 font-medium">新しいバージョンがあります</span>
          ) : (
            <span className="ml-3 text-field/70">今のバージョンが最新です</span>
          )}
          <Note>
            {latest.publishedAt && `${formatDateTime(latest.publishedAt)} に公開。`}
            {formatDateTime(release.checkedAt)} に確かめました
          </Note>
          <details className="mt-3">
            <summary className="cursor-pointer text-base font-medium">
              リリースノート({latest.name})
            </summary>
            <pre className="mt-3 max-h-80 overflow-auto bg-field/5 p-4 font-sans text-base whitespace-pre-wrap">
              {latest.notes.trim() || "(書かれていません)"}
            </pre>
            <Note>
              <span className="break-all">{latest.url}</span>
            </Note>
          </details>
        </>
      );
    }
  }
}

/** 押せないときに、その理由を 1 文で出す */
function blockedReason(status: HostStatus): string | null {
  if (status.canUpdate) return null;
  if (status.update?.state === "running") return "更新しています";
  if (status.power) return "再起動・電源オフを頼んだあとです";
  if (status.agent.state !== "ready") return "本体(acs-host)とつながると更新できます";
  if (status.release.state === "ok" && !status.release.newer) {
    return "リポジトリに今より新しいバージョンが出たら、押せるようになります";
  }
  return "新しいバージョンがあるかを確かめると、押せるようになります";
}

/**
 * 設定の「更新」の上に出す欄。今のバージョンとリポジトリの最新を比べ、新しければ更新できる。
 * 更新は本番機の acs-host が行う(DB の退避 → イメージの取得 → 入れ替え → 応答の確認。だめなら戻す)
 */
export function UpdatePanel() {
  const { status, setStatus } = useHostStatus();
  const [busy, setBusy] = useState<"check" | "update" | "reboot" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (kind: "check" | "update" | "reboot") => {
    setBusy(kind);
    setError(null);
    try {
      const res =
        kind === "check"
          ? await api.host.check.$post()
          : kind === "update"
            ? await api.host.update.$post()
            : await api.host.reboot.$post();
      setStatus(await readHostResponse(res));
    } catch (cause) {
      console.warn("[host] サーバーに頼めませんでした", cause);
      setError(cause instanceof Error ? cause.message : "サーバーに頼めませんでした");
    } finally {
      setBusy(null);
    }
  };

  if (!status) {
    return <p className="mt-10 text-lg text-field/70">読み込み中…</p>;
  }
  const latest = status.release.state === "ok" ? status.release.latest : null;
  const blocked = blockedReason(status);
  // 更新で画面まわりが変わったら、再起動で反映する(再起動を頼んだあとは出さない)
  const rebootSuggested =
    status.update?.state === "succeeded" &&
    status.update.rebootRequired &&
    status.agent.state === "ready" &&
    status.power === null;

  return (
    <section className="mt-16" aria-labelledby="update-heading">
      <h3 id="update-heading" className="display text-4xl font-light">
        バージョン
      </h3>
      <dl className="mt-6">
        <Row label="今のバージョン">
          <span className="font-figure text-3xl font-light tabular-nums">{status.version}</span>
        </Row>
        <Row label="リポジトリの最新">
          <ReleaseRow release={status.release} />
        </Row>
        {status.update && (
          <Row label="最後の更新">
            <UpdateRunView run={status.update} />
          </Row>
        )}
        {status.agent.state !== "ready" && (
          <Row label="本体(acs-host)">
            <AgentRow agent={status.agent} />
          </Row>
        )}
      </dl>

      <div className="mt-6 flex flex-wrap items-center gap-4">
        <button
          type="button"
          disabled={busy !== null || status.release.state === "checking"}
          onClick={() => void run("check")}
          className="btn px-8 py-3"
        >
          {busy === "check" ? "確かめています" : "今すぐ確かめる"}
        </button>
        <ConfirmButton
          label={
            latest && status.release.state === "ok" && status.release.newer
              ? `${latest.version} に更新する`
              : "更新する"
          }
          question={`${status.version} から ${latest?.version ?? ""} に更新します。新しいバージョンのファイルとイメージを取り、DB を退避してから入れ替えます。入れ替えの数分の間はキオスクを使えません。新しいバージョンが動き出さなければ、前のバージョンに戻します`}
          confirmLabel="更新を始める"
          disabled={!status.canUpdate || busy !== null}
          onConfirm={() => void run("update")}
        />
        {rebootSuggested && (
          <ConfirmButton
            label="再起動する"
            question="キオスク本体を再起動します。立ち上がるまでの数分の間、キオスクは使えません"
            confirmLabel="再起動する"
            disabled={busy !== null}
            onConfirm={() => void run("reboot")}
          />
        )}
        {error && <p className="font-medium text-warn-ink">{error}</p>}
      </div>
      {blocked && !error && <p className="mt-3 text-base text-field/70">{blocked}</p>}
    </section>
  );
}
