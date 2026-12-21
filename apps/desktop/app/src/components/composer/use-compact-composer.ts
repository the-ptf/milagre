import { useLayoutEffect, useState, type RefObject } from "react";
import type { ComposerStyle } from "@milagre/shared/appearance";
import type { PromptEditorHandle } from "../PromptEditor";

const COMPACT = {
  compact: true,
  surface: "p-2",
  grid: "items-center",
  prompt: "col-start-2",
  editor: "min-h-7 px-1 py-1",
  controls: "row-start-1",
};
const TALL = {
  compact: false,
  surface: "p-3",
  grid: "items-end",
  prompt: "col-span-full",
  editor: "min-h-[68px] px-2 py-2",
  controls: "row-start-2",
};

function wraps(root: HTMLElement) {
  const style = getComputedStyle(root);
  const text = root.scrollHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  return text > parseFloat(style.lineHeight) * 1.5;
}

/**
 * The composer's one-row or tall layout, as classes for its parts. Once the prompt wraps it opens into the tall layout and stays there
 * until the draft is empty again: deciding the way back by measuring would flip between the two layouts, because the
 * tall one gives the same text more room.
 */
export function useCompactComposer(style: ComposerStyle, draft: string, editor: RefObject<PromptEditorHandle | null>) {
  const [grown, setGrown] = useState(false);
  if (grown && !draft) setGrown(false);
  const compact = style === "compact" && !grown;
  useLayoutEffect(() => {
    const root = editor.current?.root;
    if (!compact || !draft || !root) return;
    const check = () => {
      if (wraps(root)) setGrown(true);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(root);
    return () => observer.disconnect();
  }, [compact, draft, editor]);
  return compact ? COMPACT : TALL;
}
