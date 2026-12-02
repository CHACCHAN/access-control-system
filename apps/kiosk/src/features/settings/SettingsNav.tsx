import { type LayoutPage, settingsLayout } from "./layout";

/**
 * 設定画面の左の列。分類ごとのページの一覧(さがす欄は上の帯にある)。
 * 保存していない変更やエラーがあるページには「変更あり」を付ける
 */
export function SettingsNav(props: {
  /** 開いているページ。さがしている間は null */
  activePageId: string | null;
  onOpenPage: (page: LayoutPage) => void;
  hasChanges: (page: LayoutPage) => boolean;
}) {
  const { activePageId, onOpenPage, hasChanges } = props;
  return (
    <nav aria-label="設定のページ" className="flex w-72 shrink-0 flex-col border-r border-field/20">
      <div className="min-h-0 flex-1 overflow-y-auto pt-1 pb-2">
        {settingsLayout.map((category) => (
          <div key={category.title}>
            <h2 className="px-10 pt-2 pb-1 text-sm font-medium text-field/60">{category.title}</h2>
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
        ))}
      </div>
    </nav>
  );
}
