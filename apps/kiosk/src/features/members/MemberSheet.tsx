import {
  ATTENDANCE_STATUSES,
  type AttendanceStatus,
  isLocalMember,
  memberNameSchema,
  type Settings,
} from "@acs/contracts";
import { type FormEvent, useMemo, useState } from "react";
import { Link } from "react-router";
import { api } from "../../api";
import { useDialog } from "../../shared/hooks/useDialog";
import { endsAtOf, usePausableTimeout } from "../../shared/hooks/usePausableTimeout";
import { Icon, Identity } from "../../shared/Identity";
import { TimeGauge } from "../../shared/TimeGauge";
import { fill } from "../../shared/text";
import { sound } from "../sound/sound";
import { useMembers } from "./MembersProvider";
import { Portrait } from "./Portrait";
import type { Member } from "./types";

const formatTime = (date: Date) =>
  date.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });

/** 隣り合う 2 文字の組。空白と全角・半角の違いは無視する。1 文字の名前はその 1 文字 */
function bigrams(name: string) {
  const key = name.normalize("NFKC").replace(/\s+/g, "");
  const grams = new Set<string>();
  for (let i = 0; i < key.length - 1; i += 1) grams.add(key.slice(i, i + 2));
  if (key.length === 1) grams.add(key);
  return grams;
}

/** 名前の近さ(0〜1)。2 文字の組がどれだけ重なるか(Dice 係数) */
function nameSimilarity(a: string, b: string) {
  const x = bigrams(a);
  const y = bigrams(b);
  if (x.size === 0 || y.size === 0) return 0;
  let common = 0;
  for (const gram of x) if (y.has(gram)) common += 1;
  return (2 * common) / (x.size + y.size);
}

/** 確認を出しているもの(消す前・まとめる前) */
type Pending = "faces" | "member" | "merge" | null;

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
 * メンバーの削除と、上流のメンバーへのまとめもできる。
 * 触れるかキーを押すたびに、自動で閉じるまでの時間を数え直す。
 */
