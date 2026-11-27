import type { Member } from "./types";

/**
 * メンバーの写真を青焼きにして出す。写真がなければ何も出さない
 * (頭文字の丸などの代わりは置かない)。
 */
export function Portrait({ member, className }: { member: Member; className?: string }) {
  if (!member.iconUrl) return null;
  return (
    <img
      src={member.iconUrl}
      alt=""
      className={`shrink-0 rounded-[2px] object-cover ${className ?? ""}`}
      style={{ filter: "url(#cyano)" }}
    />
  );
}
