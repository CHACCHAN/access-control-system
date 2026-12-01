import { useEffect, useRef, useState } from "react";
import { createProgram, fitCanvas, uniforms } from "../../shared/gl/program";
import type { Rgb } from "../../shared/theme/color";
import { atmosphere } from "./atmosphere";

/*
 * 画面全体に漂う粒子。光の中の埃のように、ゆっくり上へ流れる。
 * 位置は頂点シェーダーが時刻と番号から毎フレーム計算するので、CPU の負担はほぼない
 * (顔認識に CPU を空けておくため)。
 */

const VERTEX = /* glsl */ `#version 300 es
precision highp float;
uniform float uTime;    // 実時間(秒)。瞬きと弾けに使う
uniform float uDrift;   // 流れの進み(秒 × 速さ)
uniform vec2 uRes;
uniform float uDpr;
uniform vec3 uFocus;    // 集める中心 x, y と半径(デバイスピクセル)
uniform float uFocusAmt;
uniform vec3 uBurst;    // 弾けた位置 x, y と時刻
out float vAlpha;
out float vSoft;

float hash(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }

void main() {
  float id = float(gl_VertexID);
  float h1 = hash(id + 0.13);
  float h2 = hash(id + 7.31);
  float h3 = hash(id + 3.77);
  float h4 = hash(id + 11.9);
  float depth = h3 * h3; // ほとんどは遠くて小さい
  float t = uDrift;

  // 近い粒ほど速く上る(奥行きの差で立体感を出す)
  vec2 p = vec2(
    h1 + (h4 - 0.5) * 0.004 * t + 0.012 * sin(t * (0.09 + 0.18 * h2) + id),
    h2 - (0.003 + 0.014 * depth) * t + 0.008 * cos(t * (0.06 + 0.12 * h1) + id * 0.7)
  );
  p = fract(p);
  vec2 px = p * uRes;
  float edge = smoothstep(0.0, 0.08, p.y) * smoothstep(1.0, 0.92, p.y);

  // 顔の周りに集まって、ゆっくり回る
  float joins = step(h4, 0.55);
  float dir = h3 > 0.5 ? 1.0 : -1.0;
  float angle = h1 * 6.2831853 + t * (0.18 + 0.4 * h2) * dir;
  float radius = uFocus.z * (1.0 + 0.45 * (h2 - 0.5)) + 6.0 * uDpr * sin(uTime * 1.1 + id);
  vec2 ring = uFocus.xy + vec2(cos(angle), sin(angle)) * radius;
  float g = clamp(uFocusAmt * joins * (0.6 + 0.4 * h1) * 1.4, 0.0, 1.0);
  g = g * g * (3.0 - 2.0 * g);
  px = mix(px, ring, g);

  // 弾け: 一気に外へ広がってから、ゆっくり戻る
  float bt = uTime - uBurst.z;
  if (bt > 0.0 && bt < 4.0) {
    vec2 d = px - uBurst.xy;
    float l = max(length(d), 1.0);
    float push = (1.0 - exp(-bt * 7.0)) * exp(-bt * 1.1) * (140.0 + 260.0 * h2) * uDpr;
    px += d / l * push * smoothstep(900.0 * uDpr, 0.0, l);
  }

  vec2 clip = px / uRes * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  float twinkle = 0.6 + 0.4 * sin(uTime * (0.5 + 1.8 * h2) + id);
  // 一部の粒は、レンズのすぐ手前にあるようにぼかして大きく描く(被写界深度)
  float bokeh = step(0.965, hash(id + 21.7)) * (1.0 - g);
  float size = mix(1.0 + 2.8 * depth + 1.2 * g, 10.0 + 22.0 * h1, bokeh);
  gl_PointSize = size * uDpr;
  vSoft = mix(0.05, 0.3, bokeh);
  float alpha = mix((0.10 + 0.55 * depth) * twinkle, (0.04 + 0.07 * h2) * twinkle, bokeh) * edge;
  vAlpha = mix(alpha, 0.55 + 0.35 * twinkle, g);
}
`;

const FRAGMENT = /* glsl */ `#version 300 es
precision mediump float;
uniform vec3 uColor;
in float vAlpha;
in float vSoft;
out vec4 outColor;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, vSoft, d) * vAlpha;
  outColor = vec4(uColor * a, a);
}
`;

