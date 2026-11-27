import type { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import { createMonitorService } from "./service";
import { linuxSources } from "./sources";

export type { MonitorService } from "./service";

export function createMonitorModule(deps: { settings: SettingsService; bus: EventBus }) {
  return createMonitorService({ ...deps, sources: linuxSources });
}
