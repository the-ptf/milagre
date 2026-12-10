import { useEffect, useMemo, useState } from "react";
import { designGroups, type ArtifactSummary } from "@milagre/shared/artifact";
import { openDesigns } from "./artifact";
import {
  OPEN_ARTIFACT,
  OPEN_PARADISE,
  artifactShortcuts,
  lastArtifactPage,
  rememberChoice,
  rememberedChoice,
  rememberedTab,
  transcriptChoice,
} from "./artifact-pages";
import { usePanelTabs, type DesignsTab } from "./panel-tabs";
import { useRunShape, useSession } from "./session";

type Caller = { url: string; call: <T>(method: string, args: unknown[]) => Promise<T> };
type Found = { key: string; designs: ArtifactSummary[]; page: ArtifactSummary | null };

/**
 * Paradise and the HTML page of a Chat, as entries of its ⋯ menu and its New tab: each shows once the Chat has one, and
 * `select` opens it (the design or tab last viewed there) through `open`, else in the iPad's panel or full screen on a phone.
 * `bodies` are the user messages the Chat has loaded; the canvas reopens with the design choice they make. Only the latest
 * page is loaded, so with no choice in them a remembered one is cleared only when they take that one back.
 */
export function useArtifactShortcuts(
  client: Caller | null,
  projectPath: string | undefined,
  id: string | undefined,
  open?: (target: DesignsTab) => void,
  bodies?: string[],
) {
  const { snapshot } = useSession();
  const openTab = usePanelTabs();
  const show = (target: DesignsTab) => (open ? open(target) : openDesigns(openTab, target));
  const chatId = projectPath && id ? `${projectPath}#${id}` : undefined;
  const run = !!useRunShape(chatId);
  const lastId = id && snapshot?.project.path === projectPath ? snapshot?.project.state.sessions[Number(id)]?.summary?.lastId : undefined;
  const key = client && chatId ? `${client.url}|${chatId}` : "";
  const [found, setFound] = useState<Found | null>(null);
  const { chosen, taken } = useMemo(() => transcriptChoice(bodies ?? []), [bodies]);
  useEffect(() => {
    if (!client || !chatId) return;
    if (chosen !== undefined) rememberChoice(client.url, chatId, chosen ?? undefined);
    else if (taken.split(" ").includes(rememberedChoice(client.url, chatId) ?? "")) rememberChoice(client.url, chatId, undefined);
  }, [client, chatId, chosen, taken]);
  useEffect(() => {
    if (!client || !chatId) return;
    let live = true;
    client
      .call<ArtifactSummary[]>("artifact:list", [{ chatId }])
      .then((list) => {
        if (!live || !Array.isArray(list)) return;
        const designs = designGroups(list.filter((item) => item.format === "design")).flatMap((row) => row.designs);
        setFound({ key: `${client.url}|${chatId}`, designs, page: list.find((item) => item.format === "html") ?? null });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [client, chatId, lastId, run]);
  const shown = found?.key === key ? found : null;
  const designs = shown?.designs ?? [];
  const page = shown?.page ?? null;
  const items = artifactShortcuts(designs.length, page);
  const select = (choice: string) => {
    if (!client || !chatId || (choice !== OPEN_PARADISE && choice !== OPEN_ARTIFACT)) return false;
    const hostId = client.url;
    if (choice === OPEN_ARTIFACT && page) {
      const tab = rememberedTab(hostId, chatId, page.id);
      show({ hostId, chatId, id: page.id, html: true, ...(tab ? { tab } : {}) });
    }
    const last = lastArtifactPage(hostId, chatId)?.design;
    const design = designs.find((item) => item.id === last) ?? designs[0];
    const chosenHere = rememberedChoice(hostId, chatId);
    if (choice === OPEN_PARADISE && design) show({ hostId, chatId, id: design.id, ...(chosenHere ? { chosen: chosenHere } : {}) });
    return true;
  };
  return { items, select };
}