export function MemberSheet({ member, settings, onSelect, onClose }: Props) {
  const labels = settings.status.labels;
  const text = settings.memberText;
  const local = isLocalMember(member);
  const editable = local && settings.memberSheet.allowEdit;
  const { members } = useMembers();
  // まとめる先の候補(上流のメンバー)。この人と名前の近い順に並べ、同じ近さなら名前の順
  const targets = useMemo(() => {
    const score = new Map(
      (members ?? []).map((m) => [m.id, nameSimilarity(member.name, m.name)] as const),
    );
    return (members ?? [])
      .filter((m) => !isLocalMember(m))
      .sort(
        (a, b) =>
          (score.get(b.id) ?? 0) - (score.get(a.id) ?? 0) || a.name.localeCompare(b.name, "ja"),
      );
  }, [members, member.name]);

  const [managing, setManaging] = useState(false);
  const [touches, setTouches] = useState(0);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  /** まとめる先を選んでいるあいだは true。選んだら mergeInto に入れて確認を出す */
  const [merging, setMerging] = useState(false);
  const [mergeInto, setMergeInto] = useState<Member | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const timer = usePausableTimeout({
    resetKey: `${member.id}:${touches}`,
    seconds: settings.memberSheet.timeoutSeconds,
    paused: busy,
    onExpire: onClose,
  });

  const values = {
    name: member.name,
    status: labels[member.status],
    since: formatTime(member.since),
    count: member.faceCount,
    target: mergeInto?.name ?? "",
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

  /** まとめるのをやめて、状態を変える画面に戻る */
  const stopMerging = () => {
    setPending(null);
    setMergeInto(null);
    setMerging(false);
  };

  const remove = async () => {
    if (pending === "merge") {
      if (!mergeInto) return;
      const ok = await send(() =>
        api.members[":id"].merge.$post({ param: { id: member.id }, json: { into: mergeInto.id } }),
      );
      if (ok) {
        // この端末の人は消えるので、画面を閉じる
        sound.play("confirm");
        onClose();
      }
      return;
    }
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

  const dialog = useDialog(() => {
    if (busy) return;
    setError(null);
    if (pending) setPending(null);
    else if (merging) stopMerging();
    else if (renaming !== null) setRenaming(null);
    else if (managing) setManaging(false);
    else onClose();
  });

  /** 直す操作のボタン(状態のボタンより控えめに、下の行に並べる) */
  const edit = (label: string, onClick: () => void, disabled = busy) => (
    <button type="button" disabled={disabled} onClick={onClick} className="btn px-6 py-3 text-lg">
      {label}
    </button>
  );

  return (
    <div
      {...dialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby="member-sheet-name"
      className="scene member-scene"
      onPointerDownCapture={() => setTouches((n) => n + 1)}
      onKeyDownCapture={() => setTouches((n) => n + 1)}
    >
      <div className="masthead">
        <Identity title={text.lead} />
        <button
          type="button"
          className="btn ml-auto"
          onClick={onClose}
          disabled={busy}
          data-sound="back"
        >
          <Icon name="close" />
          {text.close}
        </button>
      </div>
      <div className="member-details">
        {/* 上: 名前と今の状態。キャラクタの定位置は、この右半分から下の状態のボタンの上まで */}
        <header data-character-home="right" className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            {merging && <p className="text-xl text-haze">{fill(text.mergeLead, values)}</p>}
            {renaming === null ? (
              <h2
                id="member-sheet-name"
                data-long={member.name.length > 10}
                className="display scene-name motion-safe:animate-develop"
              >
                {member.name}
              </h2>
            ) : (
              <form
                onSubmit={(event) => void saveName(event)}
                className="mt-4 grid max-w-5xl gap-5"
              >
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
          <Portrait member={member} className="member-photo" />
        </header>

        {/* 中: 状態を変えるボタン(この画面の主役)。まとめる先を選ぶあいだは、上流のメンバーの一覧 */}
        {merging ? (
          <div
            role="listbox"
            aria-label={fill(text.mergeLead, values)}
            data-character-home-floor
            className="mt-6 grid min-h-36 flex-1 auto-rows-min grid-cols-1 gap-3 overflow-y-auto p-2 sm:grid-cols-2 lg:grid-cols-4"
          >
            {targets.map((target) => {
              const chosen = target.id === mergeInto?.id;
              return (
                <button
                  key={target.id}
                  type="button"
                  role="option"
                  aria-selected={chosen}
                  disabled={busy}
                  data-sound="select"
                  onClick={() => {
                    setError(null);
                    setMergeInto(target);
                    setPending("merge");
                  }}
                  // 選んだ人は塗る。触れたあとも :hover が残る画面があるので、btn-solid(hover で抜ける)ではなく
                  // aria-selected で塗る(utilities は .btn の hover より強い)
                  className="btn min-h-20 justify-start gap-4 px-4 py-3 text-left text-2xl aria-selected:border-paper aria-selected:bg-paper aria-selected:text-field"
                >
                  <Portrait member={target} className="size-12" />
                  <span className="min-w-0 truncate">{target.name}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div data-character-home-floor className="choices mt-auto">
            {ATTENDANCE_STATUSES.map((status, index) => {
              const isCurrent = status === member.status;
              return (
                <button
                  key={status}
                  type="button"
                  disabled={isCurrent || busy || !!pending || renaming !== null}
                  data-sound="confirm"
                  onClick={() => onSelect(status)}
                  className="btn choice"
                  data-current={isCurrent}
                  style={{ animationDelay: `${65 + index * 55}ms` }}
                >
                  <Icon name={status} />
                  <span className="choice-title">
                    <span className="display text-4xl font-medium">{labels[status]}</span>
                    {isCurrent && settings.confirmText.currentBadge && (
                      <span className="text-base">{settings.confirmText.currentBadge}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* 下: 直す操作と閉じる。消す前・まとめる前の確認は、この行を置き換えて出す */}
        <div className="sheet-tools">
          {pending ? (
            <>
              <p className="mr-auto self-center text-2xl leading-snug text-warn" role="alert">
                {fill(
                  pending === "merge"
                    ? text.confirmMerge
                    : pending === "faces"
                      ? text.confirmDeleteFaces
                      : text.confirmDeleteMember,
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
                {pending === "merge" ? text.confirmMergeYes : text.confirmYes}
              </button>
              <button
                type="button"
                data-sound="back"
                disabled={busy}
                onClick={() => (pending === "merge" ? stopMerging() : setPending(null))}
                className="btn shrink-0 px-8 py-4 text-xl"
              >
                {text.cancel}
              </button>
            </>
          ) : merging ? (
            <button
              type="button"
              data-sound="back"
              onClick={stopMerging}
              className="btn px-8 py-4 text-xl"
            >
              {text.cancel}
            </button>
          ) : (
            renaming === null && (
              <>
                <Link to={`/register?member=${encodeURIComponent(member.id)}`} className="btn">
                  <Icon name="add" />
                  {text.addFace}
                </Link>
                {editable && (
                  <button
                    type="button"
                    className="btn"
                    aria-expanded={managing}
                    disabled={busy}
                    onClick={() => {
                      setError(null);
                      setManaging(!managing);
                    }}
                  >
                    <Icon name="settings" />
                    メンバーの管理 {managing ? "−" : "＋"}
                  </button>
                )}
                {editable && managing && (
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
                    {targets.length > 0 &&
                      edit(text.merge, () => {
                        setError(null);
                        setRenaming(null);
                        setMerging(true);
                      })}
                  </>
                )}
              </>
            )
          )}
        </div>
      </div>
      {timer && (
        <TimeGauge
          key={`sheet-${timer.round}`}
          seconds={timer.seconds}
          endsAt={endsAtOf(timer)}
          paused={timer.paused}
          className="h-1.5"
        />
      )}
    </div>
  );
}
