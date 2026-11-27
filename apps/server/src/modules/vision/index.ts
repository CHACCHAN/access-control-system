import type { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import { createHandModelsService } from "./hands";
import { createVisionModelsService } from "./service";

export type { VisionModelsService } from "./types";

export function createVisionModule(deps: {
  settings: SettingsService;
  bus: EventBus;
  dir: string;
}) {
  return createVisionModelsService(deps);
}

/** 手の形の判定に使うモデル。顔のモデルとは別に用意する */
export function createHandModelsModule(deps: {
  settings: SettingsService;
  bus: EventBus;
  dir: string;
}) {
  return createHandModelsService(deps);
}
