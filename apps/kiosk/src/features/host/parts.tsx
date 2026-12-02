import type { HostAgentState } from "@acs/contracts";
import { type ReactNode, useState } from "react";

export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString("ja-JP", {
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/** 設定の項目と同じ並び(左に名前、右に値)で 1 行出す */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-2 border-t border-dotted border-field/30 py-5 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-10">
      <dt className="text-lg font-medium">{label}</dt>
      <dd className="min-w-0 text-lg">{children}</dd>
    </div>
  );
}

export const Note = ({ children, warn }: { children: ReactNode; warn?: boolean }) => (
  <p className={`mt-1 text-base break-words ${warn ? "text-warn-ink" : "text-field/70"}`}>
    {children}
  </p>
);

/** acs-host とのつながり */
export function AgentRow({ agent }: { agent: HostAgentState }) {
  switch (agent.state) {
    case "unconfigured":
      return (
        <>
          この環境では本体を操作できません
          <Note>
            本番機では acs-host を入れ、app に HOST_AGENT_DIR を渡す(docs/system/host-agent.md)
          </Note>
        </>
      );
    case "checking":
      return <>確かめています</>;
    case "ready":
      return <>つながっています</>;
    case "unreachable":
      return (
        <>
          <span className="text-warn-ink">応答しません</span>
          <Note warn>{agent.error}</Note>
          <Note>{formatDateTime(agent.checkedAt)} に確かめました</Note>
        </>
      );
  }
}

/**
 * 押すと、確かめる文と「はい」「やめる」に替わるボタン。取り消せない操作(更新・再起動・電源オフ)に使う
 */
export function ConfirmButton(props: {
  label: string;
  question: string;
  confirmLabel: string;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button
        type="button"
        disabled={props.disabled}
        onClick={() => setAsking(true)}
        className="btn px-8 py-3"
      >
        {props.label}
      </button>
    );
  }
  return (
    <div className="flex w-full flex-wrap items-center gap-4 border border-dotted border-field/40 p-5">
      <p className="w-full text-lg">{props.question}</p>
      <button
        type="button"
        disabled={props.disabled}
        onClick={() => {
          setAsking(false);
          props.onConfirm();
        }}
        className="btn btn-solid px-8 py-3"
      >
        {props.confirmLabel}
      </button>
      <button type="button" onClick={() => setAsking(false)} className="btn px-8 py-3">
        やめる
      </button>
    </div>
  );
}
