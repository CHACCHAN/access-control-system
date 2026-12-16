import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  type Color,
  type Mesh,
  type Object3D,
  Points,
  PointsMaterial,
  Vector3,
} from "three";

/*
 * モデルを入れ替えるときの粒。消えるモデルの体から粒が離れて舞い上がり(scatter)、
 * 次のモデルの体へ粒が集まってくる(gather)。
 *
 * 時間は、粒の段(半分の切り替え時間)に対する割合 u で表す。u = 1 でその段が終わる。
 * 粒がモデルから離れる・モデルに着く頃合いを、モデルが消える・現れる割合と合わせてあるので、
 * 体が粒にほどけて見える。
 */

export type BurstMode = "scatter" | "gather";

/** 消える側: 粒が離れ始める頃合いの範囲。最後の粒が離れたとき、モデルは消えきる */
const RELEASE_END = 0.85;
/** 消える側: 離れてから消えるまで */
const LIFE_MIN = 0.45;
const LIFE_MAX = 0.9;
/** 現れる側: 粒が見え始める頃合いの範囲 */
const APPEAR_END = 0.25;
/** 現れる側: 粒が体に着く頃合いの範囲。着き始めると、モデルが現れ始める */
const ARRIVE_START = 0.45;
/** 現れる側: 見え始めてから濃くなるまで・着いてから消えるまで */
const FADE = 0.12;

/** 消える側の、モデルの消え具合(0 で見えている、1 で消えた) */
export function scatterDissolve(u: number) {
  return clamp01(u / RELEASE_END);
}

/** 現れる側の、モデルの消え具合(1 で消えている、0 で現れた) */
export function gatherDissolve(u: number) {
  return 1 - clamp01((u - ARRIVE_START) / (1 - ARRIVE_START));
}

/** その段の粒が、すべて消える u */
export function burstEnd(mode: BurstMode) {
  return mode === "scatter" ? RELEASE_END + LIFE_MAX : 1 + FADE;
}

/** 粒 1 つの決まりごと。乱数から作り、あとは時間だけで位置と濃さが決まる */
export interface Grain {
  /** 体の上の点(ワールド座標) */
  anchor: [number, number, number];
  /** 消える側: 離れてからの速さ(身長 / 秒)。現れる側: 集まってくる元の位置へのずれ(身長) */
  drift: [number, number, number];
  /** 消える側: 離れる頃合い。現れる側: 見え始める頃合い */
  start: number;
  /** 消える側: 離れてから消えるまで。現れる側: 体に着く頃合い */
  end: number;
  /** 揺れ方をずらす値(0〜2π) */
  seed: number;
}

export function makeGrain(
  mode: BurstMode,
  anchor: [number, number, number],
  rng: () => number,
): Grain {
  const angle = rng() * Math.PI * 2;
  const seed = rng() * Math.PI * 2;
  if (mode === "scatter") {
    // 外へ散りながら、上へ舞い上がる
    const speed = 0.1 + rng() * 0.35;
    return {
      anchor,
      drift: [
        Math.cos(angle) * speed,
        Math.abs(Math.sin(angle)) * speed * 0.6 + 0.05,
        (rng() - 0.5) * 0.2,
      ],
      start: rng() * RELEASE_END,
      end: LIFE_MIN + rng() * (LIFE_MAX - LIFE_MIN),
      seed,
    };
  }
  // 体のまわり(少し上寄り)から集まる
  const radius = 0.25 + rng() * 0.45;
  return {
    anchor,
    drift: [Math.cos(angle) * radius, (Math.sin(angle) * 0.8 + 0.3) * radius, (rng() - 0.5) * 0.3],
    start: rng() * APPEAR_END,
    end: ARRIVE_START + rng() * (1 - ARRIVE_START),
    seed,
  };
}

/**
 * 粒の、その時の位置(ワールド座標)と濃さ(0〜1)。
 * seconds は段の長さ(秒)、height は身長(ワールド座標)
 */
export function grainAt(
  mode: BurstMode,
  grain: Grain,
  u: number,
  seconds: number,
  height: number,
): { x: number; y: number; z: number; alpha: number } {
  const [ax, ay, az] = grain.anchor;
  const [dx, dy, dz] = grain.drift;
  if (mode === "scatter") {
    const age = u - grain.start;
    if (age <= 0) return { x: ax, y: ay, z: az, alpha: 0 };
    const k = age / grain.end;
    if (k >= 1) return { x: ax, y: ay, z: az, alpha: 0 };
    const s = age * seconds;
    const sway = Math.sin(s * 3 + grain.seed) * 0.03 * k;
    return {
      x: ax + (dx * s + sway) * height,
      // 浮かび上がる(だんだん速く)
      y: ay + (dy * s + 0.25 * s * s) * height,
      z: az + dz * s * height,
      // しばらく明るいまま漂い、最後にすっと消える
      alpha: 1 - k * k,
    };
  }
  if (u <= grain.start) return { x: ax, y: ay, z: az, alpha: 0 };
  if (u >= grain.end + FADE) return { x: ax, y: ay, z: az, alpha: 0 };
  const k = clamp01((u - grain.start) / (grain.end - grain.start));
  const ease = k * k * (3 - 2 * k);
  const away = 1 - ease;
  const sway = Math.sin(u * seconds * 4 + grain.seed) * 0.04 * away;
  const alpha = u < grain.end ? Math.min(1, (u - grain.start) / FADE) : 1 - (u - grain.end) / FADE;
  return {
    x: ax + (dx * away + sway) * height,
    y: ay + dy * away * height,
    z: az + dz * away * height,
    alpha,
  };
}

