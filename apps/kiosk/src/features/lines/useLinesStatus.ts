import type { LinesStatus } from "@acs/contracts";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { useServerEvent } from "../../shared/serverEvents";

/** セリフの作り置きの状態。最初に API で取り、その後は WebSocket の lines.status で受け取る */
export function useLinesStatus() {
  const [status, setStatus] = useState<LinesStatus | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.lines.$get();
      if (res.ok) setStatus(await res.json());
    } catch {
      // サーバーにつながっていないときは、WebSocket の再接続を待つ
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useServerEvent({
    onOpen: load,
    onEvent: (event) => {
      if (event.type === "lines.status") setStatus(event.status);
    },
  });

  return status;
}

/** 失敗の応答({ error })から理由を取り出す */
export async function errorOf(res: { status: number; json(): Promise<unknown> }) {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string"
    ? body.error
    : `サーバーに断られました(HTTP ${res.status})`;
}
