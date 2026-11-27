import type { VisionModelsStatus } from "@acs/contracts";

export interface ModelFile {
  body: ReadableStream<Uint8Array>;
  size: number;
  etag: string;
}

/** vision モジュールの公開インターフェース。顔認識のモデルを用意し、キオスクに配る */
export interface VisionModelsService {
  status(): VisionModelsStatus;
  /** モデルのファイルを開く。名前が違うか、まだ用意できていなければ null */
  open(name: string): Promise<ModelFile | null>;
  /** モデルがそろっているかを確かめ、なければ取得元から取ってくる */
  ensure(): Promise<void>;
  start(): void;
  stop(): void;
}
