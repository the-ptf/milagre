import { useEffect, useRef, useState, type ClipboardEvent, type RefObject } from "react";
import { droppedImageMentions, shiftImageMentions } from "@milagre/shared/prompt-mentions";
import { insertImageMentions } from "../../lib/file-mentions";
import type { PromptEditorHandle } from "../PromptEditor";
import type { QuickImage, useQuickImages } from "../useQuickImages";

const KEPT_DRAFTS = 20;

/**
 * Angelo's photos as `[Image #N]` chips in its field, as the main composer shows them: each photo added drops its chip
 * at the caret, deleting the chip drops the photo, and removing the photo takes its chip out and renumbers the rest.
 * A draft whose chips dropped photos keeps that photo list, so undo or leaving the sent-prompt history brings both back.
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
  const kept = useRef(new Map<string, QuickImage[]>());

  function keep(draft: string, photos: QuickImage[]) {
    kept.current.delete(draft);
    kept.current.set(draft, photos);
    if (kept.current.size > KEPT_DRAFTS) kept.current.delete(kept.current.keys().next().value!);
  }

  async function attach(promise: Promise<number[]>, range = editor.current?.getSelection()) {
    if (!enabled) return;
    const original = latest.current;
    const indices = await promise;
    if (!indices.length) return;
    kept.current.clear();
    const end = editor.current?.getSelection().end ?? latest.current.length;
    const inserted = insertImageMentions(latest.current, indices, latest.current === original && range ? range : { start: end, end });
    const before = attached.current().filter((_, index) => !indices.includes(index + 1));
    const next = reconcile(inserted.value, before);
    latest.current = next;
    setText(next);
    editor.current?.setSelection(Math.max(0, Math.min(next.length, inserted.caret - (inserted.value.length - next.length))));
  }

  /** `before`: the photos the previous draft had, when this edit also added some. */
  function reconcile(next: string, before?: QuickImage[]) {
    const photos = attached.current();
    const dropped = droppedImageMentions(latest.current, next, photos.length);
    if (!dropped.removed.length) return next;
    keep(latest.current, before ?? photos);
    for (const index of dropped.removed) {
      const image = photos[index - 1];
      if (image) attached.remove(image.id);
    }
    keep(dropped.text, attached.current());
    return dropped.text;
  }

  /** `replay`: undo, redo or the sent-prompt history put back a draft, so its photos come back with it. */
  function typed(next: string, replay = false) {
    const photos = enabled && replay ? kept.current.get(next) : undefined;
    if (!photos) return reconcile(next);
    attached.restore(photos);
    return next;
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
    clear() {
      kept.current.clear();
      attached.clear();
    },
    remove(id: string) {
      kept.current.clear();
      const index = attached.current().findIndex((image) => image.id === id);
      attached.remove(id);
      if (enabled && index >= 0) setText((current) => shiftImageMentions(current, index + 1));
    },
  };
}
