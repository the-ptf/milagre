import { useEffect, useRef, useState, type ClipboardEvent, type RefObject } from "react";
import { mentionedImages, shiftImageMentions } from "@milagre/shared/prompt-mentions";
import { insertImageMentions } from "../../lib/file-mentions";
import type { PromptEditorHandle } from "../PromptEditor";
import type { useQuickImages } from "../useQuickImages";

/**
 * Angelo's photos as `[Image #N]` chips in its field, as the main composer shows them: each photo added drops its chip
 * at the caret, deleting the chip drops the photo, and removing the photo takes its chip out and renumbers the rest.
 */
export function useImageChips(
  enabled: boolean,
  attached: ReturnType<typeof useQuickImages>,
  text: string,
  setText: (update: string | ((current: string) => string)) => void,
  editor: RefObject<PromptEditorHandle | null>,
) {
  const latest = useRef(text);
  useEffect(() => {
    latest.current = text;
  }, [text]);
  const [previewId, setPreviewId] = useState<string | null>(null);

  async function attach(promise: Promise<number[]>, range = editor.current?.getSelection()) {
    if (!enabled) return;
    const original = latest.current;
    const indices = await promise;
    if (!indices.length) return;
    const end = editor.current?.getSelection().end ?? latest.current.length;
    const next = insertImageMentions(latest.current, indices, latest.current === original && range ? range : { start: end, end });
    latest.current = next.value;
    setText(next.value);
    editor.current?.setSelection(next.caret);
  }

  return {
    previewId,
    setPreviewId,
    attach,
    paste(event: ClipboardEvent<HTMLElement>) {
      const range = editor.current?.getSelection();
      void attach(attached.onPaste(event), range);
    },
    open(index: number) {
      setPreviewId(attached.images[index - 1]?.id ?? null);
    },
    typed(next: string) {
      const count = attached.images.length;
      const after = mentionedImages(next, count);
      const removed = [...mentionedImages(latest.current, count)].filter((index) => !after.has(index)).sort((a, b) => b - a);
      for (const index of removed) {
        const image = attached.images[index - 1];
        if (image) attached.remove(image.id);
        next = shiftImageMentions(next, index);
      }
      return next;
    },
    remove(id: string) {
      const index = attached.images.findIndex((image) => image.id === id);
      attached.remove(id);
      if (enabled && index >= 0) setText((current) => shiftImageMentions(current, index + 1));
    },
  };
}
