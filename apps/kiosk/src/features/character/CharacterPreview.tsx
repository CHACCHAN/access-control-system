import {
  ATTENDANCE_STATUSES,
  type AttendanceStatus,
  DEFAULT_SETTINGS,
  type SettingKey,
  type Settings,
  settingsSections,
} from "@acs/contracts";
import {
  lazy,
  type ReactNode,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMotion, usePalette } from "../../shared/theme/Theme";
import { DraftValues } from "../settings/draft";
import { useDraftModels } from "../settings/fields/CharacterModelInput";
import { formFields } from "../settings/schemaForm";
import type { CharacterCue } from "./options";

const CharacterLayer = lazy(() => import("./CharacterLayer"));

type CharacterSettings = Settings["character"];
type GestureName = CharacterSettings["confirmGesture"];

const FIELDS = Object.keys(DEFAULT_SETTINGS.character) as (keyof CharacterSettings)[];

/** たたんだかどうかを覚えておく(ページを移っても、読み込み直しても同じにする) */
const OPEN_KEY = "acs.settings.characterPreview";
function savedOpen() {
  try {
    return sessionStorage.getItem(OPEN_KEY) !== "closed";
  } catch {
    return true;
  }
}
function saveOpen(open: boolean) {
  try {
    sessionStorage.setItem(OPEN_KEY, open ? "open" : "closed");
  } catch {
    // 覚えられなくても困らない
  }
}

/** しぐさの選択肢(「なにもしない」を除く)。名前は設定の項目と同じものを使う */
function gestureOptions(): { value: GestureName; label: string }[] {
  const node = formFields.get("character.confirmGesture")?.node;
  if (node?.kind !== "enum") return [];
  return node.options
    .filter((o) => o.value !== "none")
    .map((o) => ({ value: o.value as GestureName, label: o.label }));
}

const screenAspect = () => window.innerWidth / Math.max(1, window.innerHeight);

/** 画面(キオスク)の縦横の比。設定画面もキオスクの画面で開くので、窓の比を使う */
function useScreenAspect() {
  const [aspect, setAspect] = useState(screenAspect);
  useEffect(() => {
    const onResize = () => setAspect(screenAspect());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return aspect;
}

/** 中身を縦にスクロールする、いちばん近い祖先 */
function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  }
  return null;
}

/**
 * 上に固定した欄を、スクロールする箱の上の端(ヘッダのすぐ下)にぴったり付ける。
 * sticky の top: 0 は箱の上の内側の余白(padding)の分だけ下で止まり、その間から
 * 後ろの項目が透けて見えるので、その余白の分だけ上にずらす。
 * あわせて、欄の高さだけスクロールする箱の上に余白をとる。項目へ移ったとき
 * (Tab で動いた・さがした項目を開いたなど)に、その項目が固定した欄の下に隠れないように。
 * 欄(開いたときとたたんだときで別の要素)が替わったら測り直す
 */
