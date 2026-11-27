/**
 * 粒子の動きを、画面の出来事から操作する窓口。
 * React の状態を通さずに書き換えて、描画ループがフレームごとに読む。
 */
interface AtmosphereState {
  /** 粒子を周りに集める要素(顔が見つかったときのカメラ枠など) */
  focus: Element | null;
  /** 粒子を弾き飛ばした位置と時刻(performance.now) */
  burst: { x: number; y: number; at: number } | null;
}

const state: AtmosphereState = { focus: null, burst: null };

export const atmosphere = {
  gather(element: Element | null) {
    state.focus = element;
  },
  release() {
    state.focus = null;
  },
  /** 画面上の点(CSS ピクセル)から粒子を散らす */
  burst(x: number, y: number) {
    state.burst = { x, y, at: performance.now() };
  },
  /** 要素の中心から粒子を散らす */
  burstFrom(element: Element) {
    const r = element.getBoundingClientRect();
    this.burst(r.left + r.width / 2, r.top + r.height / 2);
  },
  read(): Readonly<AtmosphereState> {
    return state;
  },
};
