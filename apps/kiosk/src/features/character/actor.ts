import type { VRM, VRMHumanBoneName } from "@pixiv/three-vrm";
import {
  Box3,
  Euler,
  Group,
  type Material,
  type Mesh,
  type Object3D,
  Quaternion,
  type SkinnedMesh,
  Vector3,
} from "three";
import { applyClip, type GestureClip } from "./motion";
import {
  computePose,
  crouchPose,
  flailPose,
  mixPose,
  overlayPose,
  type Pose,
  STRIDE_PER_CYCLE,
} from "./pose";

/**
 * 舞台に立つキャラクタ 1 体。VRM を包み、毎コマ体の動きとまばたきを付ける。
 * 位置・向き・大きさは root に付ける(VRM の中には触らない)。
 */

export interface ActorFrame {
  dt: number;
  time: number;
  /** この間に歩いた距離(ワールド座標) */
  moved: number;
  /** 歩く勢い(0〜1) */
  pace: number;
  /** 足もとの位置 */
  x: number;
  y: number;
  /** 体の向き(縦の軸のまわり。正面が 0) */
  yaw: number;
  /** 画面の面の中での傾き(反時計回りが正) */
  roll: number;
  /** 手足をばたつかせる強さ(0〜1)。急に変わっても、なめらかに追いかける */
  flail: number;
  /** ばたつく速さの倍率 */
  flailRate: number;
  /** 膝を曲げて衝撃を受ける深さ(0〜1) */
  crouch: number;
  /** 立ち姿に重ねるしぐさと、その割合(0〜1) */
  gesture: Pose | null;
  gestureWeight: number;
  /** VRMA のしぐさ(あれば gesture の代わりに、gestureWeight の割合で重ねる)と、その何秒目か */
  clip: GestureClip | null;
  clipTime: number;
  /** 首を回す向き(体に対して。左右は正で体の左 = 正面から見て右、上下は正で上。ラジアン) */
  lookYaw: number;
  lookPitch: number;
  /** 口を開けるか(声に合わせる)。ばたついている間は使わない */
  mouth: boolean;
}

export interface BlinkTiming {
  minSeconds: number;
  maxSeconds: number;
}

/** まぶたを閉じている時間(秒) */
const BLINK_SECONDS = 0.13;
/** 歩く姿と立ち姿を混ぜる割合が追いつく速さ */
const WALK_BLEND_RATE = 6;
/** 首を回すぶんのうち、首の付け根(neck)が受け持つ割合。残りは頭(head) */
const NECK_SHARE = 0.4;
/** ばたつき始めるときと、やめるときの速さ */
const FLAIL_BLEND_RATE = 10;
/** ばたついている間、目を開ける間隔(秒)と、開けている時間(秒) */
const SQUEEZE_CYCLE = 0.9;
const SQUEEZE_OPEN = 0.12;
/** ばたついている間、口を開け閉めする回数(回 / 秒) */
const CHOMP_RATE = 5;

const euler = new Euler();
const quat = new Quaternion();

/** 体を粒にほどいて消す割合と、粒の大きさ(画素)。VRM ごとに 1 組を、すべての材質で共有する */
interface DissolveUniforms {
  acsDissolve: { value: number };
  acsGrain: { value: number };
}
const dissolveUniforms = new WeakMap<VRM, DissolveUniforms>();
const patchedMaterials = new WeakSet<Material>();

export class CharacterActor {
  readonly root = new Group();
  /** T ポーズで測った、足もとから頭のてっぺんまでの高さ(モデルの単位) */
  readonly height: number;
  /** 脚の付け根から足首まで(モデルの単位) */
  readonly legLength: number;
  private readonly hipsRestY: number;
  private readonly hips: Object3D | null;
  private phase = 0;
  private walkBlend = 0;
  private flailBlend = 0;
  private flailClock = 0;
  private blinkIn: number;
  private blinkLeft = 0;
  private scale = 1;
  private readonly dissolve: DissolveUniforms;
  armDown = (72 * Math.PI) / 180;
  blink: BlinkTiming = { minSeconds: 2, maxSeconds: 6 };

  constructor(readonly vrm: VRM) {
    this.root.add(vrm.scene);
    this.height = measureHeight(vrm);
    this.hips = vrm.humanoid.getNormalizedBoneNode("hips");
    this.hipsRestY = this.hips?.position.y ?? 0;
    this.legLength = measureLeg(vrm, this.height);
    this.blinkIn = this.nextBlink();
    this.dissolve = patchDissolve(vrm);
    this.setDissolve(0);
  }

