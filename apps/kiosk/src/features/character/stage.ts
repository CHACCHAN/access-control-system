import { type AttendanceStatus, type CharacterScene, pickCharacterModel } from "@acs/contracts";
import { type VRM, VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";
import type { VRMAnimation } from "@pixiv/three-vrm-animation";
import {
  CanvasTexture,
  Color,
  DirectionalLight,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  Scene,
  type SkinnedMesh,
  SRGBColorSpace,
  type Texture,
  Vector2,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { CharacterActor } from "./actor";
import {
  type BrainConfig,
  type BrainState,
  createBrain,
  haltBrain,
  pickTarget,
  resumeBrain,
  stepBrain,
} from "./brain";
import { CyanotypePass } from "./cyanotypePass";
import {
  type Director,
  direct,
  type GestureDuration,
  holdsStill,
  IDLE_DIRECTOR,
  stepDirector,
} from "./director";
import { type GestureName, gestureSpec, gestureWeight } from "./gestures";
import {
  type Body,
  type BodyConfig,
  grabBody,
  hasRecovered,
  leapBody,
  releaseBody,
  stepFlying,
  stepHeld,
  stepLanded,
  type Vec2,
  viewBody,
} from "./hold";
import { type HomeHalf, type HomePlacement, homeArea, homePlacement, type Rect } from "./home";
import { type FaceSpot, lookAngles, mouthOpen } from "./look";
import { bindClip, createVrmaLoader, type GestureClip, loadVrma } from "./motion";
import type { CharacterCue, CharacterModel, StageOptions, VoiceProbe } from "./options";
import {
  type BurstMode,
  gatherDissolve,
  grainTexture,
  ParticleBurst,
  sampleSurface,
  scatterDissolve,
} from "./particles";
import { mixPose as mixPoses, type Pose } from "./pose";
import {
  climbPose,
  leapPose,
  planVisit,
  type Span,
  type Spots,
  sitFeetY,
  sitPose,
  visitWeight,
  watchPose,
} from "./visit";

/*
 * キャラクタを描く舞台。画面全体を覆う透明な canvas に、Three.js で VRM を描く。
 *
 * ワールド座標は、画面の高さを 1 とし、画面の中心を原点にとる(上が +Y、右が +X)。
 * キャラクタは z = 0 の面の上を歩き、カメラはその面がちょうど画面いっぱいに映る所から見る。
 * だから、画面の割合で決めた設定(足もとの高さ・歩く範囲・身長)をそのまま座標にできる。
 */

/** 歩く範囲の端から、体の中心までの余白(身長に対する割合) */
const EDGE_MARGIN = 0.18;
/** 足もとから重心までの高さ(身長に対する割合) */
const COM_RATIO = 0.52;
/** 押した所が重心からこれより遠ければ(身長に対する割合)、体に当たったか細かく調べない */
const HIT_RADIUS = 0.75;
/** 足もとから頭(目)までの高さ(身長に対する割合)。顔を向ける向きの計算に使う */
const EYE_RATIO = 0.92;
/** 首の向きが、向けたい向きへ追いつく速さ(1 / 秒) */
const LOOK_RATE = 5;
/** 体の向きが正面からこの角度(ラジアン)以内になったら、しぐさを始める */
const READY_YAW = 0.3;
/** 離したあと、下の画面に届く click を止めておく時間(ミリ秒) */
const CLICK_GUARD_MS = 400;
/** 切り替えのルール(時間帯・交代)を見直す間隔(ミリ秒) */
const MODEL_CHECK_MS = 1000;
/** 入れ替えの粒 1 つの大きさ(身長に対する割合) */
const GRAIN_RATIO = 0.018;
/** 体を粒にほどくときの網目の大きさ(CSS ピクセル) */
const DISSOLVE_GRAIN = 2;
/** 歩いて出入りするとき、画面の端からどれだけ外まで歩くか(身長に対する割合) */
const EXIT_MARGIN = 0.6;
/** カメラの映像を眺めるときの体の向き。真後ろから、この角度だけこちらへ戻す(顔が少し見えるように) */
const WATCH_TURN_BACK = 0.55;
/** 寄り道の姿へ移る・抜ける秒数 */
const VISIT_BLEND = 0.6;
/** 寄り道をやめたとき、寄り道の姿を抜くのにかける秒数 */
const VISIT_FADE = 0.4;
/** 線より上の端・下の端にこれだけ(CSS ピクセル)近い見出しの線は、見えていないとみなす */
const LEDGE_MARGIN = 4;
const DEG = Math.PI / 180;

/** いま描いている体の足もと・傾き・向き */
interface View {
  x: number;
  y: number;
  roll: number;
  yaw: number;
}

/** 読み込み終えて、入れ替えを待っているモデル */
interface Incoming {
  model: CharacterModel;
  vrm: VRM;
}

/** モデルを入れ替えている途中 */
type Swap =
  /**
   * 粒にほどけて消え(out)、粒が集まって次のモデルになる(in)。sampled は粒を出したか。
   * relocate なら、消えきったときに定位置へ移る(定位置から戻る)
   */
  | {
      effect: "particles";
      phase: "out" | "in";
      elapsed: number;
      sampled: boolean;
      relocate?: boolean;
    }
  /** 画面の外(exitX)へ歩いて出る。遠いときは speed まで急ぐ */
  | { effect: "walk"; phase: "out"; exitX: number; speed: number }
  /** 次のモデルが、画面の外から歩く範囲の中へ入ってくる */
  | { effect: "walk"; phase: "in" };

/** 掴んでいる指 */
interface Grip {
  pointerId: number;
  /** 掴む前の、ページのカーソルの形(離したら戻す) */
  cursor: string;
}

/** 体を押している指(まだ掴んでいない)。すぐ離せば「押した」、動かすか押し続ければ掴む */
interface Press {
  pointerId: number;
  /** 押した所(画面の位置と、ワールド座標)。掴むときは、ここからぶら下げる */
  clientX: number;
  clientY: number;
  point: Vec2;
  /** いまの指の位置(画面の位置) */
  lastX: number;
  lastY: number;
  /** 押した時刻(performance.now) */
  at: number;
}

/**
 * 画面の中への寄り道(visit.ts)。approach の間は歩く段取りで行き先まで歩く。
 * 登る寄り道は、よじ登っている間(climb)と腰かけている間(sit)、床を離れて舞台が直に動かす
 */
type Visit =
  | { kind: "watch"; phase: "approach"; x: number; seconds: number }
  | { kind: "watch"; phase: "stay"; x: number; yaw: number; elapsed: number; left: number }
  | { kind: "climb"; phase: "approach"; x: number; ledge: Element; seconds: number }
  | {
      kind: "climb";
      phase: "climb";
      x: number;
      ledge: Element;
      seconds: number;
      /** 足もとの高さ・体の向き・登り始めてからの秒数・登った高さ(身長に対する割合) */
      y: number;
      yaw: number;
      elapsed: number;
      climbed: number;
    }
  | {
      kind: "climb";
      phase: "sit";
      x: number;
      ledge: Element;
      y: number;
      yaw: number;
      climbed: number;
      elapsed: number;
      left: number;
    };

/** 立ち姿に重ねる寄り道の姿と、その割合 */
interface Overlay {
  pose: Pose;
  weight: number;
}

/** 体を押してすぐ離したときに呼ぶ。model はいま出ているモデルの ID */
export type PokeListener = (model: string) => void;

export class CharacterStage {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(20, 1, 0.01, 100);
  private readonly key = new DirectionalLight(0xffffff, 1);
  private readonly shadow: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly cyanotype = new CyanotypePass();
  private readonly loader = new GLTFLoader();
  private readonly environment: Texture;
  private readonly resizeObserver: ResizeObserver;
  private readonly raycaster = new Raycaster();
  /** 読み込んだ(読み込み中の)VRM。URL ごとに 1 つ */
  private readonly vrms = new Map<string, Promise<VRM>>();
  private readonly vrmaLoader = createVrmaLoader();
  /** 読みにいった VRMA の URL と、読み終えたしぐさ */
  private readonly vrmaRequested = new Set<string>();
  private readonly vrmas = new Map<string, VRMAnimation>();
  /** VRMA のしぐさを、いまの役者の骨に合わせたもの(役者が替わったら作り直す) */
  private clips = new Map<string, GestureClip>();
  private options: StageOptions | null = null;
  private actor: CharacterActor | null = null;
  /** いま出しているモデル(役者のモデル) */
  private shown: CharacterModel | null = null;
  /** 切り替えのルールで選んだ、出したいモデルの印(読み込み中を含む) */
  private wantedKey: string | null = null;
  /** 読み込み終えて、入れ替えを待っているモデル */
  private incoming: Incoming | null = null;
  private swap: Swap | null = null;
  private bursts: ParticleBurst[] = [];
  private readonly grainMap = grainTexture();
  private readonly modelTimer: number;
  /** 状態を選んだ場面。この時刻(performance.now)を過ぎ、声も止んだら終わる */
  private statusScene: { status: AttendanceStatus; until: number } | null = null;
  /** 本人確認の画面を出しているか */
  private attention = false;
  /** ルールの代わりに出すモデルの ID(設定画面のプレビューで選んだもの)。null ならルールどおり */
  private forcedModel: string | null = null;
  private brain: BrainState | null = null;
  /** 掴まれている・飛んでいる・着地した体。歩いているときは null */
  private body: Body | null = null;
  private view: View | null = null;
  private grip: Grip | null = null;
  private press: Press | null = null;
  /** 最後に「押した」に反応した時刻(performance.now) */
  private lastPokeAt = Number.NEGATIVE_INFINITY;
  private pokeListener: PokeListener | null = null;
  /** キオスクの画面の部品へ寄り道するか(設定画面のプレビューではしない) */
  private liveInUi = false;
  private visit: Visit | null = null;
  /** このコマに重ねる寄り道の姿 */
  private overlay: Overlay | null = null;
  /** 寄り道をやめたあと、抜いていく寄り道の姿 */
  private fade: Overlay | null = null;
  /** 定位置へ行きたいか(本人確認の画面・メンバーの操作の画面を出している) */
  private homeWanted = false;
  /** 定位置にいるか(粒で消えきったときに切り替わる) */
  private atHome = false;
  /** 定位置の場所と身長(ワールド座標)。測れなければ null */
  private home: HomePlacement | null = null;
  /** canvas の濃さ(定位置では薄くする)と、canvas に書いた値 */
  private opacity = 1;
  private writtenOpacity = "";
  /** 指の位置(ワールド座標) */
  private pivot: Vec2 = { x: 0, y: 0 };
  /** 次のコマで離す。値は離したときの勢いにかける倍率 */
  private releaseWith: number | null = null;
  private grabbable = true;
  /** 反応の段取り(しぐさ・立ち止まる) */
  private director: Director = IDLE_DIRECTOR;
  /** 段取りに合わせて、歩く段取りを立ち止まらせているか */
  private halted = false;
  /** 前に立った人の顔(映像の中の位置)。いなければ null */
  private gaze: FaceSpot | null = null;
  /** いまの首の向き(体に対して) */
  private look = { yaw: 0, pitch: 0 };
  private mouth = false;
  /** 読み上げの声を調べる口 */
  private voice: VoiceProbe = { voiceLevel: () => 0, speaking: () => false };
  private pixelRatio = 1;
  private paused = false;
  private disposed = false;
  private frame = 0;
  private lastDraw = 0;
  private clock = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = SRGBColorSpace;
    // 写真から作った肌や服の色を変えすぎないよう、色相を保つトーンマッピングにする
    this.renderer.toneMapping = NeutralToneMapping;

    // 部屋の中のような、やわらかい周りの光
    const pmrem = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environment = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    pmrem.dispose();
    this.scene.environment = this.environment;

    this.key.position.set(0.8, 1.6, 2.4);
    this.scene.add(this.key, this.key.target);

    this.shadow = new Mesh(
      new PlaneGeometry(1, 1),
      new MeshBasicMaterial({
        map: shadowTexture(),
        color: 0x000000,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.renderOrder = -1;
    this.shadow.visible = false;
    this.scene.add(this.shadow);

    this.loader.register((parser) => new VRMLoaderPlugin(parser));
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
    // canvas は押しても下に届くよう pointer-events: none なので、ページ全体で受けて体に当たったか調べる。
    // 画面の部品より先に受け、体を押したときは部品に届かないようにする
    window.addEventListener("pointerdown", this.onPointerDown, { capture: true });
    // 時間帯や交代でモデルが変わるので、時々ルールを見直す
    this.modelTimer = window.setInterval(() => this.refreshModel(), MODEL_CHECK_MS);
  }

  configure(options: StageOptions) {
    const previous = this.options;
    this.options = options;
    this.renderer.toneMappingExposure = options.exposure;
    this.scene.environmentIntensity = options.environmentLight;
    this.key.intensity = options.keyLight;
    this.shadow.material.opacity = options.shadowOpacity;
    if (previous?.renderScale !== options.renderScale) this.resize();
    this.updateCamera();
    this.cyanotype.configure(
      options.palette,
      options.grainSize * this.pixelRatio,
      options.exposure,
    );
    this.applyModel();
    this.refreshModel();
    this.loadGestureFiles(options);
    if (!options.motion) {
      this.cancelHold();
      this.finishSwap();
    } else if (!options.grab) this.drop();
    this.restart();
  }

  /** 画面を消している間などに止める。false に戻すと続きから動く */
  setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) this.drop();
    this.restart();
  }

  /** 本人確認の画面を出しているか。出たら立ち止まってこちらを向き、しぐさをする */
  setAttention(on: boolean) {
    this.attention = on;
    // 次の人の本人確認が始まったら、前の人が選んだ状態の場面は終わり
    if (on) this.statusScene = null;
    this.refreshModel();
    this.director = direct(this.director, {
      type: "attention",
      on,
      gesture: this.options?.confirmGesture ?? "none",
    });
  }

  /** 出来事を知らせる(状態が変わった、しぐさを試すなど) */
  cue(cue: CharacterCue) {
    if ("status" in cue) {
      const seconds = this.options?.statusSceneSeconds ?? 0;
      this.statusScene = { status: cue.status, until: performance.now() + seconds * 1000 };
      this.refreshModel();
    }
    const name = "status" in cue ? this.options?.statusGestures[cue.status] : cue.gesture;
    if (name) this.director = direct(this.director, { type: "gesture", name });
  }

  /** 前に立った人の顔の位置(映像の中。鏡に映した向き)。いなければ null */
  setGaze(face: FaceSpot | null) {
    this.gaze = face;
  }

  /** 読み上げの声を調べる口。口の動きと、状態を選んだあとのモデルを出しておく長さに使う */
  setVoice(probe: VoiceProbe) {
    this.voice = probe;
  }

  /** ルールの代わりに出すモデルの ID(設定画面のプレビュー)。null ならルールどおりに選ぶ */
  setForcedModel(id: string | null) {
    this.forcedModel = id;
    this.refreshModel();
  }

  /** 掴めるかどうか(本人確認の画面などでは掴めなくする)。掴めなくなったら、その場で離す */
  setGrabbable(grabbable: boolean) {
    this.grabbable = grabbable;
    if (!grabbable) {
      this.endPress();
      this.drop();
    }
  }

  /**
   * 定位置へ行くか(本人確認の画面・メンバーの操作の画面を出している間)。場所は、画面の部品の印
   * (data-character-home)から測る。印がなければ行かない
   */
  setHome(on: boolean) {
    this.homeWanted = on;
    this.restart();
  }

  /** キオスクの画面の部品(カメラの映像・名前の一覧)へ寄り道するか */
  setLiveInUi(on: boolean) {
    this.liveInUi = on;
  }

  /** 体を押してすぐ離したときに呼ぶ関数(ひとことを読むなど) */
  setPokeListener(listener: PokeListener | null) {
    this.pokeListener = listener;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    window.clearInterval(this.modelTimer);
    window.removeEventListener("pointerdown", this.onPointerDown, { capture: true });
    this.endPress();
    this.endGrip();
    this.resizeObserver.disconnect();
    this.actor?.detach();
    this.actor = null;
    for (const pending of this.vrms.values()) {
      pending.then((vrm) => VRMUtils.deepDispose(vrm.scene)).catch(() => {});
    }
    this.vrms.clear();
    this.clearBursts();
    this.grainMap.dispose();
    this.environment.dispose();
    this.cyanotype.dispose();
    this.shadow.geometry.dispose();
    this.shadow.material.map?.dispose();
    this.shadow.material.dispose();
    this.renderer.dispose();
  }

  // ---- モデル ----

  private load(url: string): Promise<VRM> {
    const cached = this.vrms.get(url);
    if (cached) return cached;
    const pending = this.loader.loadAsync(url).then((gltf) => {
      const vrm = gltf.userData.vrm as VRM | undefined;
      if (!vrm) throw new Error("VRM ではありません");
      VRMUtils.removeUnnecessaryVertices(gltf.scene);
      VRMUtils.combineSkeletons(gltf.scene);
      // VRM 0.x は後ろを向いているので、1.0 と同じく前(+Z)を向かせる
      VRMUtils.rotateVRM0(vrm);
      // 骨で動かすと元の大きさの枠から出るので、見えなくなる判定はしない
      vrm.scene.traverse((object) => {
        object.frustumCulled = false;
      });
      return vrm;
    });
    // 読み込めなかったら覚えず、次はまた読みにいく
    pending.catch(() => this.vrms.delete(url));
    this.vrms.set(url, pending);
    return pending;
  }

  /** いまの場面。状態を選んだ直後(声が鳴っている間も)・本人確認の画面・ふだん */
  private currentScene(): CharacterScene {
    const status = this.statusScene;
    if (status) {
      if (performance.now() < status.until || this.voice.speaking()) return status.status;
      this.statusScene = null;
    }
    return this.attention ? "confirm" : "idle";
  }

  /** 切り替えのルールで出すモデルを選ぶ。いま出しているものと違えば読み込み、入れ替えを待たせる */
  private refreshModel() {
    const { options } = this;
    if (!options || this.disposed) return;
    const forced = this.forcedModel
      ? options.models.find((m) => m.id === this.forcedModel)
      : undefined;
    const model = forced ?? pickCharacterModel(options, this.currentScene(), new Date());
    const key = model ? modelKey(model) : null;
    if (key === this.wantedKey) return;
    this.wantedKey = key;
    this.incoming = null;
    if (!model) {
      this.removeActor();
      return;
    }
    // 入れ替えの途中で元のモデルに戻った(粒で消えかけていれば、同じモデルがまた現れる)
    if (this.shown && key === modelKey(this.shown)) return;
    const { url } = model;
    this.load(url).then(
      (vrm) => {
        // 待っている間に別のモデルに変わったか、舞台を片付けた
        if (this.disposed || this.wantedKey !== key) return;
        this.incoming = { model, vrm };
        this.restart();
      },
      (error) => console.warn(`[character] モデルを読み込めませんでした: ${url}`, error),
    );
  }

  /** いま出しているモデルの設定。設定が書き換わっていれば新しい値 */
  private model(): CharacterModel | null {
    const { shown, options } = this;
    if (!shown) return null;
    return options?.models.find((m) => m.id === shown.id && m.url === shown.url) ?? shown;
  }

  /** 役者を入れ替える。立っている場所と向きは、歩く段取りが覚えているのでそのまま */
  private placeActor(next: Incoming) {
    this.actor?.detach();
    this.actor = new CharacterActor(next.vrm);
    this.scene.add(this.actor.root);
    this.clips = new Map();
    this.shown = next.model;
    if (this.incoming === next) this.incoming = null;
    this.endVisit(false);
    this.applyModel();
  }

  private removeActor() {
    this.actor?.detach();
    this.actor = null;
    this.shown = null;
    this.incoming = null;
    this.swap = null;
    this.clearBursts();
    this.shadow.visible = false;
    this.restart();
  }

  /** 読み込み終えたモデルがあれば、入れ替えを始める。掴まれている間と、しぐさの途中は待つ */
  private startSwap(options: StageOptions) {
    const next = this.incoming;
    if (!next || this.swap) return;
    const model = this.model();
    const brain = this.brain;
    if (!this.actor || !model || !options.motion) {
      this.placeActor(next);
      return;
    }
    // 掴まれている・しぐさの途中・線に登っている間は待つ(登っていたら飛び降りてくる)
    if (this.body || this.director.playing || this.offFloor()) return;
    // 定位置では歩いて出入りできないので、粒で入れ替える
    const effect = this.atHome && options.swapEffect === "walk" ? "particles" : options.swapEffect;
    if (effect === "particles") {
      this.swap = { effect: "particles", phase: "out", elapsed: 0, sampled: false };
    } else if (effect === "walk" && brain) {
      // 近い方の端から出る。決めた時間で出られるよう、遠ければ急ぐ
      const side = brain.x < 0 ? -1 : 1;
      const exitX = side * (this.camera.aspect / 2 + model.height * EXIT_MARGIN);
      const seconds = Math.max(0.1, options.swapSeconds);
      const speed = Math.max(
        this.brainConfig(options, model).speed,
        Math.abs(exitX - brain.x) / seconds,
      );
      this.swap = { effect: "walk", phase: "out", exitX, speed };
      this.halted = false;
    } else {
      this.placeActor(next);
    }
  }

  /** 入れ替えをその場で終える(アニメーションを切ったとき)。待っているモデルは次のコマで出す */
  private finishSwap() {
    if (!this.swap) return;
    this.swap = null;
    this.clearBursts();
    this.actor?.setDissolve(0);
  }

  /** 画面の外まで歩いて出たら、次のモデル(なければ同じモデル)を反対向きに入ってこさせる */
  private enterFromEdge(exitX: number, options: StageOptions) {
    if (this.incoming) this.placeActor(this.incoming);
    const model = this.model();
    if (!model) {
      this.swap = null;
      return;
    }
    const side = Math.sign(exitX) || 1;
    const config = this.brainConfig(options, model);
    const edge = side < 0 ? config.minX : config.maxX;
    this.brain = {
      x: side * (this.camera.aspect / 2 + model.height * EXIT_MARGIN),
      yaw: -side * config.walkYaw,
      mode: "walk",
      targetX: pickTarget(edge, config, Math.random),
      restLeft: 0,
      pace: 0,
    };
    this.halted = false;
    this.swap = { effect: "walk", phase: "in" };
  }

  /**
   * 粒の入れ替えを進める(役者を動かしたあとに呼ぶ)。粒は、その時の姿勢の体から出す。
   * 返す値は、いまの役者の消え具合(影を薄くするのに使う)
   */
  private stepParticles(dt: number, options: StageOptions, model: CharacterModel | null) {
    const swap = this.swap;
    if (swap?.effect !== "particles") return 0;
    const { actor } = this;
    if (!actor || !model) {
      this.swap = null;
      return 0;
    }
    const seconds = Math.max(0.05, options.swapSeconds / 2);
    const grain = DISSOLVE_GRAIN * this.pixelRatio;
    if (!swap.sampled) {
      this.addBurst(swap.phase === "out" ? "scatter" : "gather", actor, model, options, seconds);
    }
    const elapsed = swap.sampled ? swap.elapsed + dt : 0;
    const u = elapsed / seconds;
    if (swap.phase === "out") {
      if (u < 1) {
        const amount = scatterDissolve(u);
        actor.setDissolve(amount, grain);
        this.swap = { ...swap, elapsed, sampled: true };
        return amount;
      }
      // 消えきったら、次のモデルを消えたまま立たせ(定位置へ移り)、次のコマで粒を集める
      if (this.incoming) this.placeActor(this.incoming);
      if (swap.relocate) this.relocate();
      this.actor?.setDissolve(1, grain);
      this.swap = { effect: "particles", phase: "in", elapsed: 0, sampled: false };
      return 1;
    }
    const amount = gatherDissolve(u);
    actor.setDissolve(amount, grain);
    this.swap = u >= 1 ? null : { ...swap, elapsed, sampled: true };
    return amount;
  }

  private addBurst(
    mode: BurstMode,
    actor: CharacterActor,
    model: CharacterModel,
    options: StageOptions,
    seconds: number,
  ) {
    if (options.swapParticles <= 0) return;
    const anchors = sampleSurface(actor.root, options.swapParticles, Math.random);
    if (anchors.length === 0) return;
    const burst = new ParticleBurst({
      mode,
      anchors,
      seconds,
      height: model.height,
      color: new Color().setRGB(...options.palette.paper, SRGBColorSpace),
      size: model.height * GRAIN_RATIO,
      sizeScale: this.camera.position.z * 2,
      texture: this.grainMap,
      rng: Math.random,
    });
    this.scene.add(burst.points);
    this.bursts.push(burst);
  }

  private stepBursts(dt: number) {
    this.bursts = this.bursts.filter((burst) => {
      const alive = burst.step(dt);
      if (!alive) burst.dispose();
      return alive;
    });
  }

  private clearBursts() {
    for (const burst of this.bursts) burst.dispose();
    this.bursts = [];
  }

  /** しぐさの VRMA ファイルを読んでおく(読めなければ、コードで作った動きのまま) */
  private loadGestureFiles(options: StageOptions) {
    for (const url of Object.values(options.gestureFiles)) {
      if (!url || this.vrmaRequested.has(url)) continue;
      this.vrmaRequested.add(url);
      loadVrma(this.vrmaLoader, url).then(
        (animation) => {
          if (!this.disposed) this.vrmas.set(url, animation);
        },
        (error) => console.warn(`[character] しぐさの VRMA を読み込めませんでした: ${url}`, error),
      );
    }
  }

  /** しぐさの VRMA を、いまの役者の骨に合わせたもの。ファイルがない・読めていなければ null */
  private clipFor(name: GestureName): GestureClip | null {
    const { actor, options } = this;
    if (!actor || !options || name === "none") return null;
    const url = options.gestureFiles[name];
    const animation = url ? this.vrmas.get(url) : undefined;
    if (!url || !animation) return null;
    let clip = this.clips.get(url);
    if (!clip) {
      clip = bindClip(animation, actor.vrm.humanoid, actor.vrm.meta.metaVersion);
      this.clips.set(url, clip);
    }
    return clip;
  }

  /** しぐさの長さ。VRMA があればその長さ */
  private gestureDuration: GestureDuration = (name) =>
    this.clipFor(name)?.duration ?? gestureSpec(name)?.duration ?? null;

  /** モデルごとの設定(身長・腕・まばたき)を、いまの役者に反映する */
  private applyModel() {
    const { actor, options } = this;
    const model = this.model();
    if (!actor || !options || !model) return;
    actor.setHeight(model.height);
    actor.armDown = model.armAngle * DEG;
    actor.blink = { minSeconds: options.blinkMinSeconds, maxSeconds: options.blinkMaxSeconds };
  }

  // ---- 描画 ----

  private brainConfig(options: StageOptions, model: CharacterModel): BrainConfig {
    const aspect = this.camera.aspect;
    const margin = model.height * EDGE_MARGIN;
    const a = Math.min(options.areaStart, options.areaEnd);
    const b = Math.max(options.areaStart, options.areaEnd);
    let minX = (a - 0.5) * aspect + margin;
    let maxX = (b - 0.5) * aspect - margin;
    if (minX > maxX) minX = maxX = (minX + maxX) / 2;
    return {
      minX,
      maxX,
      speed: model.walkSpeed * model.height,
      pauseMin: options.pauseMinSeconds,
      pauseMax: options.pauseMaxSeconds,
      minWalk: options.minWalk,
      walkYaw: options.walkYaw * DEG,
      turnRate: (Math.PI / 2 / options.turnSeconds) * (options.motion ? 1 : 1e6),
      motion: options.motion,
    };
  }

  private bodyConfig(options: StageOptions, model: CharacterModel): BodyConfig {
    const half = this.camera.aspect / 2;
    // 横に倒れて飛んでも、腕や頭が画面の外へ切れないだけの余白
    const margin = model.height * 0.3;
    return {
      height: model.height,
      comHeight: model.height * COM_RATIO,
      gravity: options.gravity,
      damping: options.swingDamping,
      bounce: options.bounce,
      recoverSeconds: options.recoverSeconds,
      minX: -half + margin,
      maxX: half - margin,
      ceilingY: 0.5 - model.height * (1 - COM_RATIO) * 0.6,
      floorY: options.floor - 0.5,
    };
  }

  private tick(dt: number) {
    const { options } = this;
    if (!options) return;
    // 動かさずに押し続けたら掴む
    const press = this.press;
    if (press && options.grab && performance.now() - press.at >= options.grabHoldMs) {
      this.grabFromPress(press);
    }
    this.startHomeMove(options);
    this.startSwap(options);
    const model = this.model();
    if (!this.actor || !model) return;
    this.clock += options.motion ? dt : 0;
    const config = this.brainConfig(options, model);
    const cfg = this.bodyConfig(options, model);
    const floorY = cfg.floorY;
    this.stepBody(dt, config, cfg);
    this.overlay = null;
    const armDown = model.armAngle * DEG;

    let view: View;
    let moved = 0;
    let pace = 0;
    let flail = 0;
    let crouch = 0;
    let lift = 0;
    let shadowX: number;
    if (this.atHome && this.home) {
      // 定位置。こちらを向いて立ち、しぐさをする(歩かない)
      const yaw = approach(this.view?.yaw ?? 0, 0, config.turnRate * dt);
      const ready = !this.swap && !this.incoming && Math.abs(yaw) < READY_YAW;
      this.director = stepDirector(
        this.director,
        dt * options.gestureSpeed,
        ready,
        this.gestureDuration,
      );
      view = { x: this.home.x, y: this.home.feetY, roll: 0, yaw };
      shadowX = view.x;
    } else if (this.body) {
      const b = viewBody(this.body, cfg);
      // 掴まれたら、こちらを向く
      const yaw = approach(this.view?.yaw ?? 0, 0, config.turnRate * 2 * dt);
      view = { x: b.x, y: b.y, roll: b.roll, yaw };
      flail = b.flail;
      crouch = b.crouch;
      // 影は重心の真下に落とし、床から離れるほど薄く小さくする
      shadowX = b.x - Math.sin(b.roll) * cfg.comHeight;
      const above = Math.max(0, b.y + Math.cos(b.roll) * cfg.comHeight - cfg.comHeight - floorY);
      lift = Math.min(1, above / (model.height * 1.5));
      // 自分から飛び降りている間は、膝を抱えて腕を広げる
      if (b.leap) this.overlay = { pose: leapPose(armDown), weight: 1 };
    } else if (this.offFloor()) {
      // 名前の一覧をよじ登っている・見出しの線に腰かけている
      view = this.stepClimb(dt, options, config, cfg, model);
      shadowX = view.x;
      lift = 1;
    } else {
      const step = this.stepWalker(dt, options, config);
      this.stepWatch(dt, config, armDown);
      moved = step.moved;
      pace = step.state.pace;
      view = { x: step.state.x, y: floorY, roll: 0, yaw: this.brain?.yaw ?? step.state.yaw };
      shadowX = step.state.x;
    }
    // 寄り道をやめたら、寄り道の姿をすばやく抜く
    if (this.fade) {
      this.fade.weight -= dt / VISIT_FADE;
      if (this.fade.weight <= 0 || this.overlay) this.fade = null;
    }

    // 歩いて出入りする入れ替えで、役者が替わったかもしれない。定位置では身長を変える
    const actor = this.actor;
    const current = this.sized(this.model() ?? model);
    actor?.setHeight(current.height);
    // しぐさ(掴まれている間はしない)
    const playing = this.body ? null : this.director.playing;
    const spec = playing ? gestureSpec(playing.name) : null;
    const clip = playing ? this.clipFor(playing.name) : null;
    const weight = spec && playing ? gestureWeight(clip ?? spec, playing.elapsed) : 0;
    // しぐさをしていなければ、寄り道の姿を重ねる
    const overlay = spec ? null : (this.overlay ?? this.fade);
    const look = this.updateLook(
      dt,
      view,
      options,
      current,
      spec ? 1 + (spec.look - 1) * weight : 1,
    );
    this.mouth =
      options.lipSync && mouthOpen(this.mouth, this.voice.voiceLevel(), options.lipSyncThreshold);

    actor?.update({
      dt,
      time: this.clock,
      moved,
      pace,
      ...view,
      flail,
      flailRate: options.flailSpeed,
      crouch,
      gesture:
        spec && playing && !clip
          ? spec.pose(playing.elapsed, current.armAngle * DEG)
          : (overlay?.pose ?? null),
      gestureWeight: spec ? weight : (overlay?.weight ?? 0),
      clip,
      clipTime: playing?.elapsed ?? 0,
      lookYaw: look.yaw,
      lookPitch: look.pitch,
      mouth: this.mouth,
    });
    this.view = view;
    const dissolve = this.stepParticles(dt, options, current);
    this.stepBursts(dt);
    this.stepOpacity(dt, options);

    const shown = this.model() ?? current;
    this.shadow.position.set(shadowX, floorY + 0.0005, 0);
    // 定位置では画面の部品の上に浮かんでいるので、影を落とさない
    this.shadow.visible = options.shadowOpacity > 0 && dissolve < 1 && !this.atHome;
    this.shadow.material.opacity = options.shadowOpacity * (1 - lift * 0.8) * (1 - dissolve);
    const size = 1 - lift * 0.4;
    this.shadow.scale.set(shown.height * 0.45 * size, shown.height * 0.16 * size, 1);
  }

  /**
   * 歩く段取りを進める(掴まれていないとき)。反応の段取りに合わせて立ち止まらせ、
   * 入れ替えの間は、しぐさを待たせる(粒のときは立ち止まり、歩いて出入りするときは歩かせる)
   */
  private stepWalker(dt: number, options: StageOptions, config: BrainConfig) {
    // 待ち受けでは、初めに名簿が読めるよう歩行範囲の左側から出す。
    // その後の歩行、寄り道や、設定画面のプレビューには範囲全体を使う。
    const startWidth = (config.maxX - config.minX) * (this.liveInUi ? 0.4 : 1);
    let brain =
      this.brain ?? createBrain(config.minX + Math.random() * startWidth, config, Math.random);
    const swap = this.swap;
    const ready = !swap && !this.incoming && brain.pace === 0 && Math.abs(brain.yaw) < READY_YAW;
    this.director = stepDirector(
      this.director,
      dt * options.gestureSpeed,
      ready,
      this.gestureDuration,
    );

    if (swap?.effect === "walk") {
      if (swap.phase === "out") {
        // 歩く範囲を画面の外まで広げ、急いで歩かせる
        const out: BrainConfig = {
          ...config,
          minX: Math.min(config.minX, swap.exitX),
          maxX: Math.max(config.maxX, swap.exitX),
          speed: swap.speed,
        };
        const step = stepBrain(
          { ...brain, mode: "walk", targetX: swap.exitX },
          out,
          dt,
          Math.random,
        );
        this.brain = step.state;
        if (Math.abs(step.state.x - swap.exitX) < 1e-6) this.enterFromEdge(swap.exitX, options);
        return { state: this.brain, moved: step.moved };
      }
      const step = stepBrain(brain, config, dt, Math.random);
      this.brain = step.state;
      // 歩く範囲に入ったら入れ替えは終わり(立ち止まるかどうかは、反応の段取りに戻す)
      if (step.state.x >= config.minX - 1e-6 && step.state.x <= config.maxX + 1e-6) {
        this.swap = null;
      }
      return step;
    }

    // しぐさをしている・本人確認の画面を出している・粒で入れ替えている間は立ち止まらせる
    const still = holdsStill(this.director) || swap?.effect === "particles";
    if (still && !this.halted) brain = haltBrain(brain);
    else if (!still && this.halted) brain = resumeBrain(brain, options.pauseMinSeconds);
    this.halted = still;
    if (this.visit && this.visitInterrupted(options)) this.endVisit(true);
    const step = stepBrain(brain, config, dt, Math.random);
    this.brain = step.state;
    if (brain.mode === "walk" && step.state.mode === "rest") this.arrived(options, config);
    return { state: this.brain, moved: step.moved };
  }

  // ---- 定位置 ----

  /** 定位置では、身長を定位置の大きさにしたモデル */
  private sized(model: CharacterModel): CharacterModel {
    return this.atHome && this.home ? { ...model, height: this.home.height } : model;
  }

  /**
   * 定位置へ行く・戻るのを始める。粒にほどけて消え、消えきったら移って、粒が集まって現れる。
   * 定位置にいたい間は、毎コマ場所を測り直す(画面の部品の位置が変わったら付いていく)
   */
  private startHomeMove(options: StageOptions) {
    const wanted = this.homeWanted && options.home;
    if (wanted) this.home = this.measureHome(options) ?? this.home;
    const target = wanted && this.home !== null;
    if (target === this.atHome) return;
    const swap = this.swap;
    if (swap?.effect === "particles") {
      // 消えている途中なら、消えきったときに移る。現れている途中なら、現れきってから
      if (swap.phase === "out" && !swap.relocate) this.swap = { ...swap, relocate: true };
      return;
    }
    if (this.grip) return;
    if (!this.actor || !options.motion) {
      this.relocate();
      return;
    }
    // 歩いて出入りする入れ替えの途中ならやめる(次のモデルは、消えきったときに出す)
    this.swap = { effect: "particles", phase: "out", elapsed: 0, sampled: false, relocate: true };
  }

  /** 定位置へ移る・戻る(消えている間に呼ぶ)。戻るときは、元の場所に立って、少ししたら歩き出す */
  private relocate() {
    const { options } = this;
    const model = this.model();
    const target = Boolean(this.homeWanted && options?.home && this.home);
    if (target === this.atHome) return;
    this.atHome = target;
    this.endVisit(false);
    this.body = null;
    this.fade = null;
    if (this.brain && options && model) {
      const config = this.brainConfig(options, model);
      const x = Math.min(config.maxX, Math.max(config.minX, this.brain.x));
      const brain: BrainState = { ...this.brain, x, yaw: 0 };
      this.brain = target
        ? haltBrain(brain)
        : resumeBrain(haltBrain(brain), options.pauseMinSeconds);
      this.halted = target;
    }
    // こちらを向いて現れる
    if (this.view) this.view = { ...this.view, yaw: 0 };
  }

  /** 定位置の場所と身長を、画面の部品の印から測る。印がない・狭すぎれば null */
  private measureHome(options: StageOptions): HomePlacement | null {
    const element = document.querySelector("[data-character-home]");
    if (!element) return null;
    const floor = document.querySelector("[data-character-home-floor]");
    const value = element.getAttribute("data-character-home");
    const half: HomeHalf = value === "right" || value === "left" ? value : null;
    const area = homeArea(rectOf(element), floor ? rectOf(floor) : null, half);
    if (!area) return null;
    const topLeft = this.toWorld(area.left, area.top);
    const bottomRight = this.toWorld(area.right, area.bottom);
    return homePlacement(
      { left: topLeft.x, right: bottomRight.x, top: topLeft.y, bottom: bottomRight.y },
      options.homeSize,
      options.homeAlign,
    );
  }

  /** canvas の濃さを、定位置なら homeOpacity へ、そうでなければ 1 へ、粒の入れ替わりの半分の時間で移す */
  private stepOpacity(dt: number, options: StageOptions) {
    const target = this.atHome ? options.homeOpacity : 1;
    const seconds = Math.max(0.05, options.swapSeconds / 2);
    this.opacity = options.motion ? approach(this.opacity, target, dt / seconds) : target;
    const value = this.opacity >= 0.999 ? "" : this.opacity.toFixed(3);
    if (value !== this.writtenOpacity) {
      this.canvas.style.opacity = value;
      this.writtenOpacity = value;
    }
  }

  // ---- 寄り道 ----

  /** 登っている・腰かけている(床を離れている)か */
  private offFloor() {
    const visit = this.visit;
    return visit?.kind === "climb" && visit.phase !== "approach";
  }

  /** 寄り道をやめなければならないか(反応・入れ替え・設定) */
  private visitInterrupted(options: StageOptions) {
    return (
      !this.liveInUi ||
      !options.visits ||
      holdsStill(this.director) ||
      this.swap !== null ||
      this.incoming !== null
    );
  }

  /** 寄り道をやめる。fade なら、いまの寄り道の姿を抜いていく(床の上にいるときだけ) */
  private endVisit(fade: boolean) {
    if (!this.visit) return;
    this.visit = null;
    this.fade = fade && this.overlay ? { ...this.overlay } : null;
    const { options } = this;
    // 眺めていた・行く途中なら、いつものように立ち止まってから歩き出す
    // (反応のために立ち止まらせているなら、反応が終わってから歩き出す)
    if (this.brain && options && !this.halted) {
      this.brain = resumeBrain(
        { ...this.brain, mode: "rest", targetX: this.brain.x, pace: 0 },
        options.pauseMinSeconds,
      );
    }
  }

  /** 歩いて着いた。寄り道の途中なら次の段取りへ、そうでなければ、ときどき寄り道を始める */
  private arrived(options: StageOptions, config: BrainConfig) {
    const brain = this.brain;
    const visit = this.visit;
    if (!brain) return;
    if (visit?.phase === "approach") {
      const seconds = visit.seconds;
      if (visit.kind === "watch") {
        // 映像のほうを向く(真後ろから少しこちらへ戻した向き)。左右どちらへ振り向くかは決めずに選ぶ
        const yaw = (Math.random() < 0.5 ? -1 : 1) * (Math.PI - WATCH_TURN_BACK);
        this.visit = { kind: "watch", phase: "stay", x: brain.x, yaw, elapsed: 0, left: seconds };
      } else {
        this.visit = {
          kind: "climb",
          phase: "climb",
          x: brain.x,
          ledge: visit.ledge,
          seconds,
          y: options.floor - 0.5,
          yaw: brain.yaw,
          elapsed: 0,
          climbed: 0,
        };
      }
      this.brain = haltBrain(brain);
      return;
    }
    if (visit || !this.liveInUi || !options.visits || this.visitInterrupted(options)) return;
    if (Math.random() * 100 >= options.visitPercent) return;
    const actor = this.actor;
    const model = this.model();
    if (!actor || !model) return;
    const plan = planVisit(
      this.measureSpots(),
      { minX: config.minX, maxX: config.maxX },
      { watch: options.visitWatch, climb: options.visitClimb },
      { hipHeight: actor.hipHeight, floorY: options.floor - 0.5, height: model.height },
      Math.random,
    );
    if (!plan) return;
    const lo = Math.min(options.visitMinSeconds, options.visitMaxSeconds);
    const hi = Math.max(options.visitMinSeconds, options.visitMaxSeconds);
    const seconds = lo + (hi - lo) * Math.random();
    this.visit =
      plan.kind === "watch"
        ? { kind: "watch", phase: "approach", x: plan.x, seconds }
        : { kind: "climb", phase: "approach", x: plan.x, ledge: plan.ledge.key, seconds };
    this.brain = { ...brain, mode: "walk", targetX: plan.x };
  }

  /** カメラの映像を眺めている間。向きを変えて腕を組み、時間が来たら正面へ戻って歩き出す */
  private stepWatch(dt: number, config: BrainConfig, armDown: number) {
    const visit = this.visit;
    const brain = this.brain;
    if (visit?.kind !== "watch" || visit.phase !== "stay" || !brain) return;
    visit.elapsed += dt;
    visit.left -= dt;
    // 終わる前に、正面へ戻り始める(向きを戻すのにかかる時間だけ前から)
    const back = Math.abs(visit.yaw) / Math.max(0.1, config.turnRate);
    const target = visit.left > back ? visit.yaw : 0;
    // 歩く段取りは正面へ戻そうとするので、前のコマの向きから動かす
    const yaw = approach(this.view?.yaw ?? brain.yaw, target, config.turnRate * dt);
    this.brain = { ...brain, yaw };
    this.overlay = {
      pose: watchPose(visit.elapsed, armDown),
      weight: visitWeight(visit.elapsed, Math.max(0, visit.left - back * 0.5), VISIT_BLEND),
    };
    if (visit.left <= 0 && Math.abs(yaw) < 1e-3) this.endVisit(false);
  }

  /**
   * 名前の一覧をよじ登る・見出しの線に腰かける。線が見えなくなったら落ち、
   * 時間が来たか、反応・入れ替えがあれば飛び降りる(着地してから歩き出すまでは体の動き)
   */
  private stepClimb(
    dt: number,
    options: StageOptions,
    config: BrainConfig,
    cfg: BodyConfig,
    model: CharacterModel,
  ): View {
    const visit = this.visit as Extract<Visit, { phase: "climb" | "sit" }>;
    const armDown = model.armAngle * DEG;
    const view: View = { x: visit.x, y: visit.y, roll: 0, yaw: visit.yaw };
    const ledgeY = this.ledgeY(visit.ledge);
    if (ledgeY === null || !this.actor) {
      // 線が消えた・見えなくなった
      this.leap(false, cfg, true);
      return view;
    }
    const top = sitFeetY(ledgeY, {
      hipHeight: this.actor.hipHeight,
      floorY: cfg.floorY,
      height: model.height,
    });
    const interrupted = this.visitInterrupted(options);
    if (visit.phase === "climb") {
      if (interrupted) {
        this.leap(false, cfg, false);
        return view;
      }
      visit.elapsed += dt;
      // 背中をこちらへ向けてから登る
      visit.yaw = approach(visit.yaw, Math.PI, config.turnRate * dt);
      if (Math.abs(visit.yaw - Math.PI) < READY_YAW) {
        const rise = Math.max(0, Math.min(top - visit.y, options.climbSpeed * model.height * dt));
        visit.y += rise;
        visit.climbed += rise / model.height;
      }
      this.overlay = {
        pose: climbPose(visit.climbed, armDown),
        weight: Math.min(1, visit.elapsed / VISIT_BLEND),
      };
      if (visit.y >= top - 1e-6) {
        this.visit = {
          kind: "climb",
          phase: "sit",
          x: visit.x,
          ledge: visit.ledge,
          y: top,
          yaw: visit.yaw,
          climbed: visit.climbed,
          elapsed: 0,
          left: visit.seconds,
        };
      }
      return { ...view, y: visit.y, yaw: visit.yaw };
    }

    // 腰かけている。線が動いたら付いていく
    visit.y = top;
    visit.elapsed += dt;
    visit.left -= dt;
    // こちらへ向き直り、よじ登る姿から腰かけた姿へ移る
    visit.yaw = approach(visit.yaw, 0, config.turnRate * dt);
    const settle = Math.min(1, visit.elapsed / (VISIT_BLEND * 1.5));
    const climb = climbPose(visit.climbed, armDown);
    const sit = sitPose(visit.elapsed, armDown);
    this.overlay = { pose: mixPoses(climb, sit, settle), weight: 1 };
    if (interrupted || visit.left <= 0) this.leap(true, cfg, false);
    return { ...view, y: visit.y, yaw: visit.yaw };
  }

  /**
   * 線から降りる。hop なら歩ける範囲の真ん中のほうへ小さく跳び、そうでなければその場から落ちる。
   * surprised なら(線が消えたとき)、掴まれて投げられたときのように、じたばたしながら落ちる
   */
  private leap(hop: boolean, cfg: BodyConfig, surprised: boolean) {
    const visit = this.visit;
    if (!visit || visit.phase === "approach" || visit.kind !== "climb") return;
    const center = (cfg.minX + cfg.maxX) / 2;
    const side = Math.sign(center - visit.x) || 1;
    const vel = hop
      ? { x: side * cfg.height * 0.35, y: Math.sqrt(cfg.gravity * cfg.height) * 0.45 }
      : { x: 0, y: 0 };
    const body = leapBody({ x: visit.x, y: visit.y }, vel, cfg);
    this.body = surprised ? { ...body, calm: false } : body;
    this.visit = null;
    this.overlay = null;
    this.fade = null;
    this.halted = false;
  }

  /** キオスクの画面の部品の位置を、ワールド座標で測る */
  private measureSpots(): Spots<Element> {
    const watchElement = document.querySelector("[data-character-spot='watch']");
    const watch = watchElement ? this.spanOf(watchElement.getBoundingClientRect()) : null;
    const ledges = [...document.querySelectorAll("[data-character-ledge]")].flatMap((element) => {
      const y = this.ledgeY(element);
      if (y === null) return [];
      return [{ ...this.spanOf(element.getBoundingClientRect()), y, key: element }];
    });
    return { watch, ledges };
  }

  private spanOf(rect: DOMRect): Span {
    return { minX: this.toWorld(rect.left, 0).x, maxX: this.toWorld(rect.right, 0).x };
  }

  /**
   * 見出しの線(部品の下の端)の高さ(ワールド座標)。部品が消えた・一覧の箱
   * (data-character-spot="climb")か画面の外へスクロールして見えないなら null
   */
  private ledgeY(element: Element): number | null {
    if (!element.isConnected) return null;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0) return null;
    const box = element.closest("[data-character-spot='climb']")?.getBoundingClientRect();
    const top = Math.max(0, box?.top ?? 0) + LEDGE_MARGIN;
    const bottom = Math.min(window.innerHeight, box?.bottom ?? window.innerHeight) - LEDGE_MARGIN;
    if (rect.bottom < top || rect.bottom > bottom) return null;
    return this.toWorld(0, rect.bottom).y;
  }

  /** 前に立った人へ首を向ける。strength は向ける強さ(0〜1。お辞儀の間などは弱める) */
  private updateLook(
    dt: number,
    view: View,
    options: StageOptions,
    model: CharacterModel,
    strength: number,
  ) {
    let target = { yaw: 0, pitch: 0 };
    if (options.lookAtFace && this.gaze && strength > 0) {
      const eye = model.height * EYE_RATIO;
      const head = { x: view.x - Math.sin(view.roll) * eye, y: view.y + Math.cos(view.roll) * eye };
      const angles = lookAngles(this.gaze, head, view.yaw, {
        maxAngle: options.lookMaxAngle * DEG,
        distance: options.lookDistance,
        spread: options.lookSpread,
        height: options.lookHeight,
        aspect: this.camera.aspect,
      });
      target = { yaw: angles.yaw * strength, pitch: angles.pitch * strength };
    }
    const k = 1 - Math.exp(-dt * LOOK_RATE);
    this.look = {
      yaw: this.look.yaw + (target.yaw - this.look.yaw) * k,
      pitch: this.look.pitch + (target.pitch - this.look.pitch) * k,
    };
    return this.look;
  }

  /** 掴まれている・飛んでいる・着地した体を進める。立ち直ったら、歩く段取りに戻す */
  private stepBody(dt: number, config: BrainConfig, cfg: BodyConfig) {
    let body = this.body;
    if (!body) return;
    if (body.mode === "held") {
      body = stepHeld(body, this.pivot, cfg, dt);
      if (this.releaseWith !== null) {
        body = releaseBody(body, this.releaseWith, cfg);
        this.releaseWith = null;
      }
    } else if (body.mode === "fly") {
      body = stepFlying(body, cfg, dt);
    } else {
      body = stepLanded(body, cfg, dt);
      if (hasRecovered(body, cfg)) {
        // 範囲の外に落ちていたら、歩く段取りが歩いて中へ戻す
        this.brain = { ...createBrain(body.x, config, Math.random), yaw: this.view?.yaw ?? 0 };
        this.halted = false;
        this.body = null;
        return;
      }
    }
    this.body = body;
  }

  // ---- 掴む ----

  /** 体に触れられるか(掴む・押すのどちらかがオンで、本人確認の画面などを出していない) */
  private canTouch() {
    const { options } = this;
    return Boolean(
      (options?.grab || options?.click) &&
        options.motion &&
        this.shown &&
        !this.swap &&
        !this.atHome &&
        this.grabbable &&
        !this.paused &&
        this.actor &&
        this.view,
    );
  }

  /** 画面の位置(CSS ピクセル)を、z = 0 の面のワールド座標へ */
  private toWorld(clientX: number, clientY: number): Vec2 {
    const rect = this.canvas.getBoundingClientRect();
    const u = (clientX - rect.left) / Math.max(1, rect.width);
    const v = (clientY - rect.top) / Math.max(1, rect.height);
    return { x: (u - 0.5) * this.camera.aspect, y: 0.5 - v };
  }

  /** 押した所に体があるか。まず重心からの距離でふるい、近ければ体の面と交わるか調べる */
  private hits(clientX: number, clientY: number, point: Vec2) {
    const { actor, view } = this;
    const model = this.model();
    if (!actor || !view || !model) return false;
    const comHeight = model.height * COM_RATIO;
    const cx = view.x - Math.sin(view.roll) * comHeight;
    const cy = view.y + Math.cos(view.roll) * comHeight;
    if (Math.hypot(point.x - cx, point.y - cy) > model.height * HIT_RADIUS) return false;

    const rect = this.canvas.getBoundingClientRect();
    const ndc = new Vector2(
      ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    actor.root.updateMatrixWorld(true);
    // 骨で動かしたメッシュは、いまの姿勢で枠を測り直さないと当たりを見落とす
    actor.root.traverse((object) => {
      if ((object as SkinnedMesh).isSkinnedMesh) {
        const mesh = object as SkinnedMesh;
        mesh.computeBoundingBox();
        mesh.computeBoundingSphere();
      }
    });
    return this.raycaster.intersectObject(actor.root, true).length > 0;
  }

  private onPointerDown = (event: PointerEvent) => {
    const { options } = this;
    if (this.grip || this.press || !options || !this.canTouch()) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // 移動中の体と名簿などが重なっていても、画面の操作を優先する
    if (
      this.liveInUi &&
      event.target instanceof Element &&
      event.target.closest("button, a, input, select, textarea")
    )
      return;
    const point = this.toWorld(event.clientX, event.clientY);
    if (!this.hits(event.clientX, event.clientY, point)) return;
    // 体を押したので、下のボタンなどには届けない
    event.preventDefault();
    event.stopPropagation();
    this.followPointer(event.pointerId);
    // 飛んでいる・着地した体は、押したらすぐ掴む。押しても反応しない設定でも、すぐ掴む
    if (options.grab && (this.body || !options.click)) {
      this.startGrip(event.pointerId, point);
      return;
    }
    this.press = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      point,
      lastX: event.clientX,
      lastY: event.clientY,
      at: performance.now(),
    };
  };

  private onPointerMove = (event: PointerEvent) => {
    const { press, options } = this;
    if (press && event.pointerId === press.pointerId) {
      press.lastX = event.clientX;
      press.lastY = event.clientY;
      const distance = Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY);
      if (options?.grab && distance >= options.grabMoveDistance) this.grabFromPress(press);
      return;
    }
    if (event.pointerId !== this.grip?.pointerId) return;
    this.pivot = this.toWorld(event.clientX, event.clientY);
  };

  private onPointerUp = (event: PointerEvent) => {
    const { press } = this;
    if (press && event.pointerId === press.pointerId) {
      this.endPress();
      if (event.type === "pointerup") {
        swallowNextClick();
        this.poke();
      }
      return;
    }
    if (event.pointerId !== this.grip?.pointerId) return;
    this.pivot = this.toWorld(event.clientX, event.clientY);
    this.endGrip();
    this.releaseWith = this.options?.throwStrength ?? 1;
    if (event.type === "pointerup") swallowNextClick();
  };

  /** 指を離すまで追う(指が画面の外へ出ても追えるように、ページで捕まえる) */
  private followPointer(pointerId: number) {
    try {
      document.documentElement.setPointerCapture(pointerId);
    } catch {
      // 捕まえられなくても、window で受けられる間は追える
    }
    window.addEventListener("pointermove", this.onPointerMove, { capture: true });
    window.addEventListener("pointerup", this.onPointerUp, { capture: true });
    window.addEventListener("pointercancel", this.onPointerUp, { capture: true });
  }

  private stopFollowing(pointerId: number) {
    window.removeEventListener("pointermove", this.onPointerMove, { capture: true });
    window.removeEventListener("pointerup", this.onPointerUp, { capture: true });
    window.removeEventListener("pointercancel", this.onPointerUp, { capture: true });
    const root = document.documentElement;
    try {
      if (root.hasPointerCapture(pointerId)) root.releasePointerCapture(pointerId);
    } catch {
      // もう離れている
    }
  }

  /** point(押した所)で掴み、指を離すまで体をぶら下げる */
  private startGrip(pointerId: number, point: Vec2) {
    this.startHold(point);
    const root = document.documentElement;
    this.grip = { pointerId, cursor: root.style.cursor };
    root.style.cursor = "grabbing";
  }

  /** 押していた指で掴む。押した所からぶら下げ、いまの指の位置へ引く */
  private grabFromPress(press: Press) {
    this.press = null;
    this.startGrip(press.pointerId, press.point);
    this.pivot = this.toWorld(press.lastX, press.lastY);
  }

  /** 押している指を追うのをやめる(掴まずに) */
  private endPress() {
    const press = this.press;
    if (!press) return;
    this.press = null;
    this.stopFollowing(press.pointerId);
  }

  /** 体を押してすぐ離した。続けて押されたときは、しばらく反応しない */
  private poke() {
    const { options, shown } = this;
    if (!options?.click || !shown) return;
    const now = performance.now();
    if (now - this.lastPokeAt < options.clickCooldownSeconds * 1000) return;
    this.lastPokeAt = now;
    const choices = options.clickGestures;
    const name = choices[Math.floor(Math.random() * choices.length)];
    if (name) this.director = direct(this.director, { type: "gesture", name });
    this.pokeListener?.(shown.id);
  }

  private startHold(point: Vec2) {
    const { options, view, body, brain } = this;
    const model = this.model();
    if (!options || !model || !view) return;
    const config = this.brainConfig(options, model);
    // いまの勢いを引き継ぐ(歩いていた・飛んでいた)
    let vel: Vec2 = { x: 0, y: 0 };
    if (body?.mode === "fly") vel = body.vel;
    else if (body?.mode === "land") vel = { x: body.vx, y: 0 };
    else if (brain?.mode === "walk") {
      vel = { x: Math.sign(brain.targetX - brain.x) * config.speed * brain.pace, y: 0 };
    }
    this.pivot = point;
    this.releaseWith = null;
    // 寄り道の途中でも、掴まれたらやめる
    this.visit = null;
    this.overlay = null;
    this.fade = null;
    this.director = direct(this.director, { type: "grabbed" });
    this.body = grabBody(
      { x: view.x, y: view.y },
      view.roll,
      point,
      vel,
      this.bodyConfig(options, model),
      (Math.random() - 0.5) * 0.05 * model.height,
    );
    this.restart();
  }

  /** 指の追跡をやめる(体はそのまま) */
  private endGrip() {
    const grip = this.grip;
    if (!grip) return;
    this.grip = null;
    this.stopFollowing(grip.pointerId);
    document.documentElement.style.cursor = grip.cursor;
  }

  /** 掴んでいたら、勢いを付けずに離す(真下に落ちる) */
  private drop() {
    this.endPress();
    if (!this.grip && this.body?.mode !== "held") return;
    this.endGrip();
    this.releaseWith = 0;
  }

  /** 掴む・飛ぶのをやめ、その場で立たせる(アニメーションを切ったとき) */
  private cancelHold() {
    this.endPress();
    this.endGrip();
    this.releaseWith = null;
    if (this.offFloor()) {
      // 登っていたら、その場の床へ下ろす
      const x = this.visit?.x ?? 0;
      this.visit = null;
      const { options } = this;
      const model = this.model();
      if (options && model)
        this.brain = createBrain(x, this.brainConfig(options, model), Math.random);
    }
    this.visit = null;
    this.overlay = null;
    this.fade = null;
    if (!this.body) return;
    const x = this.view?.x ?? 0;
    this.body = null;
    this.halted = false;
    const { options } = this;
    const model = this.model();
    if (options && model)
      this.brain = createBrain(x, this.brainConfig(options, model), Math.random);
  }

  private draw() {
    if (this.options?.colorMode === "cyanotype") {
      this.renderer.setRenderTarget(this.cyanotype.target);
      this.renderer.render(this.scene, this.camera);
      this.cyanotype.render(this.renderer);
    } else {
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.camera);
    }
  }

  private loop = (now: number) => {
    this.frame = 0;
    const options = this.options;
    if (this.disposed || this.paused || !options?.motion) return;
    this.frame = requestAnimationFrame(this.loop);
    // 設定の回数を超えないよう、前に描いてから間が空くまで描かない
    if (this.lastDraw > 0 && now - this.lastDraw < 1000 / options.maxFps - 1) return;
    const dt = this.lastDraw > 0 ? Math.min(0.1, (now - this.lastDraw) / 1000) : 0;
    this.lastDraw = now;
    this.tick(dt);
    this.draw();
  };

  /** 状態が変わったら呼ぶ。動きがあればループを回し、なければ 1 枚だけ描く */
  private restart() {
    if (this.disposed) return;
    if (this.paused) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      return;
    }
    if (this.options?.motion) {
      if (!this.frame) {
        this.lastDraw = 0;
        this.frame = requestAnimationFrame(this.loop);
      }
      return;
    }
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.tick(0);
    this.draw();
  }

  private updateCamera() {
    const fov = this.options?.fov ?? 20;
    // z = 0 の面で、見える高さがちょうど 1 になる距離
    const distance = 0.5 / Math.tan((fov * DEG) / 2);
    this.camera.fov = fov;
    this.camera.near = distance * 0.05;
    this.camera.far = distance * 10;
    this.camera.position.set(0, 0, distance);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
  }

  private resize() {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2) * (this.options?.renderScale ?? 1);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(width, height, false);
    this.cyanotype.setSize(
      Math.round(width * this.pixelRatio),
      Math.round(height * this.pixelRatio),
    );
    this.camera.aspect = width / height;
    this.updateCamera();
    if (this.options) {
      const { palette, grainSize, exposure } = this.options;
      this.cyanotype.configure(palette, grainSize * this.pixelRatio, exposure);
      // 動いていなければ、新しい大きさで描き直す
      if (!this.options.motion && !this.paused) {
        this.tick(0);
        this.draw();
      }
    }
  }
}

/** 角度 a を b へ、最大 step だけ近づける */
function approach(a: number, b: number, step: number) {
  const d = b - a;
  return Math.abs(d) <= step ? b : a + Math.sign(d) * step;
}

/** 部品の四角(CSS ピクセル) */
function rectOf(element: Element): Rect {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return { left, top, right, bottom };
}

/** 体を離したあとに来る click を、下の画面に届けない(届かなければ、しばらくして諦める) */
function swallowNextClick() {
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  window.setTimeout(
    () => window.removeEventListener("click", swallow, { capture: true }),
    CLICK_GUARD_MS,
  );
}

/** 足もとの影。中心が濃く、外へ向かって消える楕円 */
function shadowTexture() {
  const size = 128;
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
    gradient.addColorStop(0.55, "rgba(255,255,255,0.45)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }
  // 透け具合だけを使う(色は material の黒)
  return new CanvasTexture(canvas);
}

/** モデルの印。同じ ID でも、ファイルが替われば別のモデルとして読み込み直す */
function modelKey(model: CharacterModel) {
  return `${model.id}\n${model.url}`;
}
