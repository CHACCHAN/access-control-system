import type { UpstreamStatus } from "@acs/contracts";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { useServerEvent } from "../../shared/serverEvents";

/** 上流 API とのつながり。最初に API で取り、その後は WebSocket で変わるたびに受け取る */
export function useUpstreamStatus() {
  const [status, setStatus] = useState<UpstreamStatus | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.upstream.$get();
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
      if (event.type === "upstream.status") setStatus(event.status);
    },
  });

  return { status, setStatus };
}
