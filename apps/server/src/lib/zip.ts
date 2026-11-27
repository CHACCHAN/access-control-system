/**
 * zip から必要なファイルだけを取り出す。モデルのアーカイブ(数百 MB)をメモリに載せないよう、
 * 中央ディレクトリだけを読み、取り出すファイルはディスクから流しながら展開する。
 * ZIP64 と暗号化には対応しない(モデルの配布物は使っていない)。
 */

export interface ZipEntry {
  name: string;
  /** 0: 無圧縮 / 8: deflate */
  method: number;
  compressedSize: number;
  size: number;
  localHeaderOffset: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
/** EOCD(22 バイト)+ コメントの最大長 */
const EOCD_SEARCH_BYTES = 22 + 0xffff;

const readBytes = async (file: Blob, start: number, end: number) =>
  new DataView(await file.slice(start, end).arrayBuffer());

/** 中央ディレクトリを読み、入っているファイルの一覧を返す */
export async function readZipEntries(file: Blob): Promise<ZipEntry[]> {
  const tailStart = Math.max(0, file.size - EOCD_SEARCH_BYTES);
  const tail = await readBytes(file, tailStart, file.size);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("zip の形式ではありません(終端が見つかりません)");

  const count = tail.getUint16(eocd + 10, true);
  const directorySize = tail.getUint32(eocd + 12, true);
  const directoryOffset = tail.getUint32(eocd + 16, true);
  if (directoryOffset === 0xffffffff || count === 0xffff) {
    throw new Error("ZIP64 の zip には対応していません");
  }

  const directory = await readBytes(file, directoryOffset, directoryOffset + directorySize);
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (directory.getUint32(at, true) !== CENTRAL_SIGNATURE) {
      throw new Error("zip の中央ディレクトリが壊れています");
    }
    const flags = directory.getUint16(at + 8, true);
    const nameLength = directory.getUint16(at + 28, true);
    const extraLength = directory.getUint16(at + 30, true);
    const commentLength = directory.getUint16(at + 32, true);
    const nameBytes = new Uint8Array(directory.buffer, directory.byteOffset + at + 46, nameLength);
    if (flags & 0x1) throw new Error("暗号化された zip には対応していません");
    entries.push({
      name: decoder.decode(nameBytes),
      method: directory.getUint16(at + 10, true),
      compressedSize: directory.getUint32(at + 20, true),
      size: directory.getUint32(at + 24, true),
      localHeaderOffset: directory.getUint32(at + 42, true),
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** 1 つのファイルの中身を、展開しながら流す */
export async function openZipEntry(
  file: Blob,
  entry: ZipEntry,
): Promise<ReadableStream<Uint8Array>> {
  const header = await readBytes(file, entry.localHeaderOffset, entry.localHeaderOffset + 30);
  if (header.getUint32(0, true) !== LOCAL_SIGNATURE) {
    throw new Error(`zip の ${entry.name} のヘッダーが壊れています`);
  }
  const dataStart =
    entry.localHeaderOffset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  const raw = file.slice(dataStart, dataStart + entry.compressedSize).stream();
  if (entry.method === 0) return raw;
  if (entry.method === 8) return raw.pipeThrough(new DecompressionStream("deflate-raw"));
  throw new Error(`zip の ${entry.name} は対応していない圧縮方式(${entry.method})です`);
}

/** パスを除いたファイル名 */
export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
