import { useState } from "react";
import { designFeedbackMessage } from "@milagre/shared/artifact";
import type { ArtifactRef } from "@milagre/shared/model";

const sameRef = (a: ArtifactRef, b: ArtifactRef) => a.id === b.id && a.version === b.version;

/**
 * The design chosen on the phone's canvas. `chosen` ("id:version") is the Chat's choice when the canvas opened; a choice
 * or take-back made here wins over it, since the route doesn't hear about the messages this canvas sends.
 */
export function useDesignChoice(chosen: string | undefined, post: (text: string) => void) {
  const [here, setHere] = useState<{ ref: ArtifactRef | null } | null>(null);
  const opened = chosen ? { id: chosen.slice(0, chosen.lastIndexOf(":")), version: Number(chosen.slice(chosen.lastIndexOf(":") + 1)), title: "" } : null;
  const current = here ? here.ref : opened;
  const isChosen = (ref: ArtifactRef | undefined) => !!ref && !!current && sameRef(ref, current);
  return {
    chosenId: current?.id ?? null,
    chosen: current ? `${current.id}:${current.version}` : undefined,
    isChosen,
    choose: (ref: ArtifactRef) => {
      if (isChosen(ref)) return;
      setHere({ ref });
      post(designFeedbackMessage({ choice: ref, comments: [] }));
    },
    unchoose: (ref: ArtifactRef) => {
      if (!isChosen(ref)) return;
      setHere({ ref: null });
      post(designFeedbackMessage({ unchoice: ref, comments: [] }));
    },
    forget: (id: string) => setHere((state) => (state?.ref?.id === id ? { ref: null } : state)),
  };
}
