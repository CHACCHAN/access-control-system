import type { MonitorSample, Settings } from "@acs/contracts";
import { type ReactNode, useState } from "react";
import type { ConnectionState } from "../../shared/useServerEvents";
import { useUpstreamStatus } from "../upstream/useUpstreamStatus";
import { formatBitRate, formatGigabytes, formatPercent } from "./format";
import { useMonitor } from "./useMonitor";

/** 小さな見出しと値の組 */
function Readout({
  label,
  children,
  warn,
}: {
  label: string;
  children: ReactNode;
  warn?: boolean;
}) {
  return (
    <span className="flex items-baseline gap-2 whitespace-nowrap">
      <span className="text-sm text-haze">{label}</span>
      <span className={`font-figure text-lg tabular-nums ${warn ? "text-warn" : ""}`}>
        {children}
      </span>
    </span>
  );
}

/** CPU 使用率の推移。右端が最新 */
function Sparkline({ values }: { values: number[] }) {
  const width = 72;
  const height = 16;
  if (values.length < 2) return <span className="inline-block w-[72px]" />;
  const step = width / (values.length - 1);
  const points = values
    .map((v, i) => `${(i * step).toFixed(1)},${(height - v * height).toFixed(1)}`)
    .join(" ");
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      className="self-center overflow-visible"
    >
      <line x1="0" y1={height} x2={width} y2={height} className="stroke-rule" strokeWidth="1" />
      <polyline points={points} fill="none" className="stroke-paper" strokeWidth="1.25" />
    </svg>
  );
}

function upstreamText(upstream: MonitorSample["network"]["upstream"]) {
  switch (upstream.status) {
    case "unconfigured":
      return { text: "未設定", warn: false };
    case "checking":
      return { text: "確認中", warn: false };
    case "reachable":
      return { text: `${upstream.latencyMs} ms`, warn: false };
    case "unreachable":
      return { text: "届きません", warn: true };
  }
}

interface Props {
  settings: Settings;
  connection: ConnectionState;
  /** 右端に出す補足(サンプル表示中の注意など) */
  aside?: ReactNode;
}

/** キオスク本体の CPU・メモリ・ネットワークと、サーバー・上流 API への接続を 1 行で示す */
export function StatusStrip({ settings, connection, aside }: Props) {
  const { sample, cpuHistory } = useMonitor();
  const queue = useUpstreamStatus().status?.queue;
  const [expanded, setExpanded] = useState(false);
  const show = settings.monitor.showOnKiosk;
  const online = connection === "open";

  const interfaces = sample?.network.interfaces.filter((i) => i.ipv4.length > 0) ?? [];
  const upstream = sample ? upstreamText(sample.network.upstream) : null;

  return (
    <footer className="status-strip">
      <span className={online ? "connected" : "disconnected"} aria-hidden="true" />
      <Readout label="サーバー" warn={!online}>
        {online ? "接続中" : "再接続しています"}
      </Readout>

      {/* 上流へ送れていない変更は、表示の設定にかかわらず出す(断られて止めているものがあれば強調) */}
      {queue && queue.pending + queue.failed > 0 && (
        <Readout label="上流へ送信待ち" warn={queue.failed > 0}>
          {queue.pending + queue.failed} 件
        </Readout>
      )}

      {show && sample && (
        <>
          <button
            className="monitor-toggle"
            type="button"
            aria-expanded={expanded}
            aria-controls="monitor-info"
            onClick={() => setExpanded(!expanded)}
          >
            端末情報 {expanded ? "−" : "＋"}
          </button>
          <div id="monitor-info" data-expanded={expanded}>
            <span className="flex items-center gap-3">
              <Readout label="CPU">{formatPercent(sample.cpu.usage)}%</Readout>
              <Sparkline values={cpuHistory} />
            </span>
            <Readout label="メモリ">
              {formatPercent(sample.memory.usage)}%
              <span className="ml-2 text-sm text-haze">
                {formatGigabytes(sample.memory.totalBytes - sample.memory.availableBytes)} /{" "}
                {formatGigabytes(sample.memory.totalBytes)} GB
              </span>
            </Readout>
            {sample.cpu.temperatureC !== null && (
              <Readout label="温度">{Math.round(sample.cpu.temperatureC)}℃</Readout>
            )}
            {interfaces.length === 0 ? (
              <Readout label="ネットワーク" warn>
                つながっていません
              </Readout>
            ) : (
              interfaces.map((i) => (
                <span key={i.name} className="flex flex-wrap items-baseline gap-4">
                  <Readout label={i.name} warn={i.state === "down"}>
                    {i.ipv4.join(" ")}
                  </Readout>
                  <span className="font-figure text-base text-haze tabular-nums">
                    ↓ {formatBitRate(i.rxBytesPerSec)} ↑ {formatBitRate(i.txBytesPerSec)}
                  </span>
                </span>
              ))
            )}
            {upstream && (
              <Readout label="上流 API" warn={upstream.warn}>
                {upstream.text}
              </Readout>
            )}
          </div>
        </>
      )}

      {aside && <span className="ml-auto text-sm text-haze">{aside}</span>}
    </footer>
  );
}
