import type { Settings } from "@acs/contracts";

/**
 * 効果音を Web Audio でその場で合成する。音源ファイルは使わない。
 *
 * 音色は 2 つ。
 * - glass: 澄んだ正弦波に、わずかにずらした音でゆっくりしたうねりを足し、
 *   打った瞬間だけ倍音を光らせる。小さく短く鳴らすと、Mac の操作音のような「ティン」になる。
 * - bell: FM 合成の鈴。鳴り始めに金属的な倍音が出て、すぐに純音へ溶ける。
 * どちらも長い残響に送り、和音はリディアン(D の #4)を混ぜて、少し浮いた響きにする。
 */

export type SoundSettings = Settings["sound"];

export const CUES = [
  "tap",
  "select",
  "back",
  "confirm",
  "recognized",
  "begin",
  "shutter",
  "registered",
  "notice",
  "failed",
  "remove",
] as const;
export type Cue = (typeof CUES)[number];

export const isCue = (value: string): value is Cue => (CUES as readonly string[]).includes(value);

/** 基準の音(D5)。音の高さの設定はここから半音ずつ動かす */
const ROOT_HZ = 587.33;
const toHz = (note: number, pitch: number) => ROOT_HZ * 2 ** ((note + pitch) / 12);

type Voice = "glass" | "bell";

interface Note {
  /** 鳴らし始め(秒) */
  at: number;
  /** D5 からの半音 */
  note: number;
  voice: Voice;
  gain: number;
  /** 聞こえなくなるまでの時間(秒) */
  decay: number;
  /** 左右の位置(-1〜1) */
  pan: number;
  /** 残響へ送る割合(0〜1) */
  send: number;
}

/** 帯域を絞ったノイズの中心を滑らせる、息のような音 */
interface Air {
  at: number;
  from: number;
  to: number;
  duration: number;
  gain: number;
}

interface Score {
  notes: Note[];
  air: Air[];
}

interface Phrase {
  start?: number;
  /** 音と音の間(秒) */
  spacing: number;
  voice: Voice;
  gain: number;
  /** 1 音ごとに音量を掛ける割合 */
  fade?: number;
  decay: number;
  send: number;
  /** 左右への広がり(0〜1)。最初の音を左、最後の音を右に置く */
  spread?: number;
}

const phrase = (notes: number[], p: Phrase): Note[] =>
  notes.map((note, i) => ({
    at: (p.start ?? 0) + i * p.spacing,
    note,
    voice: p.voice,
    gain: p.gain * (p.fade ?? 1) ** i,
    decay: p.decay,
    send: p.send,
    pan: notes.length > 1 ? (i / (notes.length - 1) - 0.5) * 2 * (p.spread ?? 0) : 0,
  }));

/** 撮るたびに 1 段ずつ上がる音階(D のペンタトニック) */
const LADDER = [12, 14, 16, 19, 21, 24, 26, 28, 31, 33];

