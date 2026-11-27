import type { ServerEvent } from "@acs/contracts";
import { createContext, type ReactNode, use, useCallback, useEffect, useRef } from "react";
import { type ConnectionState, useServerEvents } from "./useServerEvents";

interface Listener {
  onEvent?: (event: ServerEvent) => void;
  /** 接続(再接続を含む)のたびに呼ばれる */
  onOpen?: () => void;
}

interface ServerEventsContextValue {
  connection: ConnectionState;
  subscribe: (listener: Listener) => () => void;
}

const ServerEventsContext = createContext<ServerEventsContextValue | null>(null);

/** サーバーとの WebSocket を 1 本だけ張り、受け取ったイベントを購読者に配る */
export function ServerEventsProvider({ children }: { children: ReactNode }) {
  const listeners = useRef(new Set<Listener>());
  const connection = useServerEvents({
    onEvent: (event) => {
      for (const listener of listeners.current) listener.onEvent?.(event);
    },
    onOpen: () => {
      for (const listener of listeners.current) listener.onOpen?.();
    },
  });
  const subscribe = useCallback((listener: Listener) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  return <ServerEventsContext value={{ connection, subscribe }}>{children}</ServerEventsContext>;
}

function useServerEventsContext() {
  const value = use(ServerEventsContext);
  if (!value) throw new Error("ServerEventsProvider の外で使われています");
  return value;
}

/** サーバーとの接続状態 */
export const useConnection = () => useServerEventsContext().connection;

/** イベントを受け取る。handlers は毎回新しくてよい(常に最新のものが呼ばれる) */
export function useServerEvent(handlers: Listener) {
  const { subscribe } = useServerEventsContext();
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(
    () =>
      subscribe({
        onEvent: (event) => ref.current.onEvent?.(event),
        onOpen: () => ref.current.onOpen?.(),
      }),
    [subscribe],
  );
}
