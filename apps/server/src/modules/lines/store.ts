import { RedisClient } from "bun";
import { z } from "zod";

/**
 * 作り置きのセリフと音声の置き場所。REDIS_URL があれば Redis、なければ app のメモリ(再起動で消える)。
 *
 * Redis では、セリフをハッシュ `acs:lines`(フィールドは `<メンバーの ID>:<状態>`、押したときの
 * ひとことは `click:<番号>`)に JSON で、音声(WAV)を `acs:lines:audio:<フィールド>` に置く。
 */

export const storedLineSchema = z.object({
  /** {name} を含むセリフ */
  text: z.string(),
  createdAt: z.string(),
  /** 1 度読み上げた(作り直す) */
  used: z.boolean(),
  /** 作ったときの設定(モデル・指示・場面・長さ)の指紋。変わったら作り直す */
  prompt: z.string(),
  /** 作った音声の声の設定の指紋と、入れた名前。音声がなければ null */
  audio: z.object({ voice: z.string(), name: z.string() }).nullable(),
});
export type StoredLine = z.infer<typeof storedLineSchema>;

export interface LineStore {
  readonly kind: "redis" | "memory";
  /** すべてのセリフ(キーは `<メンバーの ID>:<状態>`)。読めない値は飛ばす */
  all(): Promise<Map<string, StoredLine>>;
  /** セリフを置く。audio を渡したら音声も置き換える */
  save(slot: string, line: StoredLine, audio?: Uint8Array<ArrayBuffer>): Promise<void>;
  audio(slot: string): Promise<Uint8Array<ArrayBuffer> | null>;
  remove(slots: string[]): Promise<void>;
  close(): void;
}

export function createMemoryLineStore(): LineStore {
  const lines = new Map<string, StoredLine>();
  const audio = new Map<string, Uint8Array<ArrayBuffer>>();
  return {
    kind: "memory",
    all: async () => new Map(lines),
    async save(slot, line, wav) {
      lines.set(slot, line);
      if (wav) audio.set(slot, wav);
    },
    audio: async (slot) => audio.get(slot) ?? null,
    async remove(slots) {
      for (const slot of slots) {
        lines.delete(slot);
        audio.delete(slot);
      }
    },
    close() {},
  };
}

const LINES_KEY = "acs:lines";
const audioKey = (slot: string) => `${LINES_KEY}:audio:${slot}`;

export function createRedisLineStore(url: string): LineStore {
  // つながっていないときは待たずに失敗させる(読み上げを止めないため。呼ぶ側で「読み上げ」の文に戻す)。
  // Bun の自動の再接続は、あきらめるまで 30 秒ほど呼び出しを待たせるので使わず、呼ぶたびにつなぎ直す
  const client = new RedisClient(url, {
    connectionTimeout: 2000,
    enableOfflineQueue: false,
    autoReconnect: false,
  });

  async function ready() {
    if (!client.connected) await client.connect();
    return client;
  }

  return {
    kind: "redis",
    async all() {
      const raw = await (await ready()).hgetall(LINES_KEY);
      const lines = new Map<string, StoredLine>();
      for (const [slot, value] of Object.entries(raw)) {
        try {
          lines.set(slot, storedLineSchema.parse(JSON.parse(value)));
        } catch {
          // 形の変わった古い値は使わない(作り直せば上書きされる)
        }
      }
      return lines;
    },
    async save(slot, line, wav) {
      const redis = await ready();
      // 音声を先に置く(セリフだけ新しくて音声が古い、という時間を作らない)
      if (wav) await redis.set(audioKey(slot), wav);
      await redis.hset(LINES_KEY, { [slot]: JSON.stringify(line) });
    },
    async audio(slot) {
      return (await ready()).getBuffer(audioKey(slot));
    },
    async remove(slots) {
      if (slots.length === 0) return;
      const redis = await ready();
      const [first, ...rest] = slots as [string, ...string[]];
      await redis.hdel(LINES_KEY, first, ...rest);
      await redis.del(...slots.map(audioKey));
    },
    close() {
      client.close();
    },
  };
}
