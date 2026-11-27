import type { GalleryEntry } from "@acs/vision";
import { createContext, type ReactNode, use, useCallback, useMemo, useState } from "react";
import { api } from "../../api";
import { useServerEvent } from "../../shared/serverEvents";
import { type Member, toMember } from "./types";

interface MembersContextValue {
  /** 読み込み前は null */
  members: Member[] | null;
  /** 照合に使う顔ベクトル */
  gallery: GalleryEntry[];
}

const MembersContext = createContext<MembersContextValue | null>(null);

/** メンバーの一覧と顔ベクトルを持ち、サーバーで変わったらすぐ反映する */
export function MembersProvider({ children }: { children: ReactNode }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [gallery, setGallery] = useState<GalleryEntry[]>([]);

  const loadMembers = useCallback(async () => {
    try {
      const res = await api.members.$get();
      if (res.ok) setMembers((await res.json()).map(toMember));
    } catch (error) {
      console.warn("[members] 一覧を取得できません", error);
    }
  }, []);

  const loadGallery = useCallback(async () => {
    try {
      const res = await api.faces.$get();
      if (!res.ok) return;
      const { faces } = await res.json();
      setGallery(
        faces.map(({ memberId, vectors }) => ({
          memberId,
          vectors: vectors.map((v) => Float32Array.from(v)),
        })),
      );
    } catch (error) {
      console.warn("[members] 顔ベクトルを取得できません", error);
    }
  }, []);

  useServerEvent({
    // 接続のたびに取り直す(切れている間の変更を取りこぼさないため)
    onOpen: () => {
      void loadMembers();
      void loadGallery();
    },
    onEvent: (event) => {
      if (event.type === "members.changed") setMembers(event.members.map(toMember));
      if (event.type === "faces.changed") void loadGallery();
    },
  });

  const value = useMemo(() => ({ members, gallery }), [members, gallery]);
  return <MembersContext value={value}>{children}</MembersContext>;
}

export function useMembers() {
  const value = use(MembersContext);
  if (!value) throw new Error("MembersProvider の外で使われています");
  return value;
}
