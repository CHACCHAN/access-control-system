import type { MonitorSample, SettingKey } from "@acs/contracts";

/**
 * モジュール間のやり取りに使うプロセス内イベントバス。
 * モジュール同士は直接 import せず、ここにイベントを流して疎結合にする(docs/architecture.md 6 章)。
 */
export interface DomainEvents {
  "settings.changed": { keys: SettingKey[] };
  "monitor.sampled": { sample: MonitorSample };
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
