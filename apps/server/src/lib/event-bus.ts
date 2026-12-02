import type {
  HostStatus,
  LinesStatus,
  MonitorSample,
  SettingKey,
  UpstreamStatus,
  VisionModelsStatus,
} from "@acs/contracts";

/**
 * モジュール間のやり取りに使うプロセス内イベントバス。
 * モジュール同士は直接 import せず、ここにイベントを流して疎結合にする(docs/server/modules.md)。
 */
export interface DomainEvents {
  "settings.changed": { keys: SettingKey[] };
  "monitor.sampled": { sample: MonitorSample };
  /** メンバーの追加・削除・名前や状態の変更 */
  "members.changed": Record<string, never>;
  /** 顔ベクトルの追加・入れ替え・削除 */
  "faces.changed": Record<string, never>;
  "vision.models": { status: VisionModelsStatus };
  "vision.handModels": { status: VisionModelsStatus };
  /** 上流 API へ送る仕事を送信キューに積んだ(attendance・face が出し、upstream が送り始める) */
  "upstream.enqueued": Record<string, never>;
  /** 上流 API との取り込み・送信・通知の状態が変わった */
  "upstream.status": { status: UpstreamStatus };
  /** キオスク本体の操作(更新・音量・再起動など)の状態が変わった */
  "host.status": { status: HostStatus };
  /** セリフの作り置きの状態が変わった */
  "lines.status": { status: LinesStatus };
}

type Handler<T> = (payload: T) => void | Promise<void>;

export class EventBus {
  readonly #handlers = new Map<keyof DomainEvents, Set<Handler<never>>>();

  on<K extends keyof DomainEvents>(type: K, handler: Handler<DomainEvents[K]>): () => void {
    let set = this.#handlers.get(type);
    if (!set) {
      set = new Set();
      this.#handlers.set(type, set);
    }
    set.add(handler as Handler<never>);
    return () => set.delete(handler as Handler<never>);
  }

  /** 登録されたハンドラーを順に呼ぶ。1 つが失敗しても残りは呼ぶ。 */
  async emit<K extends keyof DomainEvents>(type: K, payload: DomainEvents[K]): Promise<void> {
    for (const handler of this.#handlers.get(type) ?? []) {
      try {
        await (handler as Handler<DomainEvents[K]>)(payload);
      } catch (error) {
        console.error(`[event-bus] ${type} のハンドラーでエラー`, error);
      }
    }
  }
}
