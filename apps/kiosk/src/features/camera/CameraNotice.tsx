import type { Settings } from "@acs/contracts";
import { TimeGauge } from "../../shared/TimeGauge";
import { useCamera } from "./useCamera";

/**
 * カメラがまだ映らないとき(starting / unavailable)に、カメラの枠の中に出す文。
 * 開き直しを待っている間は、次に開き直すまでの残りを枠の下端の線で示す。
 */
export function CameraNotice({ text }: { text: Settings["kioskText"] }) {
  const { state, retry } = useCamera();
  if (state === "live") return null;
  return (
    <>
      <p className="absolute inset-0 grid place-items-center px-8 text-center text-xl text-haze">
        {state === "starting" ? text.cameraStarting : text.cameraUnavailable}
      </p>
      {state === "unavailable" && retry && (
        <TimeGauge key={retry.at} seconds={retry.seconds} endsAt={retry.at} />
      )}
    </>
  );
}
