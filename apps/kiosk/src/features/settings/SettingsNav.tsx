import { useEffect, useState } from "react";
import { type LayoutPage, settingsLayout } from "./layout";

/**
 * 設定画面の左の列。分類ごとのページの一覧(さがす欄は上の帯にある)。
 * 広げるのは 1 つの分類だけ(開いているページの分類)。ほかの分類は名前だけを出し、押すと広げる。
 * 保存していない変更やエラーがあるページには「変更あり」を付け、たたんだ分類にも印を出す
 */
export function SettingsNav(props: {
  /** 開いているページ。さがしている間は null */
  activePageId: string | null;
  onOpenPage: (page: LayoutPage) => void;
  hasChanges: (page: LayoutPage) => boolean;
}) {
  const { activePageId, onOpenPage, hasChanges } = props;
  const activeCategory = settingsLayout.find((category) =>
    category.pages.some((page) => page.id === activePageId),
  )?.title;
  const [expanded, setExpanded] = useState(activeCategory ?? settingsLayout[0]?.title);

  // ほかの分類のページを開いたら(さがした結果から開いたなど)、その分類を広げる
  useEffect(() => {
    if (activeCategory) setExpanded(activeCategory);
  }, [activeCategory]);

  return (
    <nav aria-label="設定のページ" className="flex w-72 shrink-0 flex-col border-r border-field/20">
      <div className="min-h-0 flex-1 overflow-y-auto pt-1 pb-2">
        {settingsLayout.map((category) => {
          const open = category.title === expanded;
          const changed = category.pages.some(hasChanges);
          const listId = `nav-${category.title}`;
          return (
            <div key={category.title} className="border-b border-field/10 last:border-b-0">
              <button
                type="button"
                aria-expanded={open}
                aria-controls={listId}
                onClick={() => setExpanded(open ? undefined : category.title)}
                className="flex w-full items-center justify-between px-10 pt-4 pb-3 text-left hover:bg-field/8"
              >
                <span
                  className={`text-base font-medium ${
                    category.title === activeCategory ? "text-field" : "text-field/70"
                  }`}
                >
                  {category.title}
                </span>
                <span className="flex items-center gap-3 text-sm text-field/60">
                  {!open && changed && <span className="text-field/80">変更あり</span>}
                  <span aria-hidden="true">{open ? "−" : "+"}</span>
                </span>
              </button>
              {open && (
                <div id={listId} className="pb-2">
                  {category.pages.map((page) => {
                    const active = page.id === activePageId;
                    return (
                      <button
                        key={page.id}
                        type="button"
                        onClick={() => onOpenPage(page)}
                        aria-current={active ? "page" : undefined}
                        className={`flex w-full items-center justify-between px-10 py-[7px] text-left text-lg transition-colors ${
                          active ? "bg-field text-paper" : "hover:bg-field/8"
                        }`}
                      >
                        {page.title}
                        {hasChanges(page) && (
                          <span className={`text-sm ${active ? "text-paper/80" : "text-field/70"}`}>
                            変更あり
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </nav>
  );
}
