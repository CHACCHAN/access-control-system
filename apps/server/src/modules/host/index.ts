import type { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import { createFileAgent, unconfiguredAgent } from "./agent";
import { createHostService } from "./service";

export type { HostService } from "./service";

/** agentDir は env の HOST_AGENT_DIR。なければ本体は操作できない(開発環境) */
export function createHostModule(deps: {
  settings: SettingsService;
  bus: EventBus;
  version: string;
  agentDir: string | undefined;
}) {
  const agent = deps.agentDir ? createFileAgent(deps.agentDir) : unconfiguredAgent;
  return createHostService({ ...deps, agent });
}
