import {
  createContext,
  createElement,
  type ReactNode,
  use,
  useEffect,
  useRef,
  useState,
} from "react";
import { useSettings } from "../settings/SettingsProvider";
import type { VideoSize } from "./resolution";

export type CameraState = "starting" | "live" | "unavailable";

/** 次にカメラを開き直す予定 */
export interface CameraRetry {
  /** 開き直す時刻(Date.now() の値) */
  at: number;
  /** 待つ長さ(秒) */
  seconds: number;
}

/** 最後に映したカメラのこと */
export interface CameraInfo {
  /** カメラの名前。ブラウザが教えないときは空 */
  label: string;
  /** カメラが出せる最大の大きさ。ブラウザが getCapabilities を持たないときは null */
  max: VideoSize | null;
  /** 映したときに届いた映像の大きさ */
  actual: VideoSize;
}

interface CameraValue {
  video: HTMLVideoElement;
  state: CameraState;
  /** unavailable で開き直しを待っている間だけ入る。開き直している最中は null */
  retry: CameraRetry | null;
  /**
   * 最後に映したカメラのこと。一度も映していなければ null。設定画面が、選べる映像の大きさを決めるのに使う。
   * 映らなくなっても消さない(保存してカメラを開き直す間に、選べる大きさが揺れないように)
   */
  info: CameraInfo | null;
}

type CameraStatus = Omit<CameraValue, "video">;

/** トラックからカメラが出せる最大の大きさを読む。読めなければ null */
function readMax(track: MediaStreamTrack): VideoSize | null {
  if (typeof track.getCapabilities !== "function") return null;
  const { width, height } = track.getCapabilities();
  return width?.max && height?.max ? { width: width.max, height: height.max } : null;
}

const CameraContext = createContext<CameraValue | null>(null);

/**
 * カメラ映像を受ける video 要素を 1 つだけ作り、画面をまたいで共有する
 * (待ち受けと顔の登録を行き来しても、カメラを開き直さない)。
 * 画面には直接出さず、青焼きの描画(CyanotypeCamera)と顔認識がここから読む。
 *
 * 開けなかったときや、途中でカメラが抜けた・映像が止まったときは、
 * 設定 camera.retrySeconds だけ待って開き直す。カメラがつながったことに気づいたら待たずに開き直す。
 */
export function CameraProvider({ children }: { children: ReactNode }) {
  const [video] = useState(() => {
    const element = document.createElement("video");
    element.muted = true;
    element.playsInline = true;
    element.autoplay = true;
    return element;
  });
  const [status, setStatus] = useState<CameraStatus>({
    state: "starting",
    retry: null,
    info: null,
  });

  const camera = useSettings()?.camera ?? null;
  const width = camera?.resolution.width ?? null;
  const height = camera?.resolution.height ?? null;
  // 待つ長さは開き直すたびに最新の値を読む(変えてもカメラは開き直さない)
  const retrySeconds = useRef(camera?.retrySeconds ?? null);
  retrySeconds.current = camera?.retrySeconds ?? null;

  useEffect(() => {
    // 設定を読み込むまでは開かない
    if (width === null || height === null) return;
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      // 安全でないコンテキストなどで、そもそも使えない。開き直しても変わらないので待たない
      console.warn("[camera] このページではカメラを使えません(getUserMedia がありません)");
      setStatus((current) => ({ state: "unavailable", retry: null, info: current.info }));
      return;
    }

    let stopped = false;
    let stream: MediaStream | null = null;
    /** 開けた時刻。開けてすぐに途切れたときは、すぐには開き直さない */
    let openedAt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let muteTimer: ReturnType<typeof setTimeout> | undefined;
    let waiting = false;
    /** 開く試みの番号。古い試みの結果(遅れて届いた失敗など)は無視する */
    let attempt = 0;

    const delayMs = () => (retrySeconds.current ?? 0) * 1000;

    const release = () => {
      clearTimeout(muteTimer);
      for (const track of stream?.getTracks() ?? []) {
        track.onended = null;
        track.onmute = null;
        track.onunmute = null;
        track.stop();
      }
      stream = null;
      video.srcObject = null;
    };

    /** しばらく待ってから開き直す。待っている間は unavailable */
    const retryLater = (reason: unknown) => {
      attempt++;
      release();
      if (stopped) return;
      const seconds = retrySeconds.current ?? 0;
      console.warn(`[camera] カメラを使えません。${seconds} 秒後に開き直します`, reason);
      waiting = true;
      setStatus((current) => ({
        state: "unavailable",
        retry: { at: Date.now() + seconds * 1000, seconds },
        info: current.info,
      }));
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => void open(), seconds * 1000);
    };

    /** 映していたカメラが途切れた。続けて途切れているのでなければ、すぐに開き直す */
    const lost = (reason: string) => {
      if (stopped || !stream) return;
      if (Date.now() - openedAt < delayMs()) {
        retryLater(new Error(reason));
        return;
      }
      console.warn(`[camera] ${reason}。開き直します`);
      release();
      setStatus((current) => ({ state: "starting", retry: null, info: current.info }));
      void open();
    };

    const open = async () => {
      const mine = ++attempt;
      const isLatest = () => !stopped && mine === attempt;
      clearTimeout(retryTimer);
      waiting = false;
      // 開き直しを待っていたときは、成功するまで unavailable のままにする(すぐ失敗したときに文がちらつかないように)
      setStatus((current) =>
        current.state === "unavailable" ? { ...current, retry: null } : current,
      );
      try {
        const next = await media.getUserMedia({ video: { width, height }, audio: false });
        if (!isLatest()) {
          for (const track of next.getTracks()) track.stop();
          return;
        }
        stream = next;
        openedAt = Date.now();
        const [track] = next.getVideoTracks();
        if (!track || track.readyState === "ended") throw new Error("映像のトラックがありません");
        track.onended = () => lost("カメラの映像が途切れました");
        // 映像が届かない(muted)状態が続いたら、抜けたとみなして開き直す
        track.onmute = () => {
          clearTimeout(muteTimer);
          muteTimer = setTimeout(() => lost("カメラの映像が止まりました"), delayMs());
        };
        track.onunmute = () => clearTimeout(muteTimer);
        video.srcObject = next;
        await video.play();
        if (!isLatest()) return;
        setStatus({
          state: "live",
          retry: null,
          info: {
            label: track.label,
            max: readMax(track),
            actual: { width: video.videoWidth, height: video.videoHeight },
          },
        });
      } catch (error) {
        if (isLatest()) retryLater(error);
      }
    };

    // カメラが挿されたら、待ち時間の途中でもすぐに開き直す
    const onDeviceChange = () => {
      if (waiting) void open();
    };
    media.addEventListener("devicechange", onDeviceChange);

    setStatus((current) => ({ state: "starting", retry: null, info: current.info }));
    void open();

    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      media.removeEventListener("devicechange", onDeviceChange);
      release();
    };
  }, [video, width, height]);

  return createElement(CameraContext, { value: { video, ...status } }, children);
}

export function useCamera(): CameraValue {
  const value = use(CameraContext);
  if (!value) throw new Error("CameraProvider の外で使われています");
  return value;
}
