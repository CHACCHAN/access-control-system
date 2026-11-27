import type { SettingKey } from "@acs/contracts";
import { createContext } from "react";

/**
 * 設定画面で、いま画面に出ている値(保存前の下書きを含む)を読む。
 * ほかの項目の値も使う入力部品(声の試し聞きなど)のためのもの。
 */
export const DraftValues = createContext<(key: SettingKey) => unknown>(() => undefined);
