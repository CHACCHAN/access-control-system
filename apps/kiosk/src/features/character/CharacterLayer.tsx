import type { Settings } from "@acs/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Palette } from "../../shared/theme/Theme";
import { sound } from "../sound/sound";
import type { FaceSpot } from "./look";
import { type CharacterCue, stageOptions } from "./options";
import { CharacterStage, type PokeListener } from "./stage";

interface Props {
  character: Settings["character"];
  /** 青焼きの網点の大きさ(CSS ピクセル。「見た目」の設定) */
  grainSize: number;
  palette: Palette;
  motion: boolean;
  /** true の間は描くのを止める(画面を消している間など) */
  paused: boolean;
  /** false の間は掴めない(本人確認の画面などでボタンを押しやすくするため) */
  grabbable: boolean;
  /** 本人確認の画面を出している */
  attention: boolean;
  /**
   * 定位置へ行く(本人確認の画面・メンバーの操作の画面を出している間)。場所は画面の部品の印
   * (data-character-home・data-character-home-floor)から測る
   */
  home?: boolean;
  /** 最後に起きた出来事(状態が変わったなど)。id が変わるたびに演じる */
  cue: CharacterCue | null;
  /** 前に立った人の顔の位置(映像の中。鏡に映した向き)。いなければ null */
  gaze: FaceSpot | null;
  /** ルールの代わりに出すモデルの ID(設定画面のプレビュー)。null ならルールどおり */
  forcedModel?: string | null;
  /** 体を押してすぐ離したときに呼ぶ(いま出ているモデルの ID を渡す) */
  onPoke?: PokeListener;
  /**
   * キオスクの画面の部品(data-character-spot / data-character-ledge)へ寄り道する。
   * 画面全体に重ねたときだけ(設定画面のプレビューではしない)
   */
  liveInUi?: boolean;
  /** canvas の置き方。省くと画面全体に重ねる */
  className?: string;
}

const FULL_SCREEN = "pointer-events-none fixed inset-0 z-35 size-full";

/**
 * 画面全体に重ねる、キャラクタの透明な層。押しても下の画面に届く(pointer-events: none)。
 * キャラクタの体を押したときだけ、舞台がページ全体で受けて掴む。
 * 設定画面のプレビューでは、className で小さな枠の中に置く。
 * Three.js ごと遅れて読み込む(React.lazy)ので、default で書き出す
 */
export default function CharacterLayer({
  character,
  grainSize,
  palette,
  motion,
  paused,
  grabbable,
  attention,
  home = false,
  cue,
  gaze,
  forcedModel = null,
  onPoke,
  liveInUi = false,
  className = FULL_SCREEN,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<CharacterStage | null>(null);
  /** WebGL のコンテキストが戻るたびに増やし、舞台を作り直す */
  const [restored, setRestored] = useState(0);
  const options = useMemo(
    () => stageOptions(character, grainSize, palette, motion),
    [character, grainSize, palette, motion],
  );
  const latest = useRef({
    options,
    paused,
    grabbable,
    attention,
    home,
    gaze,
    forcedModel,
    onPoke,
    liveInUi,
  });
  latest.current = {
    options,
    paused,
    grabbable,
    attention,
    home,
    gaze,
    forcedModel,
    onPoke,
    liveInUi,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onLost = (event: Event) => {
      event.preventDefault();
      console.warn("[character] WebGL のコンテキストを失いました。戻るまでキャラクタを出しません");
    };
    const onRestored = () => setRestored((n) => n + 1);
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);

    let stage: CharacterStage | null = null;
    try {
      stage = new CharacterStage(canvas);
      stage.setForcedModel(latest.current.forcedModel);
      stage.setLiveInUi(latest.current.liveInUi);
      stage.configure(latest.current.options);
      stage.setPaused(latest.current.paused);
      stage.setGrabbable(latest.current.grabbable);
      stage.setAttention(latest.current.attention);
      stage.setHome(latest.current.home);
      stage.setGaze(latest.current.gaze);
      stage.setVoice(sound);
      // 呼ぶ関数は描き直すたびに替わるので、いまのものを呼ぶ
      stage.setPokeListener((model) => latest.current.onPoke?.(model));
      if (restored > 0) console.info("[character] WebGL のコンテキストが戻りました");
    } catch (error) {
      // WebGL2 が使えないなど。画面のほかの部分はそのまま動かす
      console.warn("[character] キャラクタを描けません", error);
    }
    stageRef.current = stage;
    return () => {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      stage?.dispose();
      stageRef.current = null;
    };
  }, [restored]);

  useEffect(() => {
    stageRef.current?.configure(options);
  }, [options]);

  useEffect(() => {
    stageRef.current?.setPaused(paused);
  }, [paused]);

  useEffect(() => {
    stageRef.current?.setGrabbable(grabbable);
  }, [grabbable]);

  useEffect(() => {
    stageRef.current?.setAttention(attention);
  }, [attention]);

  useEffect(() => {
    stageRef.current?.setHome(home);
  }, [home]);

  useEffect(() => {
    stageRef.current?.setForcedModel(forcedModel);
  }, [forcedModel]);

  useEffect(() => {
    stageRef.current?.setLiveInUi(liveInUi);
  }, [liveInUi]);

  // 同じ出来事を 2 度演じないよう、演じた印を覚えておく(舞台を作り直したときも演じ直さない)
  const played = useRef<number | null>(cue?.id ?? null);
  useEffect(() => {
    if (!cue || cue.id === played.current) return;
    played.current = cue.id;
    stageRef.current?.cue(cue);
  }, [cue]);

  const gazeX = gaze?.x;
  const gazeY = gaze?.y;
  useEffect(() => {
    stageRef.current?.setGaze(
      gazeX === undefined || gazeY === undefined ? null : { x: gazeX, y: gazeY },
    );
  }, [gazeX, gazeY]);

  return <canvas ref={canvasRef} className={className} />;
}
