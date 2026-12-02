/**
 * 文の {name} や {count} を置き換える。知らない名前はそのまま残す。
 * 設定の文(キオスク)と、作り置きのセリフ・LLM への指示(サーバー)で同じ規則を使う
 */
export const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? String(values[key]) : whole,
  );
