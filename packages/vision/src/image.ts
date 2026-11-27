import { type Affine, invertAffine } from "./geometry";

/** RGBA の画素(ImageData と同じ並び) */
export interface RgbaImage {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

/**
 * 画像をアフィン変換 m(元画像 → 出力)で切り出し、NCHW・RGB のテンソルにする。
 * 旧実装の warp_affine と同じく、出力の各画素から逆変換で元画像をバイリニアで引き、
 * 範囲外は 0 にし、いったん 0〜255 の整数に切り捨ててから normalize に通す
 * (上流にある顔ベクトルと同じ前処理にするため)。
 */
export function warpToTensor(
  image: RgbaImage,
  m: Affine,
  outWidth: number,
  outHeight: number,
  normalize: (value: number) => number,
): Float32Array {
  const inv = invertAffine(m);
  const plane = outWidth * outHeight;
  const tensor = new Float32Array(plane * 3);
  const { data, width, height } = image;
  const maxX = width - 1;
  const maxY = height - 1;
  const outside = normalize(0);
  const [[a, b, c], [d, e, f]] = inv;

  for (let y = 0; y < outHeight; y++) {
    for (let x = 0; x < outWidth; x++) {
      const o = y * outWidth + x;
      const sx = a * x + b * y + c;
      const sy = d * x + e * y + f;
      if (sx < 0 || sy < 0 || sx > maxX || sy > maxY) {
        tensor[o] = outside;
        tensor[o + plane] = outside;
        tensor[o + plane * 2] = outside;
        continue;
      }
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(x0 + 1, maxX);
      const y1 = Math.min(y0 + 1, maxY);
      const fx = sx - x0;
      const fy = sy - y0;
      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const top = (data[i00 + ch] as number) * (1 - fx) + (data[i10 + ch] as number) * fx;
        const bottom = (data[i01 + ch] as number) * (1 - fx) + (data[i11 + ch] as number) * fx;
        tensor[o + plane * ch] = normalize(Math.trunc(top * (1 - fy) + bottom * fy));
      }
    }
  }
  return tensor;
}

/**
 * warpToTensor と同じ切り出しで、NHWC(画素ごとに RGB が並ぶ)のテンソルにする。
 * MediaPipe の手のモデルはこの並びを受け取る。
 */
export function warpToNhwc(
  image: RgbaImage,
  m: Affine,
  outWidth: number,
  outHeight: number,
  normalize: (value: number) => number,
): Float32Array {
  const planar = warpToTensor(image, m, outWidth, outHeight, normalize);
  const plane = outWidth * outHeight;
  const tensor = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i++) {
    tensor[i * 3] = planar[i] as number;
    tensor[i * 3 + 1] = planar[i + plane] as number;
    tensor[i * 3 + 2] = planar[i + plane * 2] as number;
  }
  return tensor;
}
