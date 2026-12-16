import { DEFAULT_SETTINGS, settingsSections } from "@acs/contracts";
import { type Cue, SoundGraph, type SoundSettings } from "./synth";

/** 自動再生が許されていなかった音を、再開できたあとでも鳴らしてよい時間(ミリ秒) */
const LATE_LIMIT_MS = 200;
/** 設定画面でつまみを動かしているあいだは鳴らさず、止まってから試し聞きさせる */
const PREVIEW_DELAY_MS = 220;

/**
 * 効果音の窓口。画面のどこからでも `sound.play("select")` のように呼ぶ。
 * AudioContext は最初に鳴らすときに作る。
 */
class SoundPlayer {
  private context: AudioContext | null = null;
  private graph: SoundGraph | null = null;
  /** 保存されている設定 */
  private saved: SoundSettings = DEFAULT_SETTINGS.sound;
  /** いま使っている設定(設定画面で試し聞きしている間は下書き) */
  private active: SoundSettings = DEFAULT_SETTINGS.sound;
  private previewTimer: ReturnType<typeof setTimeout> | undefined;
  /** 鳴っている読み上げ */
  private voice: AudioBufferSourceNode | null = null;
  /** 読み上げの声の大きさを測る(キャラクタの口の動きに使う) */
  private analyser: AnalyserNode | null = null;
  private samples: Float32Array<ArrayBuffer> | null = null;

  configure(options: SoundSettings) {
    this.saved = options;
    this.apply(options);
  }

  play(cue: Cue, step = 0) {
    if (!this.active.enabled) return;
    const graph = this.ensure();
    const context = this.context;
    if (!graph || !context) return;
    if (context.state === "running") {
      graph.play(cue, step);
      return;
    }
    // 画面に触れる前は鳴らせないことがある。すぐ再開できたときだけ鳴らし、遅れて鳴らすことはしない
    const requested = performance.now();
    context.resume().then(
      () => {
        if (performance.now() - requested < LATE_LIMIT_MS) graph.play(cue, step);
      },
      () => {},
    );
  }

  /** 読み上げの音声(WAV など)を鳴らす。前の読み上げが残っていれば止める */
  async playVoice(data: ArrayBuffer) {
    this.ensure();
    const context = this.context;
    if (!context) return;
    if (context.state === "suspended") void context.resume().catch(() => {});
    const buffer = await context.decodeAudioData(data);
    this.voice?.stop();
    const source = new AudioBufferSourceNode(context, { buffer });
    source.connect(this.voiceOutput(context));
    source.onended = () => {
      source.disconnect();
      if (this.voice === source) this.voice = null;
    };
    source.start();
    this.voice = source;
  }

  /**
   * いま鳴っている読み上げの声の大きさ(0〜1。波形の二乗平均平方根)。鳴っていなければ 0。
   * 画面を描くたびに呼べるくらい軽い
   */
  voiceLevel() {
    const { analyser, samples } = this;
    if (!this.voice || !analyser || !samples) return 0;
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const v of samples) sum += v * v;
    return Math.sqrt(sum / samples.length);
  }

  /** 読み上げの声が鳴っているか(言葉の合間の静かな所も含む) */
  speaking() {
    return this.voice !== null;
  }

  /** 読み上げをつなぐ先。声の大きさを測ってから、スピーカーへ流す */
  private voiceOutput(context: AudioContext): AudioNode {
    if (!this.analyser || this.analyser.context !== context) {
      // 1024 サンプル(48 kHz で約 21 ミリ秒)ごとに測る
      this.analyser = new AnalyserNode(context, { fftSize: 1024 });
      this.analyser.connect(context.destination);
      this.samples = new Float32Array(this.analyser.fftSize);
    }
    return this.analyser;
  }

  /** ふつうのボタンの音。設定で切れる */
  tap() {
    if (this.active.tapEnabled) this.play("tap");
  }

  /** 画面に触れたときに呼ぶ。ブラウザの自動再生の制限を解く */
  unlock() {
    this.ensure();
    if (this.context?.state === "suspended") void this.context.resume().catch(() => {});
  }

  /** 設定画面の下書きで鳴らしてみる。値が正しくなければ何もしない */
  preview(draft: unknown) {
    clearTimeout(this.previewTimer);
    const parsed = settingsSections.sound.schema.safeParse(draft);
    if (!parsed.success) return;
    this.previewTimer = setTimeout(() => {
      this.apply(parsed.data);
      this.play("confirm");
    }, PREVIEW_DELAY_MS);
  }

  /** 試し聞きをやめて、保存されている設定に戻す */
  endPreview() {
    clearTimeout(this.previewTimer);
    this.apply(this.saved);
  }

  private apply(options: SoundSettings) {
    this.active = options;
    this.graph?.configure(options);
  }

  private ensure() {
    if (!this.graph) {
      if (typeof AudioContext === "undefined") return null;
      this.context = new AudioContext({ latencyHint: "interactive" });
      this.graph = new SoundGraph(this.context, this.active);
    }
    return this.graph;
  }
}

export const sound = new SoundPlayer();
