import { isLocalMember, type Settings } from "@acs/contracts";
import { l2normalize, matchFace } from "@acs/vision";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { api } from "../api";
import { atmosphere } from "../features/atmosphere/atmosphere";
import { ParticleField } from "../features/atmosphere/ParticleField";
import { CameraNotice } from "../features/camera/CameraNotice";
import { useCamera } from "../features/camera/useCamera";
import { usePresenceReport } from "../features/lines/presence";
import { MemberLoadState, useMembers } from "../features/members/MembersProvider";
import { type Member, toMember } from "../features/members/types";
import { MemberPicker } from "../features/register/MemberPicker";
import { judgeLook, type Look, lookText } from "../features/register/quality";
import { CyanotypeCamera } from "../features/scanner/CyanotypeCamera";
import { useSettings } from "../features/settings/SettingsProvider";
import { sound } from "../features/sound/sound";
import { FaceOverlay } from "../features/vision/FaceOverlay";
import type { AnalyzeResult } from "../features/vision/protocol";
import { useFaceLoop } from "../features/vision/useFaceLoop";
import { useVision, type VisionState } from "../features/vision/VisionProvider";
import { Icon, Identity, Startup } from "../shared/Identity";
import { TimeGauge } from "../shared/TimeGauge";
import { fill, Lines } from "../shared/text";
import { useMotion, usePalette } from "../shared/theme/Theme";

/**
 * 登録する人。新しく追加する人は、顔を保存するときに作る。
 * added は、この画面で追加したばかりの人(顔の保存に失敗して撮り直すとき、同じ人に保存し直す)
 */
type Target = { kind: "existing"; member: Member; added?: boolean } | { kind: "new"; name: string };

type Step =
  | { step: "pick" }
  | { step: "ready"; target: Target; confirmDelete: boolean }
  | { step: "capturing"; target: Target; samples: Float32Array[] }
  | { step: "duplicate"; target: Target; samples: Float32Array[]; other: Member }
  | { step: "saving"; target: Target }
  | { step: "done"; name: string }
  | { step: "failed"; target: Target; message: string };

const nameOf = (target: Target) => (target.kind === "existing" ? target.member.name : target.name);

/** 撮った顔の平均(長さ 1)。ほかの人と同じ顔かを確かめるのに使う */
function meanOf(samples: Float32Array[]) {
  const sum = new Float32Array(samples[0]?.length ?? 0);
  for (const sample of samples) {
    for (let i = 0; i < sum.length; i++) sum[i] = (sum[i] as number) + (sample[i] as number);
  }
  return l2normalize(sum);
}

