import type { EventBus } from "../../lib/event-bus";
import type { MembersService } from "../members";
import type { SettingsService } from "../settings";
import type { TtsService } from "../tts";
import { createLlmClient } from "./llm";
import { createLinesService } from "./service";
import { createMemoryLineStore, createRedisLineStore } from "./store";
import { createTopicsService } from "./topics";

export type { LinesService } from "./service";

/** llmUrl は env の LLM_URL。redisUrl(REDIS_URL)がなければ作り置きを app のメモリに置く */
export function createLinesModule(deps: {
  settings: SettingsService;
  bus: EventBus;
  members: MembersService;
  tts: TtsService;
  llmUrl: string;
  redisUrl: string | undefined;
}) {
  const store = deps.redisUrl ? createRedisLineStore(deps.redisUrl) : createMemoryLineStore();
  return createLinesService({
    ...deps,
    llm: createLlmClient(deps.llmUrl),
    store,
    topics: createTopicsService({ settings: deps.settings }),
  });
}