  /**
   * 体を粒にほどいて消す割合(0 で見えていて、1 で消えた)と、粒の大きさ(画素)。
   * 画面に止まった細かい網目で、消す粒を決める(切り替えの間は立ち止まっているので、網目は動かない)
   */
  setDissolve(amount: number, grain = 2) {
    this.dissolve.acsDissolve.value = Math.min(1, Math.max(0, amount));
    this.dissolve.acsGrain.value = Math.max(1, grain);
    this.root.visible = amount < 1;
  }

  /** 足もとから腰(脚の付け根)までの高さ(ワールド座標)。線に腰かけるときに使う */
  get hipHeight() {
    return this.hipsRestY * this.scale;
  }

  /** 画面での身長(ワールド座標)に合わせて大きさを決める */
  setHeight(worldHeight: number) {
    this.scale = worldHeight / this.height;
    this.root.scale.setScalar(this.scale);
  }

  update(frame: ActorFrame) {
    const { dt, time, moved, pace } = frame;
    this.root.position.set(frame.x, frame.y, 0);
    // 先に縦の軸で向きを変えてから、画面の面の中で傾ける
    this.root.rotation.set(0, frame.yaw, frame.roll, "ZYX");

    // 歩いた距離ぶんだけ足を運ぶ(足が床を滑って見えないように)
    const stride = this.legLength * this.scale * STRIDE_PER_CYCLE;
    if (stride > 0) this.phase = (this.phase + (moved / stride) * Math.PI * 2) % (Math.PI * 2);
    this.walkBlend += (pace - this.walkBlend) * (1 - Math.exp(-dt * WALK_BLEND_RATE));
    // 立ち止まるときは、脚がそろう位置(位相 0 か π)へ寄せてから止める
    if (pace === 0 && this.walkBlend < 0.5) {
      const settle = Math.round(this.phase / Math.PI) * Math.PI;
      this.phase += (settle - this.phase) * (1 - Math.exp(-dt * 8));
    }

    this.flailBlend += (frame.flail - this.flailBlend) * (1 - Math.exp(-dt * FLAIL_BLEND_RATE));
    if (this.flailBlend > 0.01) this.flailClock += dt * frame.flailRate;

    let pose = computePose({
      time,
      phase: this.phase,
      walk: Math.min(1, this.walkBlend),
      armDown: this.armDown,
    });
    if (frame.crouch > 0) {
      // 腰の下がり方は膝の角度に比例しないので、深さは crouchPose に任せ、
      // 浅いときだけ立ち姿(呼吸のゆらぎ)へ混ぜ戻す
      const crouch = crouchPose(frame.crouch, this.armDown);
      pose = mixPose(pose, crouch, Math.min(1, frame.crouch * 4));
    }
    if (frame.gesture && frame.gestureWeight > 0) {
      pose = overlayPose(pose, frame.gesture, frame.gestureWeight);
    }
    if (this.flailBlend > 0.01) {
      pose = mixPose(pose, flailPose(this.flailClock, this.armDown), this.flailBlend);
    }
    // 前に立った人へ顔を向ける(ばたついている間は向けない)。上を向くのは X が負
    const look = 1 - this.flailBlend;
    if (look > 0.01 && (frame.lookYaw !== 0 || frame.lookPitch !== 0)) {
      const add = (name: "neck" | "head", share: number) => {
        const [x, y, z] = pose.bones[name] ?? [0, 0, 0];
        pose.bones[name] = [
          x - frame.lookPitch * share * look,
          y + frame.lookYaw * share * look,
          z,
        ];
      };
      pose = { ...pose, bones: { ...pose.bones } };
      add("neck", NECK_SHARE);
      add("head", 1 - NECK_SHARE);
    }
    for (const [name, angles] of Object.entries(pose.bones)) {
      const node = this.vrm.humanoid.getNormalizedBoneNode(name as VRMHumanBoneName);
      if (!node) continue;
      node.quaternion.copy(quat.setFromEuler(euler.set(angles[0], angles[1], angles[2])));
    }
    if (this.hips) this.hips.position.y = this.hipsRestY + pose.hipsDrop * this.legLength;
    // VRMA のしぐさは骨の向き(四元数)で重ねる(ばたついている間は重ねない)
    if (frame.clip) {
      applyClip(
        frame.clip,
        this.vrm.humanoid,
        frame.clipTime,
        frame.gestureWeight * (1 - this.flailBlend),
      );
    }

    this.updateFace(dt, frame.mouth);
    this.vrm.update(dt);
  }

  /** 舞台から外す。VRM そのものは捨てない(また使うときのため) */
  detach() {
    this.root.removeFromParent();
    this.root.remove(this.vrm.scene);
  }

  private nextBlink() {
    const { minSeconds, maxSeconds } = this.blink;
    const lo = Math.min(minSeconds, maxSeconds);
    const hi = Math.max(minSeconds, maxSeconds);
    return lo + Math.random() * (hi - lo);
  }

