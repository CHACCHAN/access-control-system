import { memo, useState } from "react";
import { formatFieldValue, isDisplayableImageUrl, type Member } from "@/entities/member/model";
import { STATUS_STYLE } from "@/entities/member/statusStyle";
import {
  DEFAULT_MEMBER_CARD_SLOTS,
  type MemberCardSlots,
  type MemberCardStyle,
} from "@/shared/hooks/useSettings";

interface MemberCardProps {
  member: Member;
  isActive: boolean;
  onSelect: (member: Member) => void;
  /** card: 縦積みのカード(グリッド用) / row: 横並びの1行(リスト用) */
  variant?: "card" | "row";
  /** カード1枚の見た目(設定 → デザイン) */
  style?: MemberCardStyle;
  /** 各スロットへ出すフィールド(設定 → APIボディ) */
  slots?: MemberCardSlots;
  /** アイコンを丸くするか */
  roundIcon?: boolean;
}

/**
 * カードの見た目。`status` だけは在室ステータスごとの配色(STATUS_STYLE)を使い、
 * それ以外はステータスに依らない共通の見た目にする。
 */
const CARD_STYLE_CLASS: Record<Exclude<MemberCardStyle, "status">, string> = {
  solid: "border-transparent bg-slate-100 hover:bg-slate-200 dark:bg-slate-800/70 dark:hover:bg-slate-800",
  outline:
    "border-slate-300 bg-transparent hover:border-cyan-400/60 dark:border-white/15 dark:hover:border-cyan-400/50",
  minimal:
    "border-transparent bg-transparent hover:bg-slate-500/5 dark:hover:bg-white/5",
  glass:
    "border-white/40 bg-white/50 backdrop-blur-md hover:bg-white/70 dark:border-white/10 dark:bg-white/5 dark:hover:bg-white/10",
};

function cardClassesFor(style: MemberCardStyle, member: Member): string {
  if (style === "status") return STATUS_STYLE[member.status].cardClasses;
  return CARD_STYLE_CLASS[style];
}

/** アイコン。画像URLがあれば画像、無ければ(または読み込み失敗時は)先頭1文字。 */
function MemberIcon({
  imageUrl,
  fallbackText,
  round,
  sizeClass,
  textClass,
}: {
  imageUrl: string | null;
  fallbackText: string;
  round: boolean;
  sizeClass: string;
  textClass: string;
}) {
  // 画像URLが設定されていても404などで読めないことがあるため、失敗したら
  // 従来どおり先頭1文字へ落とす(アイコンが空白のまま残らないようにする)。
  const [failed, setFailed] = useState(false);
  const shape = round ? "rounded-full" : "rounded-xl";
  const showImage = imageUrl !== null && !failed;

  return (
    <div
      className={`flex shrink-0 items-center justify-center overflow-hidden ${shape} ${sizeClass} ${
        showImage
          ? "bg-slate-200 dark:bg-slate-700"
          : "bg-linear-to-br from-cyan-500 to-indigo-500 shadow-lg shadow-cyan-500/20"
      } font-semibold text-white transition group-hover:scale-105 ${textClass}`}
    >
      {showImage ? (
        <img
          src={imageUrl}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        fallbackText
      )}
    </div>
  );
}

function MemberCardComponent({
  member,
  isActive,
  onSelect,
  variant = "card",
  style = "status",
  slots = DEFAULT_MEMBER_CARD_SLOTS,
  roundIcon = false,
}: MemberCardProps) {
  const { badgeClasses } = STATUS_STYLE[member.status];
  const activeRing = isActive
    ? "ring-2 ring-cyan-400/70 ring-offset-2 ring-offset-slate-50 dark:ring-offset-[#070b14]"
    : "";
  const cardClasses = cardClassesFor(style, member);

  // 表示内容は、レスポンステンプレートで取り出した値(member.fields)から
  // スロット割当に従って選ぶ。空文字のスロットは「表示しない」。
  const title = formatFieldValue(member.fields[slots.title]);
  const subtitle = formatFieldValue(member.fields[slots.subtitle]);
  const badge = formatFieldValue(member.fields[slots.badge]);
  const rawIcon = member.fields[slots.icon];
  const iconUrl = isDisplayableImageUrl(rawIcon) ? rawIcon : null;
  // タイトルが空でもアイコンが空白にならないよう name へ退避する。
  const fallbackText = (title || member.name).slice(0, 1);

  if (variant === "row") {
    return (
      <button
        onClick={() => onSelect(member)}
        className={`group relative flex items-center gap-3 rounded-xl border p-3 text-left transition active:scale-[0.98] ${cardClasses} ${activeRing}`}
      >
        <MemberIcon
          imageUrl={iconUrl}
          fallbackText={fallbackText}
          round={roundIcon}
          sizeClass="h-10 w-10"
          textClass="text-base"
        />
        <div className="min-w-0 flex-1">
          {title && (
            <p className="truncate text-sm font-medium text-slate-900 dark:text-white">{title}</p>
          )}
          {subtitle && (
            <p className="truncate font-mono text-xs text-slate-500 dark:text-slate-400">
              {subtitle}
            </p>
          )}
        </div>
        {badge && (
          <span
            className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[10px] font-medium ${badgeClasses}`}
          >
            {badge}
          </span>
        )}
      </button>
    );
  }

  return (
    <button
      onClick={() => onSelect(member)}
      className={`group relative flex flex-col items-center gap-2 rounded-xl border p-4 text-center transition active:scale-95 ${cardClasses} ${activeRing}`}
    >
      {badge && (
        <span
          className={`absolute right-2.5 top-2.5 rounded-md px-2 py-0.5 font-mono text-[10px] font-medium ${badgeClasses}`}
        >
          {badge}
        </span>
      )}
      <MemberIcon
        imageUrl={iconUrl}
        fallbackText={fallbackText}
        round={roundIcon}
        sizeClass="h-12 w-12"
        textClass="text-lg"
      />
      {title && <p className="text-sm font-medium text-slate-900 dark:text-white">{title}</p>}
      {subtitle && (
        <p className="font-mono text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
      )}
    </button>
  );
}

/** 一覧内で変更の無いカードまで再描画しない。 */
export const MemberCard = memo(MemberCardComponent);
