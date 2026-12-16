/*
 * テストと画面の確かめに使う、小さな VRMA(バイナリの glTF = GLB)を作る。本番では使わない。
 *
 * 骨は腰・右の上腕・右の前腕の 3 つだけ。どの骨も T ポーズで回っていないので、
 * ファイルに書いた向きが、そのまま VRM の正規化した骨の向きになる。
 * 動きは「右腕をまっすぐ上げ、肘から先を左右に振る」(コードで作った「手を振る」とは違う形)。
 */

/** 前腕を振る角度(ラジアン。体の正面から見た面の中で回す) */
export const FIXTURE_SWING = 0.45;
/** 上腕を上げる角度(Z のまわり。右腕は負で上がる) */
export const FIXTURE_RAISE = -1.35;
/** キーの間隔と数 */
export const FIXTURE_STEP = 0.25;
const KEYS = 13;

/** Z のまわりに angle 回す四元数 [x, y, z, w] */
const aroundZ = (angle: number) => [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];

/** 前腕の、i 番目のキーの角度 */
export const fixtureSwingAt = (i: number) => (i % 2 === 0 ? FIXTURE_SWING : -FIXTURE_SWING);

/** VRMA を GLB のバイト列で返す */
export function makeTestVrma(): ArrayBuffer {
  const times = Array.from({ length: KEYS }, (_, i) => i * FIXTURE_STEP);
  const upper = times.flatMap(() => aroundZ(FIXTURE_RAISE));
  const lower = times.flatMap((_, i) => aroundZ(fixtureSwingAt(i)));
  const data = new Float32Array([...times, ...upper, ...lower]);
  const bin = new Uint8Array(data.buffer);
  const timeBytes = times.length * 4;
  const rotBytes = upper.length * 4;
  const json = JSON.stringify({
    asset: { version: "2.0", generator: "acs test fixture" },
    extensionsUsed: ["VRMC_vrm_animation"],
    extensions: {
      VRMC_vrm_animation: {
        specVersion: "1.0",
        humanoid: {
          humanBones: { hips: { node: 0 }, rightUpperArm: { node: 1 }, rightLowerArm: { node: 2 } },
        },
      },
    },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      { name: "hips", translation: [0, 1, 0], children: [1] },
      { name: "rightUpperArm", translation: [-0.2, 0.4, 0], children: [2] },
      { name: "rightLowerArm", translation: [-0.25, 0, 0] },
    ],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: timeBytes },
      { buffer: 0, byteOffset: timeBytes, byteLength: rotBytes },
      { buffer: 0, byteOffset: timeBytes + rotBytes, byteLength: rotBytes },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: times.length,
        type: "SCALAR",
        min: [0],
        max: [times[times.length - 1]],
      },
      { bufferView: 1, componentType: 5126, count: times.length, type: "VEC4" },
      { bufferView: 2, componentType: 5126, count: times.length, type: "VEC4" },
    ],
    animations: [
      {
        name: "test-wave",
        samplers: [
          { input: 0, output: 1, interpolation: "LINEAR" },
          { input: 0, output: 2, interpolation: "LINEAR" },
        ],
        channels: [
          { sampler: 0, target: { node: 1, path: "rotation" } },
          { sampler: 1, target: { node: 2, path: "rotation" } },
        ],
      },
    ],
  });
  return glb(json, bin);
}

/** JSON と中身のバイト列を、GLB の形(見出し・JSON の塊・中身の塊。どれも 4 バイト区切り)にまとめる */
function glb(json: string, bin: Uint8Array): ArrayBuffer {
  const pad = (n: number) => (4 - (n % 4)) % 4;
  const text = new TextEncoder().encode(json);
  const jsonLength = text.length + pad(text.length);
  const binLength = bin.length + pad(bin.length);
  const total = 12 + 8 + jsonLength + 8 + binLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(text, 20);
  out.fill(0x20, 20 + text.length, 20 + jsonLength);
  const binStart = 20 + jsonLength;
  view.setUint32(binStart, binLength, true);
  view.setUint32(binStart + 4, 0x004e4942, true); // "BIN"
  out.set(bin, binStart + 8);
  return out.buffer;
}