  /** 目と口。ばたついている間は目をぎゅっとつぶり、口をぱくぱくさせる */
  private updateFace(dt: number, mouth: boolean) {
    const expressions = this.vrm.expressionManager;
    if (!expressions) return;
    if (this.flailBlend > 0.4) {
      const t = this.flailClock;
      expressions.setValue("blink", t % SQUEEZE_CYCLE < SQUEEZE_OPEN ? 0 : 1);
      expressions.setValue("aa", Math.sin(t * Math.PI * 2 * CHOMP_RATE) > 0 ? 1 : 0);
      return;
    }
    expressions.setValue("aa", mouth ? 1 : 0);
    if (this.blinkLeft > 0) {
      this.blinkLeft -= dt;
      if (this.blinkLeft <= 0) this.blinkIn = this.nextBlink();
    } else {
      this.blinkIn -= dt;
      if (this.blinkIn <= 0) this.blinkLeft = BLINK_SECONDS;
    }
    expressions.setValue("blink", this.blinkLeft > 0 ? 1 : 0);
  }
}

/**
 * VRM のすべての材質の、色を塗る処理の始めに「網目の値が消す割合より小さければ塗らない」を足す。
 * 同じ VRM を何度出しても、足すのは一度だけ(足した処理は、VRM ごとの uniform を見る)
 */
function patchDissolve(vrm: VRM): DissolveUniforms {
  let uniforms = dissolveUniforms.get(vrm);
  if (!uniforms) {
    uniforms = { acsDissolve: { value: 0 }, acsGrain: { value: 2 } };
    dissolveUniforms.set(vrm, uniforms);
  }
  const shared = uniforms;
  vrm.scene.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      if (patchedMaterials.has(material)) continue;
      patchedMaterials.add(material);
      // MToon は自分でも onBeforeCompile と customProgramCacheKey を使うので、前のものを呼んでから足す
      const before = material.onBeforeCompile.bind(material);
      const key = material.customProgramCacheKey.bind(material);
      material.onBeforeCompile = (shader, renderer) => {
        before(shader, renderer);
        shader.uniforms.acsDissolve = shared.acsDissolve;
        shader.uniforms.acsGrain = shared.acsGrain;
        shader.fragmentShader = shader.fragmentShader.replace(
          "void main() {",
          `uniform float acsDissolve;
uniform float acsGrain;
float acsHash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
void main() {
  if (acsDissolve > 0.0 && acsHash(floor(gl_FragCoord.xy / acsGrain)) < acsDissolve) discard;`,
        );
      };
      material.customProgramCacheKey = () => `${key()}|acs-dissolve`;
      material.needsUpdate = true;
    }
  });
  return shared;
}

/**
 * T ポーズに戻して、足もとから頭のてっぺんまでの高さを測る。
 * 骨で動かすメッシュの枠は骨の行列から計算されるので、先に骨を T ポーズで計算し直す
 * (まだ一度も描いていないと行列が空で、枠が 1 点につぶれる)。
 * 測った値がおかしければ、頭の骨の高さから見積もる
 */
function measureHeight(vrm: VRM) {
  vrm.humanoid.resetNormalizedPose();
  vrm.humanoid.update();
  vrm.scene.updateMatrixWorld(true);
  vrm.scene.traverse((object) => {
    if ((object as SkinnedMesh).isSkinnedMesh) {
      const mesh = object as SkinnedMesh;
      mesh.skeleton.update();
      // 前に動かしたときの枠が残っていれば、T ポーズで測り直す
      mesh.computeBoundingBox();
    }
  });
  const box = new Box3().setFromObject(vrm.scene);
  const measured = box.max.y - Math.min(0, box.min.y);
  const head = vrm.humanoid.getNormalizedBoneNode("head")?.getWorldPosition(new Vector3()).y;
  if (!head || head <= 0) return Number.isFinite(measured) && measured > 0 ? measured : 1.6;
  // 頭のてっぺんは頭の骨より上にある。頭の大きいモデル(ちびキャラ)では、頭の骨の高さの
  // 2 倍近くになる。それより大きく外れたら、枠の計算を信じず頭の骨の高さから見積もる
  const plausible = Number.isFinite(measured) && measured > head && measured < head * 2.5;
  return plausible ? measured : head * 1.12;
}

/** 脚の長さを骨の位置から測る。骨がなければ身長のおよそ半分とみなす */
function measureLeg(vrm: VRM, height: number) {
  const upper = vrm.humanoid.getNormalizedBoneNode("leftUpperLeg");
  const foot = vrm.humanoid.getNormalizedBoneNode("leftFoot");
  if (!upper || !foot) return height * 0.47;
  const a = upper.getWorldPosition(new Vector3());
  const b = foot.getWorldPosition(new Vector3());
  return Math.max(height * 0.1, a.distanceTo(b));
}
