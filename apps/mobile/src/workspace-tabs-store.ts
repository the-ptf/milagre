import { PHONE_PAGES, PHONE_TERMINALS, scopeKey, tabScope } from "./workspace-tabs-kinds";
import { deviceSetting } from "./device-setting";
import { Directory, File, Paths } from "expo-file-system";
import { useEffect, useSyncExternalStore } from "react";
import { EMPTY_TABS, openTab, parseTabSets, type TabSet, type WorkspaceTab } from "@milagre/shared/workspace-tabs";

const REMEMBERED_WORKSPACES = 40;
const folder = new Directory(Paths.document, "workspace-tabs");
const file = new File(folder, "sets.json");

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const notify = () => listeners.forEach((listener) => listener());

export const useWorkspaceTabs = deviceSetting(
  "milagre.workspace-tabs.v1",
  false,
  (saved) => saved === "on",
  (next) => (next ? "on" : "off"),
);
export const workspaceTabsEnabled = useWorkspaceTabs.get;

type MobileSet = TabSet & { changesClosed?: boolean };
type MobileSets = Record<string, MobileSet & { at: number }>;

function readSets(raw: string): MobileSets {
  const saved: MobileSets = parseTabSets(raw);
  const metadata = JSON.parse(raw);
  for (const [key, set] of Object.entries(saved)) {
    if (set.tabs.some((tab) => tab.kind === "diff")) continue;
    const { changesClosed, changesIndex, active } = metadata[key];
    if (changesClosed === true) set.changesClosed = true;
    else if (Number.isSafeInteger(changesIndex) && changesIndex >= 0) {
      set.tabs.splice(changesIndex, 0, { kind: "diff" });
      if (active === "diff") set.active = active;
    }
  }
  return saved;
}

function writeSets(sets: MobileSets) {
  const recent = Object.entries(sets)
    .filter(([, set]) => set.tabs.length || set.changesClosed)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, REMEMBERED_WORKSPACES);
  return JSON.stringify(
    Object.fromEntries(
      recent.map(([key, set]) => {
        const changesIndex = set.tabs.findIndex((tab) => tab.kind === "diff");
        if (changesIndex < 0) return [key, set];
        return [key, { ...set, tabs: set.tabs.filter((tab) => tab.kind !== "diff"), changesIndex }];
      }),
    ),
  );
}

let sets: MobileSets = {};
let pending: (() => void)[] | null = [];
void (async () => {
  try {
    if (file.exists) sets = readSets(await file.text());
  } catch {}
  const queued = pending;
  pending = null;
  queued?.forEach((update) => update());
  notify();
})();

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      if (!folder.exists) folder.create({ intermediates: true });
      if (!file.exists) file.create();
      void file.write(writeSets(sets));
    } catch {}
  }, 300);
}

export function tabSet(workspace: string): MobileSet {
  return sets[workspace] ?? EMPTY_TABS;
}

export function updateTabSet(workspace: string, change: (set: MobileSet) => TabSet) {
  if (pending) {
    pending.push(() => updateTabSet(workspace, change));
    return;
  }
  const current = tabSet(workspace);
  const next = change(current);
  if (next === current) return;
  const changesClosed = !next.tabs.some((tab) => tab.kind === "diff") && (current.changesClosed || current.tabs.some((tab) => tab.kind === "diff"));
  sets = { ...sets, [workspace]: { tabs: next.tabs, active: next.active, at: Date.now(), ...(changesClosed ? { changesClosed } : {}) } };
  notify();
  save();
}

export function useTabSet(workspace: string | null): TabSet {
  return useSyncExternalStore(subscribe, () => (workspace ? tabSet(workspace) : EMPTY_TABS));
}

type PhoneSession = {
  client?: { url: string } | null;
  snapshot?: {
    project: {
      path: string;
      link?: unknown;
      state: { sessions: Record<string, { worktree_id: number }>; worktrees: Record<string, { id: number; path: string }> };
    };
  } | null;
};

/** The phone opening a Chat's Browser or Terminal: its tab set gets a tab that opens it again. */
function notePhoneTab(session: PhoneSession, chatKey: string, tab: WorkspaceTab) {
  const snapshot = session.snapshot;
  if (!workspaceTabsEnabled() || !session.client || !snapshot || !chatKey.startsWith(`${snapshot.project.path}#`)) return;
  const scope = tabScope(snapshot.project, Number(chatKey.slice(chatKey.lastIndexOf("#") + 1)), undefined);
  if (scope === undefined) return;
  updateTabSet(`${session.client.url}|${scopeKey(snapshot.project.path, scope)}`, (current) => openTab(current, tab));
}

/** A sheet that shows a Chat's Browser pages or Terminals keeps a tab for them in its Worktree's set while tabs are on. */
export function useNotePhoneTab(session: PhoneSession, hostId: string | undefined, chatKey: string | undefined, kind: "browser" | "terminal") {
  const ready = !!session.snapshot && session.client?.url === hostId;
  useEffect(() => {
    if (!ready || !chatKey) return;
    const chatId = Number(chatKey.slice(chatKey.lastIndexOf("#") + 1));
    notePhoneTab(session, chatKey, kind === "browser" ? { kind, chatId, pageId: PHONE_PAGES } : { kind, chatId, terminalId: PHONE_TERMINALS });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- notes once per Chat the sheet opens on
  }, [ready, chatKey, kind]);
}
