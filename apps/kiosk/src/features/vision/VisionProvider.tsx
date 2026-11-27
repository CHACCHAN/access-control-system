import { FACE_MODELS, HAND_MODELS, type VisionModelsStatus } from "@acs/contracts";
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "../../api";
import { useServerEvent } from "../../shared/serverEvents";
import { useSettings } from "../settings/SettingsProvider";
import type { AnalyzeOptions, AnalyzeResult, WorkerRequest, WorkerResponse } from "./protocol";

/** 顔認識の準備の段階 */
export type VisionState =
  /** サーバーがモデルを用意している(取得中・失敗を含む) */
  | { phase: "models"; models: VisionModelsStatus }
  /** キオスクがモデルを読み込んでいる */
  | { phase: "loading" }
  /** hands: 手の形も判定できる */
  | { phase: "ready"; threads: number; hands: boolean }
  | { phase: "error"; message: string };

interface VisionContextValue {
  state: VisionState;
  /**
   * 映像のいまの 1 コマを解析する。準備ができていない・映像がまだないときは null。
   * 呼び出しは 1 つずつ順番に処理する。
   */
  analyze: (
    video: HTMLVideoElement,
    options?: Partial<AnalyzeOptions>,
  ) => Promise<AnalyzeResult | null>;
}

const VisionContext = createContext<VisionContextValue | null>(null);

const modelUrl = (name: string) => new URL(`/api/vision/models/${name}`, location.origin).href;

type Pending = { resolve: (value: WorkerResponse) => void };

/**
 * 顔認識の Worker を 1 つだけ動かし、キオスクと顔の登録の画面で共有する。
 * サーバーのモデルがそろったら読み込み、設定のスレッド数が変わったら読み込み直す。
 * Worker が失敗したら、設定 vision.restartSeconds だけ待って作り直す。
 */
