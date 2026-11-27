import type { MemberView } from "./members";
import type { MonitorSample } from "./monitor";
import type { SettingKey, SettingsSnapshot } from "./settings";
import type { VisionModelsStatus } from "./vision";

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
    }
  | {
      /** メンバーの追加・削除・名前や状態の変更。一覧をまるごと送る */
      type: "members.changed";
      members: MemberView[];
    }
  | {
      /** 顔ベクトルが変わった。キオスクは一覧を取り直す */
      type: "faces.changed";
    }
  | {
      type: "vision.models" | "vision.handModels";
      status: VisionModelsStatus;
    };
