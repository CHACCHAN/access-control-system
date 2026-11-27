import type { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import { RealtimeHub } from "./hub";

export { RealtimeHub };

export function createRealtimeModule(deps: { bus: EventBus; settings: SettingsService }) {
  const hub = new RealtimeHub();
  deps.bus.on("settings.changed", ({ keys }) => {
    hub.broadcast({ type: "settings.changed", keys, snapshot: deps.settings.snapshot() });
  });
  deps.bus.on("monitor.sampled", ({ sample }) => {
    hub.broadcast({ type: "monitor.sample", sample });
  });
  return hub;
}
