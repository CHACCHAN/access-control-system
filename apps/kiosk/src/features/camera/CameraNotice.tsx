import type { Settings } from "@acs/contracts";
import { TimeGauge } from "../../shared/TimeGauge";
import { useCamera } from "./useCamera";

/** カメラ待機中の図版。細い経緯線に、衛星の軌道を重ねる */
function CelestialGlobe() {
  return (
    <svg
      viewBox="-210 -117 420 234"
      className="globe"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
    >
      <g transform="rotate(19)">
        <circle r="96" />
        <g opacity=".63" strokeWidth=".7">
          {[19, 37, 53, 67, 79, 88, 94].map((r) => (
            <ellipse key={r} rx={r} ry="96" />
          ))}
          {[-80, -70, -60, -50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50, 60, 70, 80].map(
            (lat) => {
              const a = (lat * Math.PI) / 180;
              const r = 96 * Math.cos(a);
              const y = 96 * Math.sin(a) * Math.cos(0.18);
              return <ellipse key={lat} cy={y} rx={r} ry={r * Math.sin(0.18)} />;
            },
          )}
        </g>
        <circle r="105" strokeDasharray="1 4" opacity=".65" />
      </g>
      <g transform="rotate(-19)">
        <ellipse rx="205" ry="39" strokeWidth="1.4" />
        <ellipse rx="196" ry="37" opacity=".6" />
        <circle className="satellite" r="5.5" fill="currentColor" />
      </g>
      <path
        fill="currentColor"
        d="M122 -82q1 15 16 16-15 1-16 16-1-15-16-16 15-1 16-16M-142 -21v16m-8-8h16M131 39v12m-6-6h12"
      />
    </svg>
  );
}

export function CameraNotice({ text }: { text: Settings["kioskText"] }) {
  const { state, retry } = useCamera();
  if (state === "live") return null;
  return (
    <div className="camera-notice">
      <CelestialGlobe />
      <p role="status">
        {state === "starting" ? text.cameraStarting : text.cameraUnavailable}
        {state === "unavailable" && retry && (
          <TimeGauge key={retry.at} seconds={retry.seconds} endsAt={retry.at} />
        )}
      </p>
    </div>
  );
}
