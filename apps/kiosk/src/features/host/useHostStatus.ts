import type { HostStatus } from "@acs/contracts";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { useServerEvent } from "../../shared/serverEvents";

/**
 * キオスク本体の操作の状態。最初に API で取り、その後は WebSocket の host.status で受け取る。
 * GET のたびに、サーバーは acs-host がいるかを確かめ直す(結果は host.status で届く)
 */
export function useHostStatus() {
  const [status, setStatus] = useState<HostStatus | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.host.$get();
      if (!res.ok) throw new Error(String(res.status));
      setStatus(await res.json());
      setFailed(false);
    } catch {
      // サーバーにつながっていないときは、WebSocket の再接続を待つ
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useServerEvent({
    onOpen: load,
    onEvent: (event) => {
      if (event.type === "host.status") setStatus(event.status);
    },
  });

  return { status, setStatus, failed };
}

/** POST の応答を読む。うまくいかなければ、サーバーが返した理由を例外にする */
export async function readHostResponse(res: {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}): Promise<HostStatus> {
  const body = (await res.json().catch(() => null)) as HostStatus | { error?: string } | null;
  if (!res.ok) {
    const message = body && "error" in body ? body.error : undefined;
    throw new Error(message ?? `サーバーに断られました(HTTP ${res.status})`);
  }
  return body as HostStatus;
}
