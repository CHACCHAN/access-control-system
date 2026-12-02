import type { EventBus } from "../../lib/event-bus";
import type { MembersService } from "../members";
import type { SettingsService } from "../settings";
import { RealtimeHub } from "./hub";

export { RealtimeHub };

export function createRealtimeModule(deps: {
  bus: EventBus;
  settings: SettingsService;
  members: MembersService;
}) {
  const hub = new RealtimeHub();
  deps.bus.on("settings.changed", ({ keys }) => {
    hub.broadcast({ type: "settings.changed", keys, snapshot: deps.settings.snapshot() });
  });
  deps.bus.on("monitor.sampled", ({ sample }) => {
    hub.broadcast({ type: "monitor.sample", sample });
  });
  deps.bus.on("members.changed", async () => {
    hub.broadcast({ type: "members.changed", members: await deps.members.list() });
  });
  deps.bus.on("faces.changed", () => {
    hub.broadcast({ type: "faces.changed" });
  });
  deps.bus.on("vision.handModels", ({ status }) => {
    hub.broadcast({ type: "vision.handModels", status });
  });
  deps.bus.on("vision.models", ({ status }) => {
    hub.broadcast({ type: "vision.models", status });
  });
  deps.bus.on("upstream.status", ({ status }) => {
    hub.broadcast({ type: "upstream.status", status });
  });
  deps.bus.on("host.status", ({ status }) => {
    hub.broadcast({ type: "host.status", status });
  });
  deps.bus.on("lines.status", ({ status }) => {
    hub.broadcast({ type: "lines.status", status });
  });
  return hub;
}
