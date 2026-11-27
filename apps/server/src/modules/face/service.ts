import { type FaceGallery, MIN_FACE_VECTOR_NORM } from "@acs/contracts";
import type { EventBus } from "../../lib/event-bus";
import type { FaceRepository } from "./repository";
import type { FaceService } from "./types";

/** 長さを 1 にそろえる(照合はコサイン類似度なので、内積だけで済むようにする) */
export function normalize(vector: number[]): number[] {
  const norm = Math.hypot(...vector);
  if (!(norm > MIN_FACE_VECTOR_NORM)) throw new Error("顔ベクトルの長さが 0 です");
  return vector.map((v) => v / norm);
}

export function createFaceService(deps: {
  repository: FaceRepository;
  bus: EventBus;
}): FaceService {
  const { repository, bus } = deps;

  return {
    async gallery() {
      const byMember = new Map<string, number[][]>();
      for (const { memberId, vector } of await repository.all()) {
        const list = byMember.get(memberId) ?? [];
        list.push(vector);
        byMember.set(memberId, list);
      }
      const faces: FaceGallery["faces"] = [...byMember].map(([memberId, vectors]) => ({
        memberId,
        vectors,
      }));
      return { faces };
    },

    async register(memberId, input) {
      const vectors = input.vectors.map(normalize);
      const count = await repository.save(memberId, vectors, {
        replace: input.replace,
        source: "local",
      });
      if (count === null) return null;
      // 上流とつながったら、ここで送信キューに積む(docs/overview/design-plan.md の上流 API とのミラーと送信キュー)
      await bus.emit("faces.changed", {});
      await bus.emit("members.changed", {});
      return { count };
    },

    async removeLocal(memberId) {
      const count = await repository.removeLocal(memberId);
      if (count === null) return null;
      if (count > 0) {
        await bus.emit("faces.changed", {});
        await bus.emit("members.changed", {});
      }
      return { count };
    },
  };
}