function useStickyBar(element: HTMLElement | null) {
  useEffect(() => {
    const scroller = element && scrollParent(element);
    if (!element || !scroller) return;
    const update = () => {
      element.style.top = `-${getComputedStyle(scroller).paddingTop}`;
      scroller.style.scrollPaddingTop = `${element.offsetHeight + 16}px`;
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    observer.observe(scroller);
    return () => {
      observer.disconnect();
      scroller.style.scrollPaddingTop = "";
    };
  }, [element]);
}

/** プレビューの下に出す、触り方の説明(ここでは、押してもひとことはしゃべらない) */
function touchHint(click: boolean, grab: boolean) {
  if (click && grab)
    return "体を押すとしぐさをします。押さえたまま動かすと、掴んで振ったり投げたりできます";
  if (click) return "体を押すとしぐさをします";
  if (grab) return "体を掴んで、振ったり投げたりできます";
  return null;
}

/**
 * キャラクタの設定を、保存する前の値で試すプレビュー。キャラクタの各ページの上に固定する。
 * キオスクと同じ縦横の比の小さな画面に、同じ舞台(CharacterStage)で描くので、
 * 大きさ・歩く範囲・足もとの高さも、キオスクと同じ割合で見える。体を掴んで投げることもできる
 */
export function CharacterPreview() {
  const draft = useContext(DraftValues);
  const palette = usePalette();
  const motion = useMotion();
  const aspect = useScreenAspect();
  const models = useDraftModels();
  const [open, setOpen] = useState(savedOpen);
  const [attention, setAttention] = useState(false);
  const [cue, setCue] = useState<CharacterCue | null>(null);
  const [forcedModel, setForcedModel] = useState<string | null>(null);
  const [bar, setBar] = useState<HTMLElement | null>(null);
  useStickyBar(bar);

  // 下書きの値を集めて確かめる。入力の途中でまちがっている間は、前の正しい値で動かす
  const raw = JSON.stringify(
    Object.fromEntries(FIELDS.map((f) => [f, draft(`character.${f}` as SettingKey)])),
  );
  const parsed = useMemo(() => settingsSections.character.schema.safeParse(JSON.parse(raw)), [raw]);
  const lastValid = useRef<CharacterSettings>(DEFAULT_SETTINGS.character);
  if (parsed.success) lastValid.current = parsed.data;
  const character = parsed.success ? parsed.data : lastValid.current;

  const grainSize = Number(draft("appearance.grainSize")) || DEFAULT_SETTINGS.appearance.grainSize;
  const labels = (draft("status.labels") ?? DEFAULT_SETTINGS.status.labels) as Record<
    AttendanceStatus,
    string
  >;
  const forced = models.some((m) => m.id === forcedModel) ? forcedModel : null;

  const toggle = (next: boolean) => {
    setOpen(next);
    saveOpen(next);
  };

  const hint = motion ? touchHint(character.click, character.grab) : null;

  if (!open) {
    return (
      <section
        ref={setBar}
        aria-label="キャラクタのプレビュー"
        className="sticky top-0 z-20 -mx-14 mt-8 flex items-center gap-4 border-b border-field/20 bg-paper px-14 py-3"
      >
        <p className="text-lg font-medium">プレビュー</p>
        <button type="button" className="btn px-4 py-1" onClick={() => toggle(true)}>
          開く
        </button>
      </section>
    );
  }

  return (
    <section
      ref={setBar}
      aria-label="キャラクタのプレビュー"
      className="sticky top-0 z-20 -mx-14 mt-8 flex gap-6 border-b border-field/20 bg-paper px-14 py-4"
    >
      <div
        className="relative h-60 shrink-0 overflow-hidden rounded-[3px] bg-field"
        style={{ aspectRatio: aspect }}
      >
        <Suspense fallback={null}>
          <CharacterLayer
            character={character}
            grainSize={grainSize}
            palette={palette}
            motion={motion}
            paused={false}
            grabbable
            attention={attention}
            cue={cue}
            gaze={null}
            forcedModel={forced}
            className="pointer-events-none absolute inset-0 size-full"
          />
        </Suspense>
      </div>

      <div className="grid min-w-0 flex-1 content-start gap-3">
        <Row label="しぐさ">
          {gestureOptions().map((g) => (
            <button
              key={g.value}
              type="button"
              className="btn px-3 py-1"
              onClick={() => setCue({ id: Date.now(), gesture: g.value })}
            >
              {g.label}
            </button>
          ))}
        </Row>
        <Row label="場面">
          <button
            type="button"
            aria-pressed={attention}
            className={`btn px-3 py-1 ${attention ? "btn-solid" : ""}`}
            onClick={() => setAttention((on) => !on)}
          >
            本人確認の画面
          </button>
          {ATTENDANCE_STATUSES.map((status) => (
            <button
              key={status}
              type="button"
              className="btn px-3 py-1"
              onClick={() => {
                // キオスクと同じく、状態を選ぶと本人確認の画面は閉じる
                setAttention(false);
                setCue({ id: Date.now(), status });
              }}
            >
              {labels[status]}を選ぶ
            </button>
          ))}
        </Row>
        <Row label="モデル">
          <button
            type="button"
            aria-pressed={forced === null}
            className={`btn px-3 py-1 ${forced === null ? "btn-solid" : ""}`}
            onClick={() => setForcedModel(null)}
          >
            ルールどおり
          </button>
          {models.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={forced === m.id}
              className={`btn px-3 py-1 ${forced === m.id ? "btn-solid" : ""}`}
              onClick={() => setForcedModel(m.id)}
            >
              {m.name}
            </button>
          ))}
        </Row>
        <div className="text-base text-field/70">
          {!parsed.success && <p>入力にまちがいがある間は、その前の値で動かしています</p>}
          {!character.enabled && (
            <p>「キャラクタを出す」がオフなので、キオスクには出ません(ここには出します)</p>
          )}
          {hint && <p>{hint}</p>}
        </div>
      </div>

      <button type="button" className="btn self-start px-4 py-1" onClick={() => toggle(false)}>
        たたむ
      </button>
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="grid min-w-0 grid-cols-[4rem_minmax(0,1fr)] items-start gap-2">
      {/* 浮かせた legend は、ふつうの格子の 1 列目になる */}
      <legend className="float-left pt-1 text-field/70">{label}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
}
