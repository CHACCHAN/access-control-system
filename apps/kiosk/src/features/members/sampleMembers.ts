import type { Member } from "./types";

/**
 * デザイン確認用のサンプル。upstream モジュール(上流 API のミラー)ができたら削除する。
 * 名前は架空のもの。
 */
const at = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  const date = new Date();
  date.setHours(h ?? 0, m ?? 0, 0, 0);
  return date;
};

export const sampleMembers: Member[] = [
  { id: "s01", name: "佐藤 陽菜", status: "present", since: at("08:52") },
  { id: "s02", name: "高橋 蓮", status: "present", since: at("09:15") },
  { id: "s03", name: "伊藤 結衣", status: "present", since: at("09:40") },
  { id: "s04", name: "渡辺 湊", status: "present", since: at("10:02") },
  { id: "s05", name: "山本 さくら", status: "present", since: at("10:31") },
  { id: "s06", name: "中村 悠真", status: "present", since: at("13:05") },
  { id: "s07", name: "小林 葵", status: "away", since: at("12:10") },
  { id: "s08", name: "加藤 大和", status: "away", since: at("13:48") },
  { id: "s09", name: "吉田 芽依", status: "away", since: at("14:20") },
  { id: "s10", name: "山田 颯太", status: "left", since: at("17:30") },
  { id: "s11", name: "松本 莉子", status: "left", since: at("18:02") },
  { id: "s12", name: "井上 樹", status: "left", since: at("18:45") },
  { id: "s13", name: "木村 美咲", status: "left", since: at("19:10") },
  { id: "s14", name: "林 陸", status: "left", since: at("19:26") },
  { id: "s15", name: "清水 楓", status: "left", since: at("20:03") },
];
