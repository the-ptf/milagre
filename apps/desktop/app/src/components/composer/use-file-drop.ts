import { useMemo, useState, type RefObject } from "react";
import { insertImageMentions } from "../../lib/file-mentions";
import type { DraftStore } from "../../lib/draft-store";
import { useFileDropZone } from "../FileDropZone";
import { mergeRefs } from "../primitives/Tooltip";
import type { ImageDraft } from "../usePastedImages";

/** Files dropped anywhere on the Chat attach to the draft as image mentions and focus the prompt. `ref` goes on the Chat's root. */
export function useFileDrop(imageDraft: ImageDraft, store: DraftStore, root: RefObject<HTMLDivElement | null>) {
  const [zone, setZone] = useState<HTMLDivElement | null>(null);
  const over = useFileDropZone(zone, (files, target) => {
    void imageDraft.attachFiles(files).then((indices) => {
      if (!indices.length) return;
      store.setText(insertImageMentions(store.text(), indices).value);
    });
    target.querySelector<HTMLElement>("[data-prompt-editor]")?.focus();
  });
  const ref = useMemo(() => mergeRefs(root, setZone), [root]);
  return { ref, zone, over };
}