/** 出来事ごとの譜面。数字は D5 からの半音(7 = A5、12 = D6、18 = G#6) */
export function score(cue: Cue, step = 0): Score {
  switch (cue) {
    case "tap":
      return {
        notes: phrase([24], { spacing: 0, voice: "glass", gain: 0.32, decay: 0.16, send: 0.2 }),
        air: [],
      };
    case "select":
      return {
        notes: phrase([19, 24], {
          spacing: 0.055,
          voice: "glass",
          gain: 0.32,
          fade: 0.85,
          decay: 0.75,
          send: 0.5,
          spread: 0.25,
        }),
        air: [],
      };
    case "back":
      return {
        notes: phrase([24, 19], {
          spacing: 0.06,
          voice: "glass",
          gain: 0.26,
          fade: 0.8,
          decay: 0.55,
          send: 0.4,
          spread: 0.2,
        }),
        air: [],
      };
    case "confirm":
      return {
        notes: [
          ...phrase([0, 7, 14], {
            spacing: 0.014,
            voice: "bell",
            gain: 0.24,
            fade: 0.9,
            decay: 1.9,
            send: 0.6,
            spread: 0.5,
          }),
          ...phrase([16, 19, 23], {
            start: 0.1,
            spacing: 0.07,
            voice: "glass",
            gain: 0.13,
            fade: 0.8,
            decay: 0.9,
            send: 0.7,
            spread: 0.6,
          }),
        ],
        air: [],
      };
    case "recognized":
      return {
        notes: phrase([0, 7, 14, 18, 23], {
          start: 0.06,
          spacing: 0.085,
          voice: "bell",
          gain: 0.24,
          fade: 0.88,
          decay: 2.4,
          send: 0.75,
          spread: 0.7,
        }),
        air: [{ at: 0, from: 700, to: 5200, duration: 0.6, gain: 0.3 }],
      };
    case "begin":
      return {
        notes: phrase([9, 14], {
          spacing: 0.08,
          voice: "glass",
          gain: 0.26,
          decay: 0.8,
          send: 0.55,
          spread: 0.3,
        }),
        air: [{ at: 0, from: 1200, to: 3600, duration: 0.35, gain: 0.18 }],
      };
    case "shutter": {
      const note = LADDER[Math.min(Math.max(step, 0), LADDER.length - 1)] ?? 12;
      return {
        notes: phrase([note], { spacing: 0, voice: "glass", gain: 0.4, decay: 0.45, send: 0.45 }),
        air: [],
      };
    }
    case "registered":
      return {
        notes: [
          ...phrase([0, 4, 7, 11, 14], {
            spacing: 0.035,
            voice: "bell",
            gain: 0.2,
            fade: 0.92,
            decay: 3,
            send: 0.8,
            spread: 0.8,
          }),
          ...phrase([24, 31], {
            start: 0.38,
            spacing: 0.1,
            voice: "glass",
            gain: 0.11,
            decay: 1.4,
            send: 0.85,
            spread: 0.6,
          }),
        ],
        air: [{ at: 0, from: 500, to: 7000, duration: 0.9, gain: 0.32 }],
      };
    case "notice":
      return {
        notes: phrase([7, 3], { spacing: 0.12, voice: "bell", gain: 0.24, decay: 1.1, send: 0.55 }),
        air: [],
      };
    case "failed":
      return {
        notes: phrase([-12, -9], {
          spacing: 0.012,
          voice: "bell",
          gain: 0.28,
          fade: 0.7,
          decay: 0.9,
          send: 0.35,
        }),
        air: [],
      };
    case "remove":
      return {
        notes: phrase([19, 14, 7], {
          spacing: 0.075,
          voice: "glass",
          gain: 0.24,
          fade: 0.8,
          decay: 0.8,
          send: 0.65,
          spread: 0.4,
        }),
        air: [],
      };
  }
}

/** 部分音: 周波数の比、音量の比、減衰の速さの比 */
const GLASS_PARTIALS = [
  { ratio: 1, gain: 1, decay: 1, attack: 0.002 },
  { ratio: 2.756, gain: 0.16, decay: 0.32, attack: 0.001 },
  { ratio: 5.404, gain: 0.06, decay: 0.12, attack: 0.001 },
];
/** glass のうねり(Hz)。音の高さに関係なく同じ速さで揺れるよう、比ではなく差で足す */
const SHIMMER_HZ = 4.5;
/** 音量のつまみが最大のときの全体の大きさ。いちばん大きい音でリミッターに軽く当たる程度 */
const MASTER_GAIN = 1.5;
/** 合成する上限。これより高い部分音は鳴らさない */
const MAX_HZ = 16000;

/**
 * 残響のインパルス応答。減衰するノイズを、時間がたつほど高い音から消えるように丸める。
 * `seconds` で -60 dB になる。左右は別のノイズにして広がりを出す。
 */
export function impulseResponse(context: BaseAudioContext, seconds: number): AudioBuffer {
  const rate = context.sampleRate;
  const length = Math.max(1, Math.floor(rate * seconds));
  const buffer = context.createBuffer(2, length, rate);
  const predelay = Math.min(length - 1, Math.floor(rate * 0.012));
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let low = 0;
    for (let i = predelay; i < length; i++) {
      const t = (i - predelay) / rate;
      const progress = Math.min(1, t / seconds);
      // 1 次のローパス。係数を小さくしていくと、高い音から先に消える
      low += (0.9 - 0.75 * progress) * (Math.random() * 2 - 1 - low);
      data[i] = low * Math.exp((-6.9 * t) / seconds);
    }
  }
  return buffer;
}

