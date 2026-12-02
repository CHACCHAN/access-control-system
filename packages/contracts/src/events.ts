import type { HostStatus } from "./host";
import type { LinesStatus } from "./lines";
import type { MemberView } from "./members";
import type { MonitorSample } from "./monitor";
import type { SettingKey, SettingsSnapshot } from "./settings";
import type { UpstreamStatus } from "./upstream";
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
    }
  | {
      /** 上流 API との取り込み・送信・通知の状態が変わった */
      type: "upstream.status";
      status: UpstreamStatus;
    }
  | {
      /** キオスク本体の操作(更新・音量・再起動など)の状態が変わった */
      type: "host.status";
      status: HostStatus;
    }
  | {
      /** セリフの作り置きの状態が変わった */
      type: "lines.status";
      status: LinesStatus;
    };
