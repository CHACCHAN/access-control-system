import {
  ATTENDANCE_STATUSES,
  type AttendanceStatus,
  isLocalMember,
  memberNameSchema,
  type Settings,
} from "@acs/contracts";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { api } from "../../api";
import { endsAtOf, usePausableTimeout } from "../../shared/hooks/usePausableTimeout";
import { TimeGauge } from "../../shared/TimeGauge";
import { fill } from "../../shared/text";
import { sound } from "../sound/sound";
import { Portrait } from "./Portrait";
import type { Member } from "./types";

const formatTime = (date: Date) =>
  date.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });

/** 消す前の確認を出しているもの */
type Pending = "faces" | "member" | null;

interface Props {
  member: Member;
  settings: Settings;
  onSelect: (status: AttendanceStatus) => void;
  onClose: () => void;
}

/** Hono RPC の応答のうち、ここで使うところ */
interface Reply {
  ok: boolean;
  json(): Promise<unknown>;
}

/** サーバーの応答からエラーの文を取り出す(なければ設定の文) */
async function failure(res: Reply, fallback: string) {
  try {
    const body = (await res.json()) as { error?: unknown };
    return typeof body.error === "string" && body.error ? body.error : fallback;
  } catch {
    return fallback;
  }
}

/**
 * 待ち受けの一覧でメンバーを押したときの画面。顔認識を通さずに状態を変える。
 * この端末だけのメンバー(上流 API とひも付いていない人)なら、名前の変更・顔のデータの削除・
 * メンバーの削除もできる。触れるかキーを押すたびに、自動で閉じるまでの時間を数え直す。
 */
