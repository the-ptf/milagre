import { chatKey } from "@milagre/shared/agent-runs";
import { useCallback, useLayoutEffect, type RefObject } from "react";

let pending: { key: string; controller: AbortController } | null = null;
const prompts = new Map<string, HTMLDivElement>();

function cancelFocus() {
  pending?.controller.abort();
  pending = null;
}

function focusPending() {
  if (!pending) return;
  const editor = prompts.get(pending.key)?.querySelector<HTMLElement>("[data-prompt-editor]");
  if (!editor?.isContentEditable) return;
  editor.focus({ preventScroll: true });
  if (document.activeElement === editor) cancelFocus();
}

export function requestSidebarFocus(scope: string, id: string) {
  cancelFocus();
  const controller = new AbortController();
  pending = { key: chatKey(scope, Number(id)), controller };
  const options = { capture: true, signal: controller.signal };
  document.addEventListener("focusin", cancelFocus, options);
  document.addEventListener("click", cancelFocus, options);
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.metaKey || event.ctrlKey || event.key === "Escape") cancelFocus();
    },
    options,
  );
  focusPending();
}

export function usePromptFocus(root: RefObject<HTMLDivElement | null>, chatId: string | undefined, offScreen: boolean) {
  useLayoutEffect(() => {
    if (offScreen || !chatId || !root.current) return;
    prompts.set(chatId, root.current);
    focusPending();
    return () => void prompts.delete(chatId);
  });

  return useCallback(
    (atEnd = false) => {
      requestAnimationFrame(() => {
        const editor = root.current?.querySelector<HTMLElement>("[data-prompt-editor]");
        editor?.focus();
        if (atEnd && editor) {
          const range = document.createRange();
          range.selectNodeContents(editor);
          range.collapse(false);
          window.getSelection()?.removeAllRanges();
          window.getSelection()?.addRange(range);
        }
      });
    },
    [root],
  );
}
