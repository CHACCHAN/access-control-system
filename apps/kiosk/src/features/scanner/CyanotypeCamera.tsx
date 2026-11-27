import { useEffect, useRef } from "react";
import { createProgram, fitCanvas, uniforms } from "../../shared/gl/program";
import type { Palette } from "../../shared/theme/Theme";

/*
 * カメラ映像を、その場で青焼きに刷り直して描く。
 * 明るさを網点(ディザ)で 5 段階に落とし、影の青・地の青・紙の白に割り当てる。
 * 網点には時間で揺れるノイズを混ぜて、印画紙がまだ感光し続けているように見せる。
 * 現れるときは、上から光が当たったように白い紙から像が浮かび上がる。
 */

const VERTEX = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uVideo;
uniform vec2 uRes;
uniform vec2 uVideoSize;
uniform float uTime;
uniform float uCell;
uniform float uZoom;
uniform vec2 uCenter;
uniform float uDevelop;
uniform float uPlain;
uniform vec3 uDeep;
uniform vec3 uField;
uniform vec3 uPaper;
out vec4 outColor;

float bayer4(vec2 p) {
  int x = int(mod(p.x, 4.0));
  int y = int(mod(p.y, 4.0));
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[x + y * 4]) + 0.5) / 16.0;
}

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

vec2 videoUv(vec2 frag) {
  vec2 uv = frag / uRes;
  uv.y = 1.0 - uv.y;
  float ca = uRes.x / uRes.y;
  float va = uVideoSize.x / uVideoSize.y;
  vec2 scale = ca > va ? vec2(1.0, va / ca) : vec2(ca / va, 1.0);
  vec2 v = (uv - 0.5) * scale / uZoom + uCenter;
  v.x = 1.0 - v.x; // 鏡のように左右を反転する
  return v;
}

void main() {
  if (uPlain > 0.5) {
    outColor = vec4(texture(uVideo, videoUv(gl_FragCoord.xy)).rgb, 1.0);
    return;
  }

  vec2 cell = floor(gl_FragCoord.xy / uCell);
  vec2 frag = (cell + 0.5) * uCell;
  vec3 rgb = texture(uVideo, videoUv(frag)).rgb;
  float l = dot(rgb, vec3(0.299, 0.587, 0.114));
  l = pow(clamp((l - 0.05) / 0.85, 0.0, 1.0), 0.9);

  // 上から順に感光していく
  float y = 1.0 - frag.y / uRes.y;
  float exposed = smoothstep(y - 0.25, y, uDevelop * 1.25);
  l = mix(1.0, l, exposed);

  float threshold = mix(bayer4(cell), hash(cell + floor(uTime * 9.0)), 0.35);
  float q = clamp(floor(l * 4.0 + threshold) / 4.0, 0.0, 1.0);
  vec3 col = q < 0.5 ? mix(uDeep, uField, q * 2.0) : mix(uField, uPaper, (q - 0.5) * 2.0);

  // 周辺を影の青に沈める
  vec2 c = frag / uRes - 0.5;
  float vignette = smoothstep(0.3, 0.75, length(c * vec2(uRes.x / uRes.y, 1.0)) / max(uRes.x / uRes.y, 1.0));
  col = mix(col, uDeep, vignette * 0.55 * exposed);
  outColor = vec4(col, 1.0);
}
`;

const UNIFORMS = [
  "uVideo",
  "uRes",
  "uVideoSize",
  "uTime",
  "uCell",
  "uZoom",
  "uCenter",
  "uDevelop",
  "uPlain",
  "uDeep",
  "uField",
  "uPaper",
] as const;

/** 現れるまでの時間(ミリ秒) */
const DEVELOP_MS = 1600;

interface Props {
  video: HTMLVideoElement;
  palette: Palette;
  treatment: "cyanotype" | "plain";
  /** 網点の大きさ(CSS ピクセル) */
  grain: number;
  /** 1 で枠いっぱい。大きくすると中心に寄る */
  zoom?: number;
  /** 寄るときの中心(映像の左上を 0,0 とした割合。左右反転前) */
  center?: readonly [number, number];
  motion: boolean;
  className?: string;
}

export function CyanotypeCamera({
  video,
  palette,
  treatment,
  grain,
  zoom = 1,
  center = [0.5, 0.5],
  motion,
  className,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef({ palette, treatment, grain, zoom, center });
  live.current = { palette, treatment, grain, zoom, center };

  useEffect(() => {
    const canvas = canvasRef.current;
    const gl = canvas?.getContext("webgl2", { alpha: false, antialias: false });
    if (!canvas || !gl) return;
    const program = createProgram(gl, VERTEX, FRAGMENT);
    if (!program) return;
    const u = uniforms(gl, program, UNIFORMS);
    const vao = gl.createVertexArray();
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const start = performance.now();
    let frame = 0;
    let lastDraw = 0;
    let hasFrame = false;

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      // 映像は 30fps なので、それ以上は描かない
      if (now - lastDraw < 32) return;
      lastDraw = now;

      const { palette, treatment, grain, zoom, center } = live.current;
      if (fitCanvas(canvas, 1)) gl.viewport(0, 0, canvas.width, canvas.height);
      const dpr = canvas.width / Math.max(1, canvas.clientWidth);

      if (video.readyState >= video.HAVE_CURRENT_DATA) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
        hasFrame = true;
      }
      if (!hasFrame) return;

      const elapsed = now - start;
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL の関数で、React のフックではない
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.uniform1i(u.uVideo, 0);
      gl.uniform2f(u.uRes, canvas.width, canvas.height);
      gl.uniform2f(u.uVideoSize, video.videoWidth || 640, video.videoHeight || 480);
      gl.uniform1f(u.uTime, motion ? elapsed / 1000 : 0);
      gl.uniform1f(u.uCell, Math.max(1, grain * dpr));
      gl.uniform1f(u.uZoom, zoom);
      gl.uniform2f(u.uCenter, center[0], center[1]);
      gl.uniform1f(u.uDevelop, motion ? Math.min(1, elapsed / DEVELOP_MS) : 1);
      gl.uniform1f(u.uPlain, treatment === "plain" ? 1 : 0);
      gl.uniform3fv(u.uDeep, palette.deep);
      gl.uniform3fv(u.uField, palette.field);
      gl.uniform3fv(u.uPaper, palette.paper);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
      gl.deleteVertexArray(vao);
    };
  }, [video, motion]);

  return <canvas ref={canvasRef} className={className} />;
}
