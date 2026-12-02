import mjs from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import wasm from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";

/**
 * onnxruntime-web の WASM と、それを動かす JS(Emscripten の出力)の URL。
 * FaceEngine.create の wasmPaths に渡す。Vite の `?url` で取り出すので、Vite でビルドする側(キオスク)だけが import する。
 *
 * 渡さないと、本番ビルドでマルチスレッドの読み込みが終わらなくなる。onnxruntime-web の bundle 版は、
 * スレッド用の Worker を自分のファイル(import.meta.url)から作る。Vite はそれを推論の Worker のファイルに
 * 取り込むので、スレッド用の Worker も推論の Worker のコードを読み、その onmessage が onnxruntime の受け口を
 * 上書きしてしまう(スレッドから準備できたという返事が来ず、待ち続ける)。
 * mjs を別のファイルとして渡せば、スレッド用の Worker はそのファイルだけを読む。
 * ここで import するので、版は packages/vision の onnxruntime-web とそろう。
 */
export const ortWasmPaths = { mjs, wasm };
