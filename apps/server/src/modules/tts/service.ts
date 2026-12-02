import type { TtsSpeaker, TtsVoice } from "@acs/contracts";
import type { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import { type TtsService, TtsUnavailableError } from "./types";

interface VoicevoxSpeaker {
  name: string;
  styles: { name: string; id: number; type?: string }[];
}

/** 話す声のスタイル。歌声(sing など)は読み上げに使えないので外す */
const TALK_TYPES = new Set(["talk", "streaming_talk"]);

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * VOICEVOX Engine への中継。
 * audio_query で読み方を作り、設定の速さ・音量などを当てはめてから synthesis で WAV にする。
 * 同じ声・同じ文の音声は覚えておき、次からは VOICEVOX に頼まない(古いものから捨てる)。
 */
export function createTtsService(deps: {
  settings: SettingsService;
  bus: EventBus;
  /** VOICEVOX Engine の URL(例: http://voicevox:50021) */
  baseUrl: string;
  fetch?: typeof fetch;
}): TtsService {
  const fetcher = deps.fetch ?? fetch;
  const base = deps.baseUrl.replace(/\/+$/, "");
  const cache = new Map<string, Uint8Array<ArrayBuffer>>();

  /** 設定の上限まで、古いものから捨てる */
  function trimCache() {
    const limit = deps.settings.current().tts.cacheEntries;
    for (const oldest of cache.keys()) {
      if (cache.size <= limit) break;
      cache.delete(oldest);
    }
  }

  // 上限を下げたら、次に読み上げるのを待たずにすぐ減らす(メモリを空けるため)
  deps.bus.on("settings.changed", ({ keys }) => {
    if (keys.includes("tts.cacheEntries")) trimCache();
  });

  /**
   * 1 回の読み上げ(または声の一覧)の締め切り。audio_query と synthesis で同じものを使い、
   * 合わせて設定 tts.timeoutSeconds を超えないようにする
   */
  function deadline() {
    const seconds = deps.settings.current().tts.timeoutSeconds;
    return { seconds, signal: AbortSignal.timeout(seconds * 1000) };
  }

  /** VOICEVOX を呼び、本文を read で読む。届かない・時間切れ・エラーの応答は TtsUnavailableError にする */
  async function call<T>(
    path: string,
    init: RequestInit,
    limit: ReturnType<typeof deadline>,
    read: (res: Response) => Promise<T>,
  ): Promise<T> {
    const unavailable = (error: unknown) =>
      limit.signal.aborted
        ? new TtsUnavailableError(`VOICEVOX が ${limit.seconds} 秒以内に音声を返しませんでした`)
        : new TtsUnavailableError(`VOICEVOX に接続できません: ${reason(error)}`);
    let res: Response;
    try {
      res = await fetcher(`${base}${path}`, { ...init, signal: limit.signal });
    } catch (error) {
      throw unavailable(error);
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new TtsUnavailableError(
        `VOICEVOX がエラーを返しました (HTTP ${res.status}) ${detail.slice(0, 200)}`.trim(),
      );
    }
    try {
      // 本文を受け取っている途中で締め切りを過ぎることもある
      return await read(res);
    } catch (error) {
      throw unavailable(error);
    }
  }

  return {
    async speakers(): Promise<TtsSpeaker[]> {
      const list = await call(
        "/speakers",
        {},
        deadline(),
        async (res) => (await res.json()) as VoicevoxSpeaker[],
      );
      return list.flatMap((speaker) =>
        speaker.styles
          .filter((style) => style.type === undefined || TALK_TYPES.has(style.type))
          .map((style) => ({ id: style.id, name: speaker.name, style: style.name })),
      );
    },

    async synthesize(text: string, override: TtsVoice = {}, options: { cache?: boolean } = {}) {
      const tts = deps.settings.current().tts;
      const voice = {
        speaker: override.speaker ?? tts.speaker,
        speedScale: override.speedScale ?? tts.speedScale,
        volumeScale: override.volumeScale ?? tts.volumeScale,
        pitchScale: override.pitchScale ?? tts.pitchScale,
        intonationScale: override.intonationScale ?? tts.intonationScale,
      };
      const key = JSON.stringify([voice, text]);
      // 上限を 0 にしたときなど、覚えている数が上限を超えていれば先に減らす
      trimCache();
      const hit = cache.get(key);
      if (hit) {
        // 使ったものを新しい側に移す
        cache.delete(key);
        cache.set(key, hit);
        return hit;
      }

      const limit = deadline();
      const params = new URLSearchParams({ text, speaker: String(voice.speaker) });
      const query = await call(
        `/audio_query?${params}`,
        { method: "POST" },
        limit,
        async (res) => (await res.json()) as Record<string, unknown>,
      );
      const { speaker, ...scales } = voice;
      const wav = await call(
        `/synthesis?speaker=${speaker}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "audio/wav" },
          body: JSON.stringify({ ...query, ...scales }),
        },
        limit,
        async (res) => new Uint8Array(await res.arrayBuffer()),
      );

      if (options.cache !== false && deps.settings.current().tts.cacheEntries > 0) {
        cache.set(key, wav);
        trimCache();
      }
      return wav;
    },
  };
}
