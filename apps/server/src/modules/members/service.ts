import { isLocalMember, type MemberView } from "@acs/contracts";
import type { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import type { MemberRecord, MembersRepository } from "./repository";
import { type MembersService, MergeError, UpstreamMemberError } from "./types";

export const toMemberView = (record: MemberRecord): MemberView => ({
  id: record.id,
  name: record.name,
  status: record.status,
  since: record.statusSince.toISOString(),
  iconUrl: record.iconUrl,
  upstreamId: record.upstreamId,
  faceCount: record.faceCount,
});

export function createMembersService(deps: {
  repository: MembersRepository;
  settings: SettingsService;
  bus: EventBus;
}): MembersService {
  const { repository, bus } = deps;
  const changed = () => bus.emit("members.changed", {});
  /** 名前の変更と削除は、この端末だけのメンバーにしか許さない */
  const ensureLocal = async (id: string) => {
    const record = await repository.find(id);
    if (record && !isLocalMember(record)) throw new UpstreamMemberError();
  };

  return {
    async list() {
      return (await repository.list()).map(toMemberView);
    },

    async create(name) {
      const status = deps.settings.current().registration.initialStatus;
      const record = await repository.create({ name: name.trim(), status });
      await changed();
      return toMemberView(record);
    },

    async rename(id, name) {
      await ensureLocal(id);
      const record = await repository.rename(id, name.trim());
      if (!record) return null;
      await changed();
      return toMemberView(record);
    },

    async merge(fromId, intoId) {
      if (fromId === intoId) throw new MergeError("同じメンバーにはまとめられません");
      const result = await repository.merge(fromId, intoId);
      if (!result.ok) {
        if (result.reason === "missing") return null;
        throw new MergeError(
          result.reason === "notLocal"
            ? "上流 API のメンバーは、ほかのメンバーにまとめられません"
            : "まとめる先は、上流 API のメンバーにしてください",
        );
      }
      await changed();
      if (result.faces > 0) await bus.emit("faces.changed", {});
      const into = await repository.find(intoId);
      return into ? toMemberView(into) : null;
    },

    async remove(id) {
      await ensureLocal(id);
      const removed = await repository.remove(id);
      if (!removed) return false;
      await changed();
      if (removed.faceCount > 0) await bus.emit("faces.changed", {});
      return true;
    },
  };
}
