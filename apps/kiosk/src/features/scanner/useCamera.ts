import { useEffect, useState } from "react";

export type CameraState = "starting" | "live" | "unavailable";

/**
 * カメラ映像を受ける video 要素を 1 つだけ作って共有する。
 * 画面には直接出さず、青焼きの描画(CyanotypeCamera)や、今後の顔認識がここから読む。
 */
export function useCamera() {
  const [video] = useState(() => {
    const element = document.createElement("video");
    element.muted = true;
    element.playsInline = true;
    element.autoplay = true;
    return element;
  });
  const [state, setState] = useState<CameraState>("starting");

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;

    if (!navigator.mediaDevices?.getUserMedia) {
      setState("unavailable");
      return;
    }

    navigator.mediaDevices
      .getUserMedia({ video: { width: 640, height: 480 }, audio: false })
      .then(async (s) => {
        if (cancelled) {
          for (const track of s.getTracks()) track.stop();
          return;
        }
        stream = s;
        video.srcObject = s;
        await video.play();
        setState("live");
      })
      .catch((error: unknown) => {
        console.warn("[camera] カメラを使えません", error);
        if (!cancelled) setState("unavailable");
      });

    return () => {
      cancelled = true;
      for (const track of stream?.getTracks() ?? []) track.stop();
      video.srcObject = null;
    };
  }, [video]);

  return { video, state };
}
