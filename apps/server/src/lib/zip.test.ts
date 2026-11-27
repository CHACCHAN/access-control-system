import { describe, expect, test } from "bun:test";
import { buildZip } from "../testing/build-zip";
import { baseName, openZipEntry, readZipEntries } from "./zip";

const bytes = (text: string) => new TextEncoder().encode(text);
const readAll = async (stream: ReadableStream<Uint8Array>) =>
  new TextDecoder().decode(await new Response(stream).arrayBuffer());

describe("zip", () => {
  test("無圧縮と deflate のファイルを取り出せる", async () => {
    const zip = buildZip([
      { name: "buffalo_l/det_10g.onnx", data: bytes("detector"), deflate: true },
      { name: "buffalo_l/readme.txt", data: bytes("plain text") },
    ]);
    const entries = await readZipEntries(zip);
    expect(entries.map((e) => e.name)).toEqual(["buffalo_l/det_10g.onnx", "buffalo_l/readme.txt"]);
    const [deflated, stored] = entries;
    if (!deflated || !stored) throw new Error("entries missing");
    expect(deflated.method).toBe(8);
    expect(await readAll(await openZipEntry(zip, deflated))).toBe("detector");
    expect(await readAll(await openZipEntry(zip, stored))).toBe("plain text");
  });

  test("zip でなければ分かるエラーにする", async () => {
    expect(readZipEntries(new Blob([bytes("not a zip")]))).rejects.toThrow(
      "zip の形式ではありません",
    );
  });

  test("baseName はディレクトリを除く", () => {
    expect(baseName("buffalo_l/w600k_r50.onnx")).toBe("w600k_r50.onnx");
    expect(baseName("w600k_r50.onnx")).toBe("w600k_r50.onnx");
  });
});
