import { type TtsSpeaker, ttsVoiceSchema } from "@acs/contracts";
import { use, useEffect, useState } from "react";
import { api } from "../../../api";
import { speak } from "../../sound/speech";
import { DraftValues } from "../draft";

type Load =
  | { state: "loading" }
  | { state: "ready"; speakers: TtsSpeaker[] }
  | { state: "error"; message: string };

const chip =
  "cursor-pointer rounded-[3px] border border-field/35 px-4 py-2 transition-colors has-checked:border-field has-checked:bg-field has-checked:text-paper has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-field";

/** 話者ごとにスタイルをまとめる(VOICEVOX の並び順のまま) */
function bySpeaker(speakers: TtsSpeaker[]) {
  const groups = new Map<string, TtsSpeaker[]>();
  for (const speaker of speakers) {
    groups.set(speaker.name, [...(groups.get(speaker.name) ?? []), speaker]);
  }
  return [...groups];
}

/**
 * VOICEVOX の声を選ぶ。上の段で話者を、下の段でスタイルを選ぶ。
 * VOICEVOX に届かないときは ID を直接入れられるようにする。
 */
export function SpeakerSelect(props: {
  id: string;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { id, value, onChange } = props;
  const draftValue = use(DraftValues);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [preview, setPreview] = useState<
    { state: "idle" | "loading" } | { state: "error"; message: string }
  >({
    state: "idle",
  });
  const current = typeof value === "number" ? value : null;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api.tts.speakers.$get();
        if (cancelled) return;
        if (res.ok) setLoad({ state: "ready", speakers: await res.json() });
        else setLoad({ state: "error", message: (await res.json()).error });
      } catch (error) {
        if (!cancelled) setLoad({ state: "error", message: String(error) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const previewText = String(draftValue("tts.previewText") ?? "").trim();
  const listen = async () => {
    if (current === null || !previewText) return;
    const voice = ttsVoiceSchema.safeParse({
      speaker: current,
      speedScale: draftValue("tts.speedScale"),
      volumeScale: draftValue("tts.volumeScale"),
      pitchScale: draftValue("tts.pitchScale"),
      intonationScale: draftValue("tts.intonationScale"),
    });
    setPreview({ state: "loading" });
    try {
      await speak(previewText, voice.success ? voice.data : { speaker: current });
      setPreview({ state: "idle" });
    } catch (error) {
      setPreview({
        state: "error",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const listenButton = (
    <div className="flex items-center gap-4">
      <button
        type="button"
        className="btn"
        disabled={current === null || !previewText || preview.state === "loading"}
        onClick={() => void listen()}
      >
        {preview.state === "loading" ? "声を作っています" : "この声で聞く"}
      </button>
      {preview.state === "error" && <p className="text-warn-ink">{preview.message}</p>}
    </div>
  );

  if (load.state !== "ready") {
    return (
      <div className="grid gap-3">
        <p className="text-field/70">
          {load.state === "loading"
            ? "VOICEVOX から声の一覧を読み込んでいます"
            : `VOICEVOX から声の一覧を読み込めませんでした(${load.message})。スタイル ID を直接入れてください`}
        </p>
        <input
          id={id}
          type="number"
          min={0}
          step={1}
          value={current ?? ""}
          onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
          className="field w-32 font-figure text-xl tabular-nums"
        />
        {listenButton}
      </div>
    );
  }

  const groups = bySpeaker(load.speakers);
  const selected = load.speakers.find((s) => s.id === current) ?? null;
  const styles = groups.find(([name]) => name === selected?.name)?.[1] ?? [];

  return (
    <div className="grid gap-5">
      <div id={id} role="radiogroup" aria-label="話者" className="flex flex-wrap gap-2">
        {groups.map(([name, list]) => (
          <label key={name} className={chip}>
            <input
              type="radio"
              name={`${id}-speaker`}
              checked={selected?.name === name}
              onChange={() => list[0] && onChange(list[0].id)}
              className="sr-only"
            />
            {name}
          </label>
        ))}
      </div>
      {selected ? (
        <div role="radiogroup" aria-label="スタイル" className="flex flex-wrap items-center gap-2">
          <span className="mr-2 text-field/70">{selected.name}の声</span>
          {styles.map((style) => (
            <label key={style.id} className={chip}>
              <input
                type="radio"
                name={`${id}-style`}
                checked={style.id === current}
                onChange={() => onChange(style.id)}
                className="sr-only"
              />
              {style.style}
            </label>
          ))}
        </div>
      ) : (
        <p className="text-warn-ink">
          いまの ID({String(value)})は VOICEVOX の一覧にありません。上から選び直してください
        </p>
      )}
      {listenButton}
    </div>
  );
}