/**
 * 効果音を鳴らす音の経路。
 * 音 → 乾いた音 ─┬→ 明るさ(ローパス) → 音量 → リミッター → 出力
 *      └→ 残響へ送る → 低音を切る → 残響 → 残響の量 ─┘
 */
export class SoundGraph {
  private readonly master: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly dry: GainNode;
  private readonly send: GainNode;
  private readonly convolver: ConvolverNode;
  private readonly wet: GainNode;
  private noise: AudioBuffer | null = null;
  private reverbSeconds = 0;
  private pitch = 0;

  constructor(
    private readonly context: BaseAudioContext,
    options: SoundSettings,
  ) {
    const limiter = new DynamicsCompressorNode(context, {
      threshold: -10,
      knee: 8,
      ratio: 6,
      attack: 0.003,
      release: 0.3,
    });
    limiter.connect(context.destination);
    this.master = new GainNode(context, { gain: 0 });
    this.master.connect(limiter);
    this.tone = new BiquadFilterNode(context, { type: "lowpass", Q: 0.4 });
    this.tone.connect(this.master);
    this.dry = new GainNode(context);
    this.dry.connect(this.tone);

    this.send = new GainNode(context);
    const lowCut = new BiquadFilterNode(context, { type: "highpass", frequency: 280 });
    this.convolver = new ConvolverNode(context);
    this.wet = new GainNode(context, { gain: 0 });
    this.send.connect(lowCut).connect(this.convolver).connect(this.wet).connect(this.tone);

    this.configure(options, true);
  }

  configure(options: SoundSettings, immediate = false) {
    const now = this.context.currentTime;
    const set = (param: AudioParam, value: number) => {
      if (immediate) param.setValueAtTime(value, now);
      else param.setTargetAtTime(value, now, 0.05);
    };
    // 耳に聞こえる大きさに近づけるため、つまみの値を 2 乗する
    set(this.master.gain, options.volume ** 2 * MASTER_GAIN);
    set(this.tone.frequency, 1500 * 12 ** options.brightness);
    set(this.wet.gain, options.reverb * 1.1);
    set(this.dry.gain, 1 - options.reverb * 0.3);
    this.pitch = options.pitch;
    if (Math.abs(options.reverbSeconds - this.reverbSeconds) > 0.01) {
      this.reverbSeconds = options.reverbSeconds;
      this.convolver.buffer = impulseResponse(this.context, options.reverbSeconds);
    }
  }

  /** `when` は AudioContext の時刻。省略するとすぐ鳴らす */
  play(cue: Cue, step = 0, when = this.context.currentTime + 0.005) {
    const { notes, air } = score(cue, step);
    for (const note of notes) {
      const out = this.output(note.pan, note.send);
      const hz = toHz(note.note, this.pitch);
      const at = when + note.at;
      const sources =
        note.voice === "glass"
          ? this.glass(hz, at, note.gain, note.decay, out)
          : this.bell(hz, at, note.gain, note.decay, out);
      this.releaseWhenDone(sources, out);
    }
    for (const a of air) {
      const out = this.output(0, 0.85);
      this.releaseWhenDone([this.breath(a, when + a.at, out)], out);
    }
  }

  /** 1 音分の出口。左右を決め、乾いた音と残響へ分ける */
  private output(pan: number, send: number) {
    const panner = new StereoPannerNode(this.context, { pan });
    const toReverb = new GainNode(this.context, { gain: send });
    panner.connect(this.dry);
    panner.connect(toReverb).connect(this.send);
    return { input: panner, nodes: [panner, toReverb] };
  }

  /** いちばん最後に止まる音源が止まったら、つないだ経路を外す */
  private releaseWhenDone(
    sources: { node: AudioScheduledSourceNode; end: number }[],
    out: { nodes: AudioNode[] },
  ) {
    const last = sources.reduce<(typeof sources)[number] | null>(
      (a, b) => (a && a.end >= b.end ? a : b),
      null,
    );
    if (!last) return;
    last.node.onended = () => {
      for (const node of out.nodes) node.disconnect();
    };
  }