export function MemberSheet({ member, settings, onSelect, onClose }: Props) {
  const labels = settings.status.labels;
  const text = settings.memberText;
  const local = isLocalMember(member);
  const editable = local && settings.memberSheet.allowEdit;

  const [touches, setTouches] = useState(0);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const timer = usePausableTimeout({
    resetKey: `${member.id}:${touches}`,
    seconds: settings.memberSheet.timeoutSeconds,
    paused: false,
    onExpire: onClose,
  });

  const values = {
    name: member.name,
    status: labels[member.status],
    since: formatTime(member.since),
    count: member.faceCount,
  };

  /** サーバーに送る。失敗したら理由を出し、成功したら true */
  const send = async (request: () => Promise<Reply>) => {
    setBusy(true);
    setError(null);
    try {
      const res = await request();
      if (res.ok) return true;
      sound.play("failed");
      setError(await failure(res, text.failed));
    } catch (cause) {
      console.warn("[members] 保存できませんでした", cause);
      sound.play("failed");
      setError(text.failed);
    } finally {
      setBusy(false);
    }
    return false;
  };

  const saveName = async (event: FormEvent) => {
    event.preventDefault();
    if (renaming === null) return;
    const parsed = memberNameSchema.safeParse(renaming);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? text.failed);
      return;
    }
    const ok = await send(() =>
      api.members[":id"].$patch({ param: { id: member.id }, json: { name: parsed.data } }),
    );
    if (ok) setRenaming(null);
  };

  const remove = async () => {
    if (pending === "faces") {
      const ok = await send(() =>
        api.faces[":memberId"].$delete({ param: { memberId: member.id } }),
      );
      if (ok) {
        sound.play("remove");
        setPending(null);
      }
      return;
    }
    if (pending === "member") {
      const ok = await send(() => api.members[":id"].$delete({ param: { id: member.id } }));
      if (ok) {
        sound.play("remove");
        onClose();
      }
    }
  };

  /** 直す操作のボタン(状態のボタンより控えめに、下の行に並べる) */
  const edit = (label: string, onClick: () => void, disabled = busy) => (
    <button type="button" disabled={disabled} onClick={onClick} className="btn px-6 py-3 text-lg">
      {label}
    </button>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="member-sheet-name"
      className="fixed inset-0 z-30 flex flex-col bg-field px-14 py-12 motion-safe:animate-fade"
      onPointerDownCapture={() => setTouches((n) => n + 1)}
      onKeyDownCapture={() => setTouches((n) => n + 1)}
    >
      {/* 上: 名前と今の状態 */}
      <header className="flex items-start gap-12">
        <div className="min-w-0 flex-1">
          {text.lead && <p className="text-xl text-haze">{text.lead}</p>}
          {renaming === null ? (
            <h2
              id="member-sheet-name"
              className="display mt-4 text-[8.5rem] leading-none font-light motion-safe:animate-develop"
            >
              {member.name}
            </h2>
          ) : (
            <form onSubmit={(event) => void saveName(event)} className="mt-4 grid max-w-5xl gap-5">
              <input
                id="member-sheet-name"
                // biome-ignore lint/a11y/noAutofocus: 名前を変えるボタンを押した直後に打てるようにする
                autoFocus
                value={renaming}
                maxLength={64}
                onChange={(event) => setRenaming(event.target.value)}
                aria-label={text.rename}
                className="display w-full border-b border-paper/60 bg-transparent pb-2 text-7xl font-light outline-none focus:border-paper"
              />
              <div className="flex gap-4">
                <button type="submit" disabled={busy} className="btn btn-solid px-8 py-3 text-xl">
                  {text.renameSave}
                </button>
                <button
                  type="button"
                  data-sound="back"
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setRenaming(null);
                  }}
                  className="btn px-8 py-3 text-xl"
                >
                  {text.cancel}
                </button>
              </div>
            </form>
          )}
          {text.current && <p className="mt-8 text-2xl">{fill(text.current, values)}</p>}
          <p className="mt-2 text-xl text-haze">
            {fill(local ? text.local : text.upstream, values)}
          </p>
          {error && (
            <p className="mt-4 text-xl text-warn" role="alert">
              {error}
            </p>
          )}
        </div>
        <Portrait member={member} className="size-48" />
      </header>

      {/* 中: 状態を変えるボタン(この画面の主役) */}
      <div className="mt-auto grid grid-cols-3 gap-4">
        {ATTENDANCE_STATUSES.map((status, index) => {
          const isCurrent = status === member.status;
          return (
            <button
              key={status}
              type="button"
              disabled={isCurrent || busy}
              data-sound="confirm"
              onClick={() => onSelect(status)}
              className="btn h-40 flex-col items-start justify-end p-6 text-left motion-safe:animate-rise"
              style={{ animationDelay: `${150 + index * 90}ms` }}
            >
              <span className="flex w-full items-baseline justify-between">
                <span className="display text-4xl font-medium">{labels[status]}</span>
                {isCurrent && settings.confirmText.currentBadge && (
                  <span className="text-base">{settings.confirmText.currentBadge}</span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {/* 下: 直す操作と閉じる。消す前の確認は、この行を置き換えて出す */}
      <div className="rule mt-8 flex min-h-20 items-end gap-4 pt-6">
        {pending ? (
          <>
            <p className="mr-auto self-center text-2xl leading-snug text-warn" role="alert">
              {fill(
                pending === "faces" ? text.confirmDeleteFaces : text.confirmDeleteMember,
                values,
              )}
            </p>
            <button
              type="button"
              data-sound="none"
              disabled={busy}
              onClick={() => void remove()}
              className="btn shrink-0 border-warn px-10 py-4 text-xl text-warn"
            >
              {text.confirmYes}
            </button>
            <button
              type="button"
              data-sound="back"
              disabled={busy}
              onClick={() => setPending(null)}
              className="btn shrink-0 px-8 py-4 text-xl"
            >
              {text.cancel}
            </button>
          </>
        ) : (
          <>
            <Link
              to={`/register?member=${encodeURIComponent(member.id)}`}
              className="btn px-6 py-3 text-lg"
            >
              {text.addFace}
            </Link>
            {editable && (
              <>
                {edit(
                  text.rename,
                  () => {
                    setError(null);
                    setRenaming(member.name);
                  },
                  busy || renaming !== null,
                )}
                {member.faceCount > 0 &&
                  edit(text.deleteFaces, () => {
                    setError(null);
                    setPending("faces");
                  })}
                {edit(text.deleteMember, () => {
                  setError(null);
                  setPending("member");
                })}
              </>
            )}
            <button
              type="button"
              data-sound="back"
              onClick={onClose}
              className="btn ml-auto px-8 py-4 text-xl"
            >
              {text.close}
            </button>
          </>
        )}
      </div>

      {timer && (
        <TimeGauge
          key={`sheet-${timer.round}`}
          seconds={timer.seconds}
          endsAt={endsAtOf(timer)}
          className="h-1.5"
        />
      )}
    </div>
  );
}
