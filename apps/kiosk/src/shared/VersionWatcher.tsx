import { useCallback, useEffect, useRef } from "react";
import { api } from "../api";
import { useServerEvent } from "./serverEvents";

/**
 * サーバーのバージョンが変わったら(設定 › 更新 で更新したあと)、画面を読み込み直して新しい画面にする。
 * 開いたときのバージョンを覚えておき、WebSocket がつながり直すたびに /api/health と比べる
 */
export function VersionWatcher() {
  const first = useRef<string | null>(null);

  const check = useCallback(async () => {
    try {
      const res = await api.health.$get();
      if (!res.ok) return;
      const { version } = await res.json();
      if (first.current === null) {
        first.current = version;
      } else if (first.current !== version) {
        console.info(`[version] ${first.current} から ${version} に変わったので読み込み直します`);
        location.reload();
      }
    } catch {
      // つながっていなければ、次につながったときに比べる
    }
  }, []);

  useEffect(() => {
    void check();
  }, [check]);

  useServerEvent({ onOpen: check });
  return null;
}
