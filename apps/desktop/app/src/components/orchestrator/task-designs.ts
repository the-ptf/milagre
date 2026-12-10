import { useEffect, useState } from "react";
import type { ArtifactRef } from "../../model";
import { bridgeForKey } from "../../lib/computer-bridge";

const NONE: ArtifactRef[] = [];

/** The designs a task's Chat saved, in the canvas's order, for the owner to review without opening the Chat first. */
export function useTaskDesigns(key: string | null): ArtifactRef[] {
  const [read, setRead] = useState<{ key: string; designs: ArtifactRef[] } | null>(null);
  useEffect(() => {
    const list = key ? bridgeForKey(key).artifacts?.list : undefined;
    if (!key || !list) return;
    let live = true;
    list({ chatId: key })
      .then((refs) => live && setRead({ key, designs: refs.filter((ref) => ref.format === "design") }))
      .catch(() => live && setRead({ key, designs: NONE }));
    return () => {
      live = false;
    };
  }, [key]);
  return read && read.key === key ? read.designs : NONE;
}
