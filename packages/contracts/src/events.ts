import type { MonitorSample } from "./monitor";
import type { SettingKey, SettingsSnapshot } from "./settings";

/** サーバーからキオスクへ WebSocket で送るイベント */
export type ServerEvent =
  | {
      type: "settings.changed";
      keys: SettingKey[];
      snapshot: SettingsSnapshot;
    }
  | {
      type: "monitor.sample";
      sample: MonitorSample;
    };