const UNIFORMS = [
  "uTime",
  "uDrift",
  "uRes",
  "uDpr",
  "uFocus",
  "uFocusAmt",
  "uBurst",
  "uColor",
] as const;

interface Props {
  count: number;
  speed: number;
  color: Rgb;
  /** false なら 1 枚だけ描いて止める */
  motion: boolean;
  /** true の間は描くのを止める(画面を消している間など)。false に戻すと続きから動く */
  paused?: boolean;
}

export function ParticleField({ count, speed, color, motion, paused = false }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // 描画ループからは最新の値だけを読む(値が変わってもループを作り直さない)
  const live = useRef({ count, speed, color, paused });
  live.current = { count, speed, color, paused };
  /** 止めていた描画を再開する。描画ループを作るたびに入れ替わる */
  const resume = useRef<(() => void) | null>(null);
  /** WebGL のコンテキストが戻るたびに増やし、資源を作り直す */
  const [restored, setRestored] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let lost = false;
    let frame = 0;

    // コンテキストを失ったら描くのをやめ、戻ったら作り直す
    const onLost = (event: Event) => {
      event.preventDefault();
      lost = true;
      cancelAnimationFrame(frame);
      console.warn("[particles] WebGL のコンテキストを失いました。戻るまで粒子を出しません");
    };
    const onRestored = () => setRestored((n) => n + 1);
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    const unlisten = () => {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
    };

    // WebGL2 が使えなければ粒子は出さない(画面のほかの部分はそのまま動く)
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true });
    const program = gl && !gl.isContextLost() ? createProgram(gl, VERTEX, FRAGMENT) : null;
    if (!gl || !program) {
      if (!gl) console.warn("[particles] WebGL2 を使えないので、粒子を出しません");
      return unlisten;
    }
    if (restored > 0) console.info("[particles] WebGL のコンテキストが戻りました");
    const u = uniforms(gl, program, UNIFORMS);
    const vao = gl.createVertexArray();

    const start = performance.now();
    let last = start;
    let drift = 0;
    let focusAmt = 0;
    let focus = { x: 0, y: 0, r: 0 };

    const draw = (now: number) => {
      // 止めている間は次のコマを予約しない(resume で再開する)
      if (lost || live.current.paused) {
        frame = 0;
        return;
      }
      const { count, speed, color } = live.current;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      drift += dt * speed;

      if (fitCanvas(canvas, 1.5)) gl.viewport(0, 0, canvas.width, canvas.height);
      const dpr = canvas.width / Math.max(1, canvas.clientWidth);

      const { focus: target, burst } = atmosphere.read();
      if (target?.isConnected) {
        const r = target.getBoundingClientRect();
        focus = {
          x: (r.left + r.width / 2) * dpr,
          y: (r.top + r.height / 2) * dpr,
          r: Math.min(r.width, r.height) * 0.46 * dpr,
        };
      }
      const want = target?.isConnected ? 1 : 0;
      focusAmt += (want - focusAmt) * (1 - Math.exp(-dt * (want ? 1.6 : 2.4)));

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL の関数で、React のフックではない
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.uniform1f(u.uTime, (now - start) / 1000);
      gl.uniform1f(u.uDrift, drift);
      gl.uniform2f(u.uRes, canvas.width, canvas.height);
      gl.uniform1f(u.uDpr, dpr);
      gl.uniform3f(u.uFocus, focus.x, focus.y, focus.r);
      gl.uniform1f(u.uFocusAmt, focusAmt);
      gl.uniform3f(
        u.uBurst,
        (burst?.x ?? 0) * dpr,
        (burst?.y ?? 0) * dpr,
        burst ? (burst.at - start) / 1000 : -100,
      );
      gl.uniform3f(u.uColor, color[0], color[1], color[2]);
      gl.drawArrays(gl.POINTS, 0, count);

      frame = motion ? requestAnimationFrame(draw) : 0;
    };
    resume.current = () => {
      if (!frame && !lost) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);

    return () => {
      unlisten();
      resume.current = null;
      cancelAnimationFrame(frame);
      // 失ったコンテキストの資源はもう無効なので消さない
      if (lost || gl.isContextLost()) return;
      gl.deleteProgram(program);
      gl.deleteVertexArray(vao);
    };
  }, [motion, restored]);

  useEffect(() => {
    if (!paused) resume.current?.();
  }, [paused]);

  return <canvas ref={canvasRef} className="pointer-events-none fixed inset-0 z-40 size-full" />;
}
