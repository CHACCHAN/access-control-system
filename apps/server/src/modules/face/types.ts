import type { FaceGallery, FaceRegister } from "@acs/contracts";

/** face モジュールの公開インターフェース */
export interface FaceService {
  /** 照合に使う顔ベクトルの一覧 */
  gallery(): Promise<FaceGallery>;
  /** 顔を登録する。その人がいなければ null */
  register(memberId: string, input: FaceRegister): Promise<{ count: number } | null>;
  /** キオスクで登録した顔を消す。その人がいなければ null */
  removeLocal(memberId: string): Promise<{ count: number } | null>;
}