export function VisionProvider({ children }: { children: ReactNode }) {
  const settings = useSettings();
  const [models, setModels] = useState<VisionModelsStatus>({ state: "checking" });
  const [handModels, setHandModels] = useState<VisionModelsStatus>({ state: "checking" });
  const [engine, setEngine] = useState<VisionState>({ phase: "loading" });
  const workerRef = useRef<Worker | null>(null);
  const pending = useRef(new Map<number, Pending>());
  const nextId = useRef(1);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const refreshModels = useCallback(async () => {
    try {
      const [faces, hands] = await Promise.all([
        api.vision.models.$get(),
        api.vision["hand-models"].$get(),
      ]);
      if (faces.ok) setModels(await faces.json());
      if (hands.ok) setHandModels(await hands.json());
    } catch {
      // 接続が戻ったときに取り直す
    }
  }, []);
  useServerEvent({
    onOpen: refreshModels,
    onEvent: (event) => {
      if (event.type === "vision.models") setModels(event.status);
      if (event.type === "vision.handModels") setHandModels(event.status);
    },
  });

  const send = useCallback((request: WorkerRequest, transfer: Transferable[] = []) => {
    const worker = workerRef.current;
    if (!worker) return Promise.reject(new Error("顔認識が動いていません"));
    return new Promise<WorkerResponse>((resolve) => {
      pending.current.set(request.id, { resolve });
      worker.postMessage(request, transfer);
    });
  }, []);

  const threads = settings?.vision.threads ?? null;
  const modelsReady = models.state === "ready";
  // 手のモデルがあとから届いたら、読み込み直して手の判定も使えるようにする
  const handsReady = handModels.state === "ready";
  // 失敗したあと作り直した回数。増えると Worker を作り直す
  const [restarts, setRestarts] = useState(0);
  const restartSeconds = settings?.vision.restartSeconds ?? null;

  useEffect(() => {
    if (!modelsReady || threads === null) return;
    if (restarts > 0) console.info(`[vision] 顔認識を準備し直します(${restarts} 回目)`);
    let cancelled = false;
    const worker = new Worker(new URL("./face.worker.ts", import.meta.url), { type: "module" });
    workerRef.current = worker;
    worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
      pending.current.get(data.id)?.resolve(data);
      pending.current.delete(data.id);
    };
    worker.onerror = (event) => {
      if (cancelled) return;
      const message = event.message || "顔認識が止まりました";
      console.warn("[vision] 顔認識の Worker でエラーが起きました", message);
      // 返事を待っている要求は、もう返ってこないものとして失敗にする(解析のループを止めないため)
      for (const { resolve } of pending.current.values())
        resolve({ type: "error", id: 0, message });
      pending.current.clear();
      setEngine({ phase: "error", message });
    };

    setEngine({ phase: "loading" });
    const id = nextId.current++;
    void send({
      type: "init",
      id,
      threads,
      models: {
        detector: modelUrl(FACE_MODELS.detector),
        landmarks: modelUrl(FACE_MODELS.landmarks),
        recognizer: modelUrl(FACE_MODELS.recognizer),
        hands: handsReady
          ? { palm: modelUrl(HAND_MODELS.palm), handpose: modelUrl(HAND_MODELS.handpose) }
          : undefined,
      },
    }).then((response) => {
      if (cancelled) return;
      if (response.type === "ready") {
        setEngine({ phase: "ready", threads: response.threads, hands: response.hands });
      } else if (response.type === "error")
        setEngine({ phase: "error", message: response.message });
    });

    return () => {
      cancelled = true;
      worker.terminate();
      workerRef.current = null;
      for (const { resolve } of pending.current.values()) {
        resolve({ type: "error", id: 0, message: "顔認識を止めました" });
      }
      pending.current.clear();
    };
  }, [modelsReady, handsReady, threads, send, restarts]);

  // 失敗したら、設定の時間をおいて Worker を作り直す(モデルの読み込みからやり直す)
  const failed = engine.phase === "error";
  useEffect(() => {
    if (!failed || restartSeconds === null) return;
    const timer = setTimeout(() => setRestarts((n) => n + 1), restartSeconds * 1000);
    return () => clearTimeout(timer);
  }, [failed, restartSeconds]);

  const live = useRef({ settings, engine });
  live.current = { settings, engine };

  const analyze = useCallback(
    (video: HTMLVideoElement, options: Partial<AnalyzeOptions> = {}) => {
      const run = async (): Promise<AnalyzeResult | null> => {
        const { settings, engine } = live.current;
        if (!settings || engine.phase !== "ready") return null;
        if (video.readyState < video.HAVE_CURRENT_DATA || video.videoWidth === 0) return null;
        const frame = await createImageBitmap(video);
        const response = await send(
          {
            type: "analyze",
            id: nextId.current++,
            frame,
            options: {
              inputSize: Number(settings.vision.detectionSize),
              scoreThreshold: settings.vision.detectionScore,
              minFaceWidthRatio: settings.recognition.minFaceWidthRatio,
              embed: true,
              maxFaces: settings.recognition.maxFaces,
              hands: false,
              hand: {
                palmScore: settings.gesture.palmScore,
                handConfidence: settings.gesture.handConfidence,
                fingerRatio: settings.gesture.fingerRatio,
                thumbMargin: settings.gesture.thumbMargin,
              },
              ...options,
            },
          },
          [frame],
        );
        if (response.type === "error") throw new Error(response.message);
        return response.type === "result" ? response.result : null;
      };
      const result = queue.current.then(run, run);
      queue.current = result.catch(() => {});
      return result;
    },
    [send],
  );

  const state: VisionState = modelsReady ? engine : { phase: "models", models };
  const value = useMemo(() => ({ state, analyze }), [state, analyze]);
  return <VisionContext value={value}>{children}</VisionContext>;
}

export function useVision() {
  const value = use(VisionContext);
  if (!value) throw new Error("VisionProvider の外で使われています");
  return value;
}
