import { type CSSProperties, useEffect, useRef, useState } from "react";
import { createProgram, fitCanvas, uniforms } from "../../shared/gl/program";
import type { Palette } from "../../shared/theme/Theme";
import { videoToView } from "../vision/FaceOverlay";

/*
 * カメラ映像を、その場で青焼きに刷り直して描く。
 * 明るさを網点(ディザ)で 5 段階に落とし、影の青・地の青・紙の白に割り当てる。
 * 網点には時間で揺れるノイズを混ぜて、印画紙がまだ感光し続けているように見せる。
 * 現れるときは、上から光が当たったように白い紙から像が浮かび上がる。
 * WebGL2 が使えないときは、映像をそのまま出して CSS で青焼きに近づける(CssCamera)。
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

type Treatment = "cyanotype" | "plain";

interface Props {
  video: HTMLVideoElement;
  palette: Palette;
  treatment: Treatment;
  /** 網点の大きさ(CSS ピクセル) */
  grain: number;
  /** 1 で枠いっぱい。大きくすると中心に寄る */
  zoom?: number;
  /** 寄るときの中心(画面に映る向き、つまり左右反転したあとの像の左上を 0,0 とした割合) */
  center?: readonly [number, number];
  motion: boolean;
  /** true の間は描かない(ほかの画面に隠れているとき)。false に戻すと続きから描く */
  paused?: boolean;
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
  paused = false,
  className = "",
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef({ palette, treatment, grain, zoom, center, paused });
  live.current = { palette, treatment, grain, zoom, center, paused };
  /** WebGL2 で描けない(コンテキストが取れない・失った・シェーダーを作れない)ときは CSS の表示にする */
  const [fallback, setFallback] = useState(false);
  /** コンテキストが戻るたびに増やし、WebGL の資源を作り直す */
  const [restored, setRestored] = useState(0);
  /** 止めていた描画を続きから始める */
  const resume = useRef<(() => void) | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let lost = false;
    let frame = 0;

    const onLost = (event: Event) => {
      // preventDefault しないと、ブラウザはコンテキストを戻さない
      event.preventDefault();
      lost = true;
      cancelAnimationFrame(frame);
      frame = 0;
      console.warn("[camera] WebGL のコンテキストを失いました。戻るまで映像をそのまま出します");
      setFallback(true);
    };
    const onRestored = () => setRestored((n) => n + 1);
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    const unlisten = () => {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
    };

    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
    const program = gl && !gl.isContextLost() ? createProgram(gl, VERTEX, FRAGMENT) : null;
    if (!gl || !program) {
      // コンテキストを失ったままなら、戻ったときに onRestored で作り直す
      if (!gl) console.warn("[camera] WebGL2 を使えないので、映像をそのまま出します");
      setFallback(true);
      return unlisten;
    }
    if (restored > 0) console.info("[camera] WebGL のコンテキストが戻りました");
    setFallback(false);

    const u = uniforms(gl, program, UNIFORMS);
    const vao = gl.createVertexArray();
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const start = performance.now();
    let lastDraw = 0;
    /** テクスチャに入っているコマの大きさ。まだ 1 コマも入っていなければ null */
    let frameSize: [number, number] | null = null;

    const draw = (now: number) => {
      // 隠れている間は次のコマを予約しない(resume で再開する)
      if (live.current.paused || lost) {
        frame = 0;
        return;
      }
      frame = requestAnimationFrame(draw);
      // 映像は 30fps なので、それ以上は描かない
      if (now - lastDraw < 32) return;
      lastDraw = now;

      const { palette, treatment, grain, zoom, center } = live.current;
      if (fitCanvas(canvas, 1)) gl.viewport(0, 0, canvas.width, canvas.height);
      const dpr = canvas.width / Math.max(1, canvas.clientWidth);

      // 開き直している間などで映像の大きさが分からないときは、前のコマのまま描かない
      if (video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth > 0) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
        frameSize = [video.videoWidth, video.videoHeight];
      }
      if (!frameSize) return;

      const elapsed = now - start;
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL の関数で、React のフックではない
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.uniform1i(u.uVideo, 0);
      gl.uniform2f(u.uRes, canvas.width, canvas.height);
      gl.uniform2f(u.uVideoSize, frameSize[0], frameSize[1]);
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
    resume.current = () => {
      if (!frame && !lost) frame = requestAnimationFrame(draw);
    };
    resume.current();

    return () => {
      unlisten();
      resume.current = null;
      cancelAnimationFrame(frame);
      // 失ったコンテキストの資源はもう無効なので消さない
      if (lost || gl.isContextLost()) return;
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
      gl.deleteVertexArray(vao);
    };
  }, [video, motion, restored]);

  useEffect(() => {
    if (!paused) resume.current?.();
  }, [paused]);

  return (
    <>
      <canvas ref={canvasRef} className={`${className} ${fallback ? "invisible" : ""}`} />
      {fallback && (
        <CssCamera
          video={video}
          treatment={treatment}
          grain={grain}
          zoom={zoom}
          center={center}
          paused={paused}
          className={className}
        />
      )}
    </>
  );
}

