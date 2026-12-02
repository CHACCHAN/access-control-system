import { useState } from "react";
import { api } from "../../api";
import { AgentRow, ConfirmButton, formatDateTime, Note, Row } from "./parts";
import { readHostResponse, useHostStatus } from "./useHostStatus";

/**
 * 設定の「キオスク本体」の上に出す欄。acs-host とのつながり・今の音量・次の定時再起動と、
 * 再起動・電源オフのボタン
 */
export function PowerPanel() {
  const { status, setStatus } = useHostStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const power = async (action: "reboot" | "poweroff") => {
    setBusy(true);
    setError(null);
    try {
      const res =
        action === "reboot" ? await api.host.reboot.$post() : await api.host.poweroff.$post();
      setStatus(await readHostResponse(res));
    } catch (cause) {
      console.warn("[host] サーバーに頼めませんでした", cause);
      setError(cause instanceof Error ? cause.message : "サーバーに頼めませんでした");
    } finally {
      setBusy(false);
    }
  };

  if (!status) {
    return <p className="mt-10 text-lg text-field/70">読み込み中…</p>;
  }
  const ready = status.agent.state === "ready";
  const updating = status.update?.state === "running";
  const disabled = !ready || updating || status.power !== null || busy;

  return (
    <section className="mt-16" aria-labelledby="power-heading">
      <h3 id="power-heading" className="display text-4xl font-light">
        本体の操作
      </h3>
      <dl className="mt-6">
        <Row label="本体(acs-host)">
          <AgentRow agent={status.agent} />
        </Row>
        <Row label="今の音量">
          {status.volume.percent === null ? "—" : `${status.volume.percent}%`}
          {status.volume.error && <Note warn>{status.volume.error}</Note>}
        </Row>
        <Row label="次の定時再起動">
          {status.nextRebootAt ? formatDateTime(status.nextRebootAt) : "しない"}
        </Row>
      </dl>

      <div className="mt-6 flex flex-wrap items-center gap-4">
        <ConfirmButton
          label="再起動する"
          question="キオスク本体を再起動します。立ち上がるまでの数分の間、キオスクは使えません"
          confirmLabel="再起動する"
          disabled={disabled}
          onConfirm={() => void power("reboot")}
        />
        <ConfirmButton
          label="電源を切る"
          question="キオスク本体の電源を切ります。本体の電源ボタンを押すまで、キオスクは使えません"
          confirmLabel="電源を切る"
          disabled={disabled}
          onConfirm={() => void power("poweroff")}
        />
        {error && <p className="font-medium text-warn-ink">{error}</p>}
      </div>
      {status.power && (
        <p className="mt-4 text-lg font-medium" role="status">
          {status.power === "reboot" ? "まもなく再起動します" : "まもなく電源が切れます"}
        </p>
      )}
      {updating && <p className="mt-3 text-base text-field/70">更新している間は操作できません</p>}
    </section>
  );
}
