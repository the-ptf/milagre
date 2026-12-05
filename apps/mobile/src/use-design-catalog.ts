import { useEffect, useSyncExternalStore } from "react";
import type { ArtifactRef } from "@milagre/shared/model";
import type { Client } from "./client";
import { designCatalog, designDeleted, readDesignCatalog, subscribeDesignCatalog } from "./design-catalog";

export { markDesignDeleted } from "./design-catalog";

export function useArtifactCatalog(client: Client | null, chatId: string | undefined, refs: ArtifactRef[]) {
  const catalog = useSyncExternalStore(subscribeDesignCatalog, () => designCatalog(client, chatId));
  const refsRevision = refs.map((ref) => `${ref.id}:${ref.version}`).join("|");
  const revision = refsRevision ? `designs-on|${refsRevision}` : "";
  useEffect(() => {
    if (client && chatId && revision && !chatId.includes("#new:"))
      void readDesignCatalog(
        client,
        chatId,
        revision,
        refs.filter((ref) => !ref.format).map((ref) => ref.id),
        true,
        refs.filter((ref) => ref.format === "design").map((ref) => ref.id),
      );
  }, [client, chatId, revision]);
  return (ref: ArtifactRef): "design" | "html" | null => {
    const format = ref.format ?? catalog?.find((item) => item.id === ref.id)?.format ?? null;
    return format === "html" ? "html" : format === "design" && !designDeleted(client, chatId, ref.id) ? "design" : null;
  };
}
