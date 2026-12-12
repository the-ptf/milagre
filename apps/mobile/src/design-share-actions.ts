import { useMemo, useState } from "react";
import { MAX_SHARED_SELECTION } from "@milagre/shared/artifact";
import { openArtifactShare } from "./artifact-page-menu";
import { confirmSheet } from "./confirm-store";

/** The Share bottom sheet: pick whether to publish this design alone or the whole workspace. */
function showShareSheet(hostId: string | undefined, chatId: string | undefined, designId: string) {
  confirmSheet("Share", undefined, [
    { text: "Share this design", onPress: () => openArtifactShare(hostId, chatId, "design", designId) },
    { text: "Share everything", onPress: () => openArtifactShare(hostId, chatId, "workspace") },
    { text: "Cancel", style: "cancel" },
  ]);
}

/**
 * The sharing actions of a design's menu, including the presentation's ordered list of designs.
 * `choose` returns false for any other action.
 */
export function useDesignShareActions(hostId: string | undefined, chatId: string | undefined, designs: readonly { id: string }[]) {
  const [picked, setPicked] = useState<string[]>([]);
  const presentation = useMemo(() => {
    const present = new Set(designs.map((design) => design.id));
    return picked.filter((id) => present.has(id));
  }, [designs, picked]);
  const choose = (action: string, id: string) => {
    if (action === "share") showShareSheet(hostId, chatId, id);
    else if (action === "present-toggle")
      setPicked(presentation.includes(id) ? presentation.filter((item) => item !== id) : [...presentation, id].slice(0, MAX_SHARED_SELECTION));
    else if (action === "share-presentation") openArtifactShare(hostId, chatId, "selection", undefined, presentation);
    else if (action === "present-clear") setPicked([]);
    else return false;
    return true;
  };
  return { presentation, choose };
}
