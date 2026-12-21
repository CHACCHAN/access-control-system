import { DEFAULT_SETTINGS } from "@acs/contracts";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useSettings } from "../../features/settings/SettingsProvider";
import { hexToRgb, mixRgb, type Rgb } from "./color";

export interface Palette {
  field: Rgb;
  deep: Rgb;
  paper: Rgb;
}

/** 設定の 3 色を、WebGL や SVG フィルターで使える形にして返す */
export function usePalette(): Palette {
  const appearance = useSettings()?.appearance ?? DEFAULT_SETTINGS.appearance;
  const { fieldColor, deepColor, paperColor } = appearance;
  return useMemo(
    () => ({ field: hexToRgb(fieldColor), deep: hexToRgb(deepColor), paper: hexToRgb(paperColor) }),
    [fieldColor, deepColor, paperColor],
  );
}

const reducedMotionQuery = "(prefers-reduced-motion: reduce)";
const subscribeReducedMotion = (onChange: () => void) => {
  const media = window.matchMedia(reducedMotionQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};

/** 動きを出してよいか。設定と OS の「動きを減らす」の両方を見る */
export function useMotion(): boolean {
  const enabled = useSettings()?.appearance.motion ?? true;
  const reduced = useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(reducedMotionQuery).matches,
  );
  return enabled && !reduced;
}

/** 設定の色とアニメーションの有無を :root に反映する */
export function ThemeVars() {
  const appearance = useSettings()?.appearance;
  const motion = useMotion();

  useEffect(() => {
    if (!appearance) return;
    const root = document.documentElement.style;
    root.setProperty("--color-field", appearance.fieldColor);
    root.setProperty("--color-deep", appearance.deepColor);
    root.setProperty("--color-paper", appearance.paperColor);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", appearance.fieldColor);
  }, [appearance]);

  useEffect(() => {
    document.documentElement.dataset.motion = motion ? "on" : "off";
  }, [motion]);

  return null;
}

/**
 * 写真を青焼きに刷り直す SVG フィルター。
 * 明るさに細かいノイズを足してから 5 段階に落とし、影の青・地の青・紙の白に割り当てる。
 * - `url(#cyano)`: メンバーの写真など、写真そのものを見せるとき
 * - `url(#cyano-backdrop)`: 背景に敷くとき。いちばん明るい所も紙の白までは上げず、
 *   上に載る白い文字が必ず読めるようにする
 */
export function CyanoFilter() {
  const { deep, field, paper } = usePalette();
  return (
    <svg aria-hidden="true" width="0" height="0" className="absolute">
      <CyanoFilterDef
        id="cyano"
        steps={[deep, mixRgb(deep, field, 0.55), field, mixRgb(field, paper, 0.5), paper]}
      />
      <CyanoFilterDef
        id="cyano-backdrop"
        steps={[
          deep,
          mixRgb(deep, field, 0.5),
          field,
          mixRgb(field, paper, 0.22),
          mixRgb(field, paper, 0.42),
        ]}
      />
      <LogoTintFilterDef id="cyano-logo" shadow={deep} ink={paper} />
      <LogoTintFilterDef id="cyano-logo-paper" shadow={deep} ink={field} />
    </svg>
  );
}

/**
 * 2 色構成のロゴ画像(影の青・紙の白)を、現在のテーマ色へノイズなしで写す SVG フィルター。
 * 青地では deep → paper、白地(.on-paper)では deep → field へ滑らかに写す。
 */
function LogoTintFilterDef({ id, shadow, ink }: { id: string; shadow: Rgb; ink: Rgb }) {
  const table = (channel: 0 | 1 | 2) => `${shadow[channel].toFixed(3)} ${ink[channel].toFixed(3)}`;
  return (
    <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
      <feColorMatrix
        type="matrix"
        values="0.3 0.59 0.11 0 0  0.3 0.59 0.11 0 0  0.3 0.59 0.11 0 0  0 0 0 1 0"
        result="gray"
      />
      <feComponentTransfer in="gray" result="norm">
        <feFuncR type="linear" slope="1.2" intercept="-0.13" />
        <feFuncG type="linear" slope="1.2" intercept="-0.13" />
        <feFuncB type="linear" slope="1.2" intercept="-0.13" />
      </feComponentTransfer>
      <feComponentTransfer in="norm">
        <feFuncR type="table" tableValues={table(0)} />
        <feFuncG type="table" tableValues={table(1)} />
        <feFuncB type="table" tableValues={table(2)} />
      </feComponentTransfer>
    </filter>
  );
}

function CyanoFilterDef({ id, steps }: { id: string; steps: Rgb[] }) {
  const table = (channel: 0 | 1 | 2) => steps.map((c) => c[channel].toFixed(3)).join(" ");
  return (
    <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
      <feColorMatrix
        type="matrix"
        values="0.3 0.59 0.11 0 0  0.3 0.59 0.11 0 0  0.3 0.59 0.11 0 0  0 0 0 1 0"
        result="gray"
      />
      <feComponentTransfer in="gray" result="contrast">
        <feFuncR type="linear" slope="1.25" intercept="-0.1" />
        <feFuncG type="linear" slope="1.25" intercept="-0.1" />
        <feFuncB type="linear" slope="1.25" intercept="-0.1" />
      </feComponentTransfer>
      <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="1" seed="7" />
      <feColorMatrix
        type="matrix"
        values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 0 1"
        result="noise"
      />
      <feComposite
        in="contrast"
        in2="noise"
        operator="arithmetic"
        k1="0"
        k2="1"
        k3="0.32"
        k4="-0.16"
      />
      <feColorMatrix type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1" />
      <feComponentTransfer>
        <feFuncR type="discrete" tableValues={table(0)} />
        <feFuncG type="discrete" tableValues={table(1)} />
        <feFuncB type="discrete" tableValues={table(2)} />
      </feComponentTransfer>
    </filter>
  );
}