/** root の下のメッシュの表面から count 個の点を選ぶ(いまの姿勢で。ワールド座標) */
export function sampleSurface(
  root: Object3D,
  count: number,
  rng: () => number,
): [number, number, number][] {
  root.updateMatrixWorld(true);
  const meshes: Mesh[] = [];
  root.traverse((object) => {
    const mesh = object as Mesh;
    if (mesh.isMesh && mesh.visible && mesh.geometry.getAttribute("position")) meshes.push(mesh);
  });
  const sizes = meshes.map((mesh) => mesh.geometry.getAttribute("position").count);
  const total = sizes.reduce((a, b) => a + b, 0);
  const points: [number, number, number][] = [];
  if (total === 0) return points;
  const v = new Vector3();
  for (let i = 0; i < count; i++) {
    // 頂点の多いメッシュほど多く選ぶ
    let pick = rng() * total;
    let m = 0;
    while (m < meshes.length - 1 && pick >= (sizes[m] ?? 0)) pick -= sizes[m++] ?? 0;
    const mesh = meshes[m];
    const size = sizes[m] ?? 0;
    if (!mesh || size === 0) continue;
    // 骨で動かしたメッシュは、骨の行列をかけた位置が返る
    mesh.getVertexPosition(Math.min(size - 1, Math.floor(rng() * size)), v);
    mesh.localToWorld(v);
    points.push([v.x, v.y, v.z]);
  }
  return points;
}

/** 粒の丸い形。中心が濃く、ふちへ向かって消える */
export function grainTexture() {
  const size = 32;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) {
    const gradient = context.createRadialGradient(
      size / 2,
      size / 2,
      0,
      size / 2,
      size / 2,
      size / 2,
    );
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.4, "rgba(255,255,255,0.8)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }
  return new CanvasTexture(canvas);
}

export interface BurstSetup {
  mode: BurstMode;
  /** 体の上の点(ワールド座標) */
  anchors: [number, number, number][];
  /** 段の長さ(秒) */
  seconds: number;
  /** 身長(ワールド座標) */
  height: number;
  color: Color;
  /** 粒 1 つの大きさ(ワールド座標) */
  size: number;
  /** 大きさをワールド座標から PointsMaterial の値へ直す倍率(カメラまでの距離の 2 倍) */
  sizeScale: number;
  texture: CanvasTexture;
  rng: () => number;
}

/** 一度の粒の群れ。舞台に足し、毎コマ step で進め、false が返ったら dispose する */
export class ParticleBurst {
  readonly points: Points<BufferGeometry, PointsMaterial>;
  private readonly grains: Grain[];
  private readonly position: BufferAttribute;
  private readonly color: BufferAttribute;
  private elapsed = 0;

  constructor(private readonly setup: BurstSetup) {
    this.grains = setup.anchors.map((anchor) => makeGrain(setup.mode, anchor, setup.rng));
    const n = this.grains.length;
    this.position = new BufferAttribute(new Float32Array(n * 3), 3);
    // 色は material に持たせ、頂点の色は濃さ(4 つ目)だけを使う
    this.color = new BufferAttribute(new Float32Array(n * 4).fill(1), 4);
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", this.position);
    geometry.setAttribute("color", this.color);
    this.points = new Points(
      geometry,
      new PointsMaterial({
        color: setup.color,
        map: setup.texture,
        size: setup.size * setup.sizeScale,
        sizeAttenuation: true,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.step(0);
  }

  /** 時間を進める。粒がすべて消えたら false */
  step(dt: number) {
    const { mode, seconds, height } = this.setup;
    this.elapsed += dt;
    const u = this.elapsed / Math.max(0.01, seconds);
    for (const [i, grain] of this.grains.entries()) {
      const p = grainAt(mode, grain, u, seconds, height);
      this.position.setXYZ(i, p.x, p.y, p.z);
      this.color.setW(i, p.alpha);
    }
    this.position.needsUpdate = true;
    this.color.needsUpdate = true;
    return u < burstEnd(mode);
  }

  dispose() {
    this.points.removeFromParent();
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}

function clamp01(v: number) {
  return Math.min(1, Math.max(0, v));
}