/**
 * WebGL2 で描けないときの代わりの表示。共有の video 要素と同じストリームを自分の video 要素で映し、
 * CSS のフィルターと重ね合わせ(mix-blend-mode)で青焼きに近づける。色はテーマの CSS 変数から取る。
 * 5 段階の網点・網点の揺れ・現れる演出はない。切り抜き・寄り・左右反転はシェーダーと同じ。
 */
function CssCamera({
  video,
  treatment,
  grain,
  zoom,
  center,
  paused,
  className,
}: {
  video: HTMLVideoElement;
  treatment: Treatment;
  grain: number;
  zoom: number;
  center: readonly [number, number];
  paused: boolean;
  className: string;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLVideoElement>(null);
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [size, setSize] = useState({ width: 0, height: 0 });
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    const element = frameRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setFrame({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // カメラを開き直すとストリームが替わるので、そのたびにつなぎ直す
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const sync = () => {
      setSize({ width: video.videoWidth, height: video.videoHeight });
      if (view.srcObject === video.srcObject) return;
      view.srcObject = video.srcObject;
      if (pausedRef.current) view.pause();
    };
    sync();
    for (const type of ["loadedmetadata", "resize", "emptied"]) video.addEventListener(type, sync);
    return () => {
      for (const type of ["loadedmetadata", "resize", "emptied"])
        video.removeEventListener(type, sync);
      view.srcObject = null;
    };
  }, [video]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (paused) view.pause();
    else if (view.srcObject) view.play().catch(() => {});
  }, [paused]);

  // シェーダーの videoUv と同じ切り抜きと寄りになるよう、映像の 4 隅が来る位置に video 要素を置く
  let placement: CSSProperties = { display: "none" };
  if (frame.width > 0 && size.width > 0 && size.height > 0) {
    const view = { zoom, center };
    const [ax, ay] = videoToView([0, 0], size, frame, view);
    const [bx, by] = videoToView([size.width, size.height], size, frame, view);
    placement = {
      left: Math.min(ax, bx),
      top: Math.min(ay, by),
      width: Math.abs(bx - ax),
      height: Math.abs(by - ay),
    };
  }
  const cyanotype = treatment === "cyanotype";
  const cell = Math.max(2, grain * 2);

  return (
    <div
      ref={frameRef}
      aria-hidden="true"
      className={`${className} isolate overflow-hidden motion-safe:animate-fade`}
    >
      <video
        ref={viewRef}
        muted
        playsInline
        autoPlay
        className="absolute max-w-none -scale-x-100 object-fill"
        style={{
          ...placement,
          // 明るさだけにしてコントラストを上げる(シェーダーの (l − 0.05) / 0.85 に近づける)
          filter: cyanotype ? "grayscale(1) contrast(1.3) brightness(1.05)" : undefined,
        }}
      />
      {cyanotype && (
        <>
          {/* 色味を地の青にし、明るい所は紙の白まで、暗い所は影の青までにする */}
          <div className="absolute inset-0 bg-field mix-blend-color" />
          <div className="absolute inset-0 bg-paper mix-blend-multiply" />
          <div className="absolute inset-0 bg-deep mix-blend-lighten" />
          {/* 網点の代わりに、影の青の細かい点を薄く重ねる */}
          <div
            className="absolute inset-0 opacity-30 mix-blend-multiply"
            style={{
              backgroundImage:
                "radial-gradient(circle, var(--color-deep) 0 30%, transparent calc(30% + 0.5px))",
              backgroundSize: `${cell}px ${cell}px`,
            }}
          />
          {/* 周辺を影の青に沈める */}
          <div
            className="absolute inset-0"
            style={{
              background:
                "radial-gradient(ellipse at center, transparent 45%, color-mix(in oklab, var(--color-deep) 55%, transparent) 100%)",
            }}
          />
        </>
      )}
    </div>
  );
}
