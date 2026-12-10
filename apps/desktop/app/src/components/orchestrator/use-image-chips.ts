import { useEffect, useRef, useState, type ClipboardEvent, type RefObject } from "react";
import { droppedImageMentions, shiftImageMentions } from "@milagre/shared/prompt-mentions";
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
    const inserted = insertImageMentions(latest.current, indices, latest.current === original && range ? range : { start: end, end });
    const next = typed(inserted.value);
    latest.current = next;
    setText(next);
    editor.current?.setSelection(Math.max(0, Math.min(next.length, inserted.caret - (inserted.value.length - next.length))));
  }

  function typed(next: string) {
    const photos = attached.current();
    const dropped = droppedImageMentions(latest.current, next, photos.length);
    for (const index of dropped.removed) {
      const image = photos[index - 1];
      if (image) attached.remove(image.id);
    }
    return dropped.text;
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
    typed,
    remove(id: string) {
      const index = attached.current().findIndex((image) => image.id === id);
      attached.remove(id);
      if (enabled && index >= 0) setText((current) => shiftImageMentions(current, index + 1));
    },
  };
}
