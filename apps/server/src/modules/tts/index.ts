import type { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import { createTtsService } from "./service";

export type { TtsService } from "./types";

export function createTtsModule(deps: {
  settings: SettingsService;
  bus: EventBus;
  baseUrl: string;
}) {
  return createTtsService(deps);
}
