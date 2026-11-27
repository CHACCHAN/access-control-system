import type { MonitorSample } from "@acs/contracts";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { useServerEvent } from "../../shared/serverEvents";

/** グラフに残す CPU 使用率の数 */
const HISTORY = 48;

/** キオスク本体の状態。最初に API で取り、その後は WebSocket で届くたびに更新する */
export function useMonitor() {
  const [sample, setSample] = useState<MonitorSample | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);

  const accept = useCallback((next: MonitorSample) => {
    setSample(next);
    const usage = next.cpu.usage;
    if (usage !== null) setCpuHistory((history) => [...history.slice(1 - HISTORY), usage]);
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await api.monitor.$get();
      if (res.status === 200) accept(await res.json());
    } catch {
      // サーバーにつながっていないときは、WebSocket の再接続を待つ
    }
  }, [accept]);

  useEffect(() => {
    void load();
  }, [load]);

  useServerEvent({
    onOpen: load,
    onEvent: (event) => {
      if (event.type === "monitor.sample") accept(event.sample);
    },
  });

  return { sample, cpuHistory };
}
