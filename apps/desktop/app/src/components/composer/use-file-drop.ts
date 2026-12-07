import type { DragEvent } from "react";
import { insertImageMentions } from "../../lib/file-mentions";
import type { DraftStore } from "../../lib/draft-store";
import type { ImageDraft } from "../usePastedImages";

/** Files dropped anywhere on the Chat attach to the draft as image mentions and focus the prompt. */
export function useFileDrop(imageDraft: ImageDraft, store: DraftStore) {
  return {
    onDragOver(event: DragEvent<HTMLDivElement>) {
      if (!Array.from(event.dataTransfer.types).includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    },
    onDrop(event: DragEvent<HTMLDivElement>) {
      const files = Array.from(event.dataTransfer.files);
      if (!files.length) return;
      event.preventDefault();
      void imageDraft.attachFiles(files).then((indices) => {
        if (!indices.length) return;
        store.setText(insertImageMentions(store.text(), indices).value);
      });
      event.currentTarget.querySelector<HTMLElement>("[data-prompt-editor]")?.focus();
    },
  };
}
