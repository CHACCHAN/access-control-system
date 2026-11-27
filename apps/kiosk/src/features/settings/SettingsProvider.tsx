import type { Settings, SettingsErrors, SettingsPatch, SettingsSnapshot } from "@acs/contracts";
import { createContext, type ReactNode, use, useCallback, useState } from "react";
import { api } from "../../api";
import { useConnection, useServerEvent } from "../../shared/serverEvents";
import type { ConnectionState } from "../../shared/useServerEvents";

export type SaveResult = { ok: true } | { ok: false; errors: SettingsErrors };

interface SettingsContextValue {
  /** 読み込み前は null */
  snapshot: SettingsSnapshot | null;
  loadError: string | null;
  connection: ConnectionState;
  save: (patch: SettingsPatch) => Promise<SaveResult>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

/**
 * 設定を読み込み、サーバーで変更されたら即座に反映する。
 * 画面のどこからでも useSettings() で今の設定を参照できる。
 */
export function SettingsProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<SettingsSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const res = await api.settings.$get();
      setSnapshot(await res.json());
      setLoadError(null);
    } catch (error) {
      setLoadError(String(error));
    }
  }, []);

  const connection = useConnection();
  useServerEvent({
    // 接続のたびに取り直す(切れている間の変更を取りこぼさないため)
    onOpen: reload,
    onEvent: (event) => {
      if (event.type === "settings.changed") setSnapshot(event.snapshot);
    },
  });

  const save = useCallback(async (patch: SettingsPatch): Promise<SaveResult> => {
    const res = await api.settings.$patch({ json: patch });
    if (res.status === 422) {
      const body = (await res.json()) as { errors: SettingsErrors };
      return { ok: false, errors: body.errors };
    }
    if (!res.ok) return { ok: false, errors: { _: `保存に失敗しました (HTTP ${res.status})` } };
    setSnapshot((await res.json()) as SettingsSnapshot);
    return { ok: true };
  }, []);

  return (
    <SettingsContext value={{ snapshot, loadError, connection, save }}>{children}</SettingsContext>
  );
}

export function useSettingsContext(): SettingsContextValue {
  const value = use(SettingsContext);
  if (!value) throw new Error("SettingsProvider の外で使われています");
  return value;
}

/** 今有効な設定。読み込み前は null */
export function useSettings(): Settings | null {
  return useSettingsContext().snapshot?.values ?? null;
}
