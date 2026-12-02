/** 設定の文の {name} や {count} を置き換える(サーバーと同じ規則。packages/contracts/src/text.ts) */
export { fill } from "@acs/contracts";

/** 設定で改行した所で行を分けて出す */
export function Lines({ text }: { text: string }) {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line, index) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: 行の順番そのものが意味を持つ
      <span key={index} className="block">
        {line}
      </span>
    ));
}
