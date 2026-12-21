import { type KeyboardEvent, useLayoutEffect, useRef } from "react";

/** 背後を inert にした画面で、開閉時のフォーカスとキーボード操作をそろえる */
export function useDialog(cancel: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);

  // 確認を取り消したときなど、押したボタンが消えてもキー操作を続けられるようにする
  useLayoutEffect(() => {
    if (document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
    if (event.key !== "Tab") return;
    const dialog = event.currentTarget;
    const targets = dialog.querySelectorAll<HTMLElement>("button:enabled, a[href], input:enabled");
    const first = targets[0];
    const last = targets[targets.length - 1];
    if (!first || !last) {
      event.preventDefault();
      return;
    }
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  return { ref, tabIndex: -1, onKeyDown };
}