  private envelope(at: number, peak: number, attack: number, length: number) {
    const env = new GainNode(this.context, { gain: 0 });
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(peak, at + attack);
    env.gain.exponentialRampToValueAtTime(Math.max(peak * 0.001, 1e-6), at + attack + length);
    return env;
  }

  private sine(hz: number, at: number, end: number, env: GainNode) {
    const osc = new OscillatorNode(this.context, { frequency: hz });
    osc.connect(env);
    osc.start(at);
    osc.stop(end);
    return { node: osc, end };
  }

  private glass(hz: number, at: number, gain: number, decay: number, out: { input: AudioNode }) {
    const sources: { node: AudioScheduledSourceNode; end: number }[] = [];
    for (const p of GLASS_PARTIALS) {
      const f = hz * p.ratio;
      if (f > MAX_HZ) continue;
      const length = decay * p.decay;
      const env = this.envelope(at, gain * p.gain, p.attack, length);
      env.connect(out.input);
      sources.push(this.sine(f, at, at + p.attack + length + 0.02, env));
    }
    // 基音のすぐ隣に小さな音を重ねて、ゆっくりうねらせる
    const length = decay * 0.85;
    const env = this.envelope(at, gain * 0.5, 0.002, length);
    env.connect(out.input);
    sources.push(this.sine(hz + SHIMMER_HZ, at, at + 0.002 + length + 0.02, env));
    return sources;
  }

  private bell(hz: number, at: number, gain: number, decay: number, out: { input: AudioNode }) {
    const end = at + 0.004 + decay + 0.02;
    // 変調する音。鳴り始めだけ深くかけて、鈴らしい倍音を出す
    const modulator = new OscillatorNode(this.context, { frequency: hz * 3.5 });
    const depth = new GainNode(this.context, { gain: 0 });
    const deepest = hz * 3.5 * 0.9;
    depth.gain.setValueAtTime(deepest, at);
    depth.gain.exponentialRampToValueAtTime(deepest * 0.01, at + Math.max(0.05, decay * 0.2));
    modulator.connect(depth);
    modulator.start(at);
    modulator.stop(end);

    const sources: { node: AudioScheduledSourceNode; end: number }[] = [{ node: modulator, end }];
    const voices = [
      { f: hz, gain: 1, decay: 1 },
      { f: hz + 2.2, gain: 0.35, decay: 0.9 },
      { f: hz * 2, gain: 0.08, decay: 0.6 },
    ];
    for (const v of voices) {
      if (v.f > MAX_HZ) continue;
      const env = this.envelope(at, gain * v.gain, 0.004, decay * v.decay);
      env.connect(out.input);
      const carrier = new OscillatorNode(this.context, { frequency: v.f });
      if (v.f !== hz * 2) depth.connect(carrier.frequency);
      carrier.connect(env);
      carrier.start(at);
      carrier.stop(end);
      sources.push({ node: carrier, end });
    }
    return sources;
  }

  private breath(a: Air, at: number, out: { input: AudioNode }) {
    const end = at + a.duration * 1.4;
    const source = new AudioBufferSourceNode(this.context, { buffer: this.noiseBuffer() });
    const band = new BiquadFilterNode(this.context, {
      type: "bandpass",
      Q: 2.5,
      frequency: a.from,
    });
    band.frequency.setValueAtTime(a.from, at);
    band.frequency.exponentialRampToValueAtTime(a.to, at + a.duration);
    const env = new GainNode(this.context, { gain: 0 });
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(a.gain, at + a.duration * 0.55);
    env.gain.exponentialRampToValueAtTime(a.gain * 0.001, end);
    source.connect(band).connect(env).connect(out.input);
    source.start(at, Math.random());
    source.stop(end + 0.02);
    return { node: source, end: end + 0.02 };
  }

  /** 左右で別の白色ノイズ(2 秒)。息の音で使い回す */
  private noiseBuffer() {
    if (!this.noise) {
      const rate = this.context.sampleRate;
      this.noise = this.context.createBuffer(2, rate * 2, rate);
      for (let channel = 0; channel < 2; channel++) {
        const data = this.noise.getChannelData(channel);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
    }
    return this.noise;
  }
}