/** 失敗の理由。届いたが断られたときは HTTP の番号、届かなかったときは例外の文 */
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function addMember(name: string) {
  const res = await api.members.$post({ json: { name } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return toMember(await res.json());
}

async function putFaces(memberId: string, samples: Float32Array[]) {
  const res = await api.faces[":memberId"].$put({
    param: { memberId },
    json: { vectors: samples.map((sample) => Array.from(sample)), replace: true },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

/** 保存の結果。失敗したときの target は、撮り直すときに使う人 */
type SaveResult = { ok: true } | { ok: false; target: Target; message: string };

/**
 * 新しい人なら追加してから、顔を保存する。
 * 人の追加はできて顔の保存だけ失敗したときは、追加した人を target に入れて返す。
 * 撮り直したときに同じ名前の人をもう一度作らないため
 */
async function save(
  target: Target,
  samples: Float32Array[],
  text: Settings["registerText"],
): Promise<SaveResult> {
  const name = nameOf(target);
  let saved = target;
  if (saved.kind === "new") {
    try {
      saved = { kind: "existing", member: await addMember(name), added: true };
    } catch (error) {
      return {
        ok: false,
        target,
        message: fill(text.failedAdd, { name, reason: reasonOf(error) }),
      };
    }
  }
  try {
    await putFaces(saved.member.id, samples);
    return { ok: true };
  } catch (error) {
    const template = saved.added ? text.failedFacesAfterAdd : text.failedFaces;
    return { ok: false, target: saved, message: fill(template, { name, reason: reasonOf(error) }) };
  }
}

/** カメラの左下に出す、いまの様子 */
function cameraCaption(settings: Settings, vision: VisionState, look: Look | null) {
  const { kioskText, registerText } = settings;
  if (vision.phase === "error") return kioskText.modelsFailed;
  if (vision.phase === "models" && vision.models.state === "error") return kioskText.modelsFailed;
  if (vision.phase !== "ready") return kioskText.modelsPreparing;
  return look ? lookText(look, registerText) : "";
}

export function RegisterPage() {
  const settings = useSettings();
  if (!settings) {
    return <Startup />;
  }
  return <Register settings={settings} />;
}

function Register({ settings }: { settings: Settings }) {
  const navigate = useNavigate();
  // 登録の画面にいる間は人がいる。サーバーにセリフを作らせない
  usePresenceReport({
    enabled: settings.lines.enabled && settings.tts.enabled,
    idleAfterSeconds: settings.lines.idleAfterSeconds,
    busy: true,
  });
  const palette = usePalette();
  const motion = useMotion();
  const { video, state: camera } = useCamera();
  const vision = useVision();
  const { members, gallery } = useMembers();
  const frameRef = useRef<HTMLElement>(null);
  const [step, setStep] = useState<Step>({ step: "pick" });
  const [latest, setLatest] = useState<AnalyzeResult | null>(null);
  const lastSampleAt = useRef(0);
  const [activity, setActivity] = useState(0);
  /** 待ち受けに戻る時刻と、そこまでの長さ(秒)。戻らない間は null */
  const [deadline, setDeadline] = useState<{ at: number; seconds: number } | null>(null);

  const text = settings.registerText;
  const { registration } = settings;
  const capturing = step.step === "capturing";
  const look = latest ? judgeLook(latest, settings) : null;

  // 待ち受けのメンバーの操作の画面(「顔を登録する」)から来たときは、その人を選んだ状態で始める。
  // 一覧が届いてから 1 度だけ見る。いなければ(消されたなど)、ふつうに人を選ぶところから
  const [params] = useSearchParams();
  const preselect = useRef(params.get("member"));
  useEffect(() => {
    const id = preselect.current;
    if (!id || !members) return;
    preselect.current = null;
    const member = members.find((m) => m.id === id);
    if (member) {
      setStep({ step: "ready", target: { kind: "existing", member }, confirmDelete: false });
    }
  }, [members]);

  // 登録したあとで一覧が変わったら(名前の変更や削除)、選んでいる人の情報も新しくする
  useEffect(() => {
    if (step.step !== "ready" || step.target.kind !== "existing" || !members) return;
    const id = step.target.member.id;
    const fresh = members.find((m) => m.id === id);
    if (!fresh) setStep({ step: "pick" });
    else if (fresh !== step.target.member) {
      setStep({ ...step, target: { ...step.target, member: fresh } });
    }
  }, [members, step]);

  // 撮っている間は粒子をカメラに集め、撮り終えたら散らす
  useEffect(() => {
    if (!capturing) return;
    atmosphere.gather(frameRef.current);
    return () => {
      atmosphere.release();
      if (frameRef.current) atmosphere.burstFrom(frameRef.current);
    };
  }, [capturing]);

  // 操作がないまま時間が過ぎたら、待ち受けに戻る(撮影中と保存中は待つ)
  useEffect(() => {
    const bump = () => setActivity((n) => n + 1);
    window.addEventListener("pointerdown", bump);
    window.addEventListener("keydown", bump);
    return () => {
      window.removeEventListener("pointerdown", bump);
      window.removeEventListener("keydown", bump);
    };
  }, []);
  const waitSeconds =
    step.step === "done"
      ? registration.doneReturnSeconds
      : step.step === "capturing" || step.step === "saving"
        ? null
        : registration.idleTimeoutSeconds;
  // biome-ignore lint/correctness/useExhaustiveDependencies: activity と step が変わるたびに数え直す
  useEffect(() => {
    if (waitSeconds === null) {
      setDeadline(null);
      return;
    }
    setDeadline({ at: Date.now() + waitSeconds * 1000, seconds: waitSeconds });
    const timer = setTimeout(() => navigate("/kiosk"), waitSeconds * 1000);
    return () => clearTimeout(timer);
  }, [waitSeconds, activity, step, navigate]);

  const finish = async (target: Target, samples: Float32Array[], skipDuplicate = false) => {
    if (!skipDuplicate && registration.checkDuplicate) {
      const others =
        target.kind === "existing"
          ? gallery.filter((entry) => entry.memberId !== target.member.id)
          : gallery;
      const match = matchFace(meanOf(samples), others, {
        threshold: settings.recognition.matchThreshold,
        margin: 0,
      });
      const other = members?.find((m) => m.id === match.memberId);
      if (other) {
        sound.play("notice");
        setStep({ step: "duplicate", target, samples, other });
        return;
      }
    }
    setStep({ step: "saving", target });
    const result = await save(target, samples, settings.registerText);
    if (result.ok) {
      sound.play("registered");
      setStep({ step: "done", name: nameOf(target) });
    } else {
      sound.play("failed");
      setStep({ step: "failed", target: result.target, message: result.message });
    }
  };

  const onResult = (result: AnalyzeResult) => {
    setLatest(result);
    if (step.step !== "capturing") return;
    const embedding = result.primary?.embedding;
    if (judgeLook(result, settings) !== "ok" || !embedding) return;
    const now = performance.now();
    if (now - lastSampleAt.current < registration.sampleIntervalMs) return;
    lastSampleAt.current = now;
    const samples = [...step.samples, embedding];
    sound.play("shutter", samples.length - 1);
    if (samples.length >= registration.sampleCount) void finish(step.target, samples);
    else setStep({ ...step, samples });
  };

  useFaceLoop(video, {
    active: camera === "live" && step.step !== "done" && step.step !== "saving",
    intervalMs: capturing
      ? Math.min(registration.sampleIntervalMs, settings.recognition.intervalMs)
      : settings.recognition.intervalMs,
    // 登録では、いちばん大きい顔だけを見る
    options: { embed: capturing, maxFaces: 1 },
    onResult,
  });

  const startCapture = (target: Target) => {
    lastSampleAt.current = 0;
    setStep({ step: "capturing", target, samples: [] });
  };

  const [deleteError, setDeleteError] = useState(false);
  const remove = async (member: Member) => {
    try {
      const res = await api.members[":id"].$delete({ param: { id: member.id } });
      if (res.ok || res.status === 404) {
        setStep({ step: "pick" });
        return;
      }
    } catch (error) {
      console.warn("[register] メンバーを削除できませんでした", error);
    }
    setDeleteError(true);
    sound.play("failed");
  };

  const stage =
    step.step === "pick" ? 0 : step.step === "ready" || step.step === "capturing" ? 1 : 2;
  const caption = camera === "live" ? cameraCaption(settings, vision.state, look) : "";
  const showFace = latest?.primary && step.step !== "done";

  return (
    <div className="relative h-full">
      {settings.appearance.particlesEnabled && (
        <ParticleField
          count={settings.appearance.particleCount}
          speed={settings.appearance.particleSpeed}
          color={palette.paper}
          motion={motion}
        />
      )}

      <div className="kiosk-shell registration">
        <header className="masthead">
          <Identity title={text.title} />
          {text.back && (
            <button
              type="button"
              data-sound="back"
              onClick={() => navigate("/kiosk")}
              className="btn ml-auto px-5 py-2"
            >
              <Icon name="back" />
              {text.back}
            </button>
          )}
        </header>

        <main className="kiosk-main">
          <div className="registration-camera">
            <figure ref={frameRef} className="camera-frame">
              {camera === "live" ? (
                <>
                  <CyanotypeCamera
                    video={video}
                    palette={palette}
                    treatment={settings.appearance.cameraTreatment}
                    grain={settings.appearance.grainSize}
                    motion={motion}
                    className="absolute inset-0 size-full"
                  />
                  {showFace && latest && (
                    <FaceOverlay
                      video={{ width: latest.width, height: latest.height }}
                      bbox={latest.primary?.bbox ?? null}
                      landmarks={latest.primary?.landmarks}
                    />
                  )}
                </>
              ) : (
                <CameraNotice text={settings.kioskText} />
              )}
              {caption && step.step !== "done" && (
                <figcaption className="camera-caption" role="status" key={caption}>
                  {caption}
                </figcaption>
              )}
            </figure>
          </div>
          <section className="registration-content on-paper">
            <ol className="steps" aria-label="登録の流れ">
              {["名前を選ぶ", "撮影", "確認・保存"].map((title, i) => (
                <li
                  key={title}
                  aria-current={stage === i ? "step" : undefined}
                  data-complete={i < stage || step.step === "done"}
                >
                  {i < stage || step.step === "done" ? (
                    <Icon name="check" />
                  ) : (
                    <span className="font-figure">0{i + 1}</span>
                  )}
                  {title}
                </li>
              ))}
            </ol>
            {step.step === "pick" && !members && <MemberLoadState />}
            {step.step === "pick" && members && (
              <MemberPicker
                members={members}
                text={text}
                onPick={(member) =>
                  setStep({
                    step: "ready",
                    target: { kind: "existing", member },
                    confirmDelete: false,
                  })
                }
                onAdd={(name) =>
                  setStep({ step: "ready", target: { kind: "new", name }, confirmDelete: false })
                }
              />
            )}

            {(step.step === "ready" || step.step === "capturing") && (
              <Capture
                key={`${step.target.kind}-${nameOf(step.target)}`}
                settings={settings}
                target={step.target}
                taken={step.step === "capturing" ? step.samples.length : null}
                canStart={vision.state.phase === "ready" && camera === "live"}
                confirmDelete={step.step === "ready" && step.confirmDelete}
                onStart={() => startCapture(step.target)}
                onCancel={() => setStep({ step: "pick" })}
                onAskDelete={(ask) => {
                  setDeleteError(false);
                  if (step.step === "ready") setStep({ ...step, confirmDelete: ask });
                }}
                onDelete={(member) => void remove(member)}
              />
            )}

            {step.step === "ready" && step.confirmDelete && deleteError && (
              <p role="alert" className="text-warn-ink">
                {settings.memberText.failed}
              </p>
            )}
            {step.step === "duplicate" && (
              <Message
                body={fill(text.duplicate, { name: step.other.name })}
                actions={
                  <>
                    <button
                      type="button"
                      className="btn btn-solid px-8 py-4 text-xl"
                      data-sound="select"
                      onClick={() => void finish(step.target, step.samples, true)}
                    >
                      {text.duplicateContinue}
                    </button>
                    <button
                      type="button"
                      className="btn px-8 py-4 text-xl"
                      data-sound="begin"
                      onClick={() => startCapture(step.target)}
                    >
                      {text.retake}
                    </button>
                  </>
                }
              />
            )}

            {step.step === "saving" && <Message heading={text.saving} />}

            {step.step === "failed" && (
              <Message
                heading={text.failed}
                body={step.message}
                actions={
                  <button
                    type="button"
                    className="btn btn-solid px-8 py-4 text-xl"
                    data-sound="begin"
                    onClick={() => startCapture(step.target)}
                  >
                    {text.retake}
                  </button>
                }
              />
            )}

            {step.step === "done" && (
              <Message
                heading={fill(text.saved, { name: step.name })}
                body={text.savedHint}
                develop
              />
            )}
          </section>
        </main>
      </div>

      {/* 待ち受けに戻るまでの残り。触るたびに満ちた状態から数え直す */}
      {deadline && (
        <TimeGauge
          key={deadline.at}
          seconds={deadline.seconds}
          endsAt={deadline.at}
          className="z-20 h-1.5"
        />
      )}
    </div>
  );
}

/** 大きな見出しと説明、ボタンの並び */
function Message({
  heading,
  body,
  actions,
  develop = false,
}: {
  heading?: string;
  body?: string;
  actions?: ReactNode;
  develop?: boolean;
}) {
  return (
    <div className="flex flex-1 flex-col">
      {heading && (
        <h1
          className={`display text-[4.5rem] leading-[1.15] font-light tracking-[-0.04em] ${develop ? "motion-safe:animate-develop" : "motion-safe:animate-rise"}`}
        >
          <Lines text={heading} />
        </h1>
      )}
      {body && (
        <p
          className={`text-2xl leading-relaxed ${heading ? "mt-5 text-haze" : "display text-[2.75rem] leading-snug font-light"} motion-safe:animate-rise`}
        >
          {body}
        </p>
      )}
      {actions && <div className="mt-auto flex flex-wrap gap-4 pt-6">{actions}</div>}
    </div>
  );
}

interface CaptureProps {
  settings: Settings;
  target: Target;
  /** 撮影中なら撮れた枚数。撮影前は null */
  taken: number | null;
  canStart: boolean;
  confirmDelete: boolean;
  onStart: () => void;
  onCancel: () => void;
  onAskDelete: (ask: boolean) => void;
  onDelete: (member: Member) => void;
}

/** 撮る前の案内と、撮っている間の進み具合 */
function Capture({
  settings,
  target,
  taken,
  canStart,
  confirmDelete,
  onStart,
  onCancel,
  onAskDelete,
  onDelete,
}: CaptureProps) {
  const text = settings.registerText;
  const total = settings.registration.sampleCount;
  const name = nameOf(target);
  const existing = target.kind === "existing" ? target.member : null;

  return (
    <div className="flex flex-1 flex-col">
      <h1 className="display text-[4.5rem] leading-[1.15] font-light tracking-[-0.04em] motion-safe:animate-rise">
        <Lines text={taken === null ? fill(text.captureLead, { name }) : text.capturing} />
      </h1>
      {taken === null && text.captureHint && (
        <p
          className="mt-4 text-xl text-haze motion-safe:animate-rise"
          style={{ animationDelay: "120ms" }}
        >
          {text.captureHint}
        </p>
      )}
      {taken === null && existing && existing.faceCount > 0 && text.replaceNote && (
        <p
          className="mt-2 text-lg text-haze motion-safe:animate-rise"
          style={{ animationDelay: "180ms" }}
        >
          {text.replaceNote}
        </p>
      )}

      {/* 撮る枚数だけ枠を並べ、撮れたものから塗る */}
      <div className="mt-8 flex items-center gap-5" aria-live="polite">
        <ol className="flex flex-1 gap-1">
          {Array.from({ length: total }, (_, index) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: 何枚目かそのものが意味を持つ
              key={index}
              className={`h-2 flex-1 border border-field/70 transition-colors duration-300 ${taken !== null && index < taken ? "bg-field" : ""}`}
            />
          ))}
        </ol>
        {taken !== null && text.progress && (
          <span className="font-figure text-2xl text-haze tabular-nums">
            {fill(text.progress, { count: Math.min(taken + 1, total) })}
          </span>
        )}
      </div>

      <div className="mt-8 flex flex-wrap gap-4 pb-4">
        {taken === null && (
          <button
            type="button"
            className="btn btn-solid px-10 py-5 text-2xl"
            disabled={!canStart || confirmDelete}
            data-sound="begin"
            onClick={onStart}
          >
            {text.start}
          </button>
        )}
        <button
          type="button"
          className="btn px-8 py-5 text-2xl"
          data-sound="back"
          onClick={onCancel}
        >
          {text.cancel}
        </button>
      </div>

      {/* 人を消すのは、ふだんの操作から離して下に置く。上流 API のメンバーは上流でしか消せない */}
      {existing && isLocalMember(existing) && taken === null && (
        <div className="mt-auto">
          {confirmDelete ? (
            <div className="rule flex flex-col gap-5 pt-5 motion-safe:animate-fade">
              <p className="text-xl">{fill(text.deleteConfirm, { name: existing.name })}</p>
              <div className="flex gap-4">
                <button
                  type="button"
                  className="btn btn-solid px-8 py-3 text-lg"
                  data-sound="remove"
                  onClick={() => onDelete(existing)}
                >
                  {text.deleteYes}
                </button>
                <button
                  type="button"
                  className="btn px-8 py-3 text-lg"
                  onClick={() => onAskDelete(false)}
                >
                  {text.cancel}
                </button>
              </div>
            </div>
          ) : (
            text.deleteMember && (
              <button
                type="button"
                className="text-lg text-haze underline decoration-dotted underline-offset-4 hover:text-field"
                onClick={() => onAskDelete(true)}
              >
                {text.deleteMember}
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}
