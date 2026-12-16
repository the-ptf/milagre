import { settleSnooze, snoozeAt, snoozeMarkFor, snoozePatch, WAKE, type SnoozeMark } from "./snooze-actions";
import type { FoldedTabs } from "./workspace-tabs-kinds";
import { chatSummary } from "@milagre/shared/chat-summary";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as Clipboard from "expo-clipboard";
import type { Href } from "expo-router";
import { LaptopIcon } from "./icon-data.ts";
import { chatTitle } from "@milagre/shared/chats";
import type { AgentSession } from "@milagre/shared/model";
import type { Client } from "./client";
import { isLinkScopeKey } from "@milagre/shared/chat-scopes";
import { useComposer, type MobilePendingChat, type Session } from "./session";
import { savedChatDefaults, savedChatPins, savedHosts } from "./hosts-native";
import { newChatProjects, noProjectChoice, pickNewChatProject } from "./new-chat-project";
import { useLinks } from "./use-links";
import { endNamer, fleetLinkHosts, linkWorktree, linkedLabels, type LinkChat, type LinkComputer } from "./chat-links";
import { fleetComputersOf, linksOf, readFleetComputers, refreshLinks } from "./links-store";
import { linkWithChat, removeLinkFromChat } from "./link-actions";
import { afterSend, selectedModel, sendOptions, turnTarget } from "./turn-options";
import { shownChat } from "./chat-list-filter";
import { runChatAction } from "./chat-actions";
import { closeBeside, openBeside } from "./split-chats";
import { confirm } from "./confirm-store";
import { confirmLinkDelete, linkDeleteError } from "./link-delete";
import { deletedLinkText } from "@milagre/shared/worktree-link";
import { showChoiceSheet } from "./choice-store";
import { clearArchiveNotice, showArchiveNotice } from "./archive";
import { undoHistory } from "./undo-history";
import type { UndoAction } from "@milagre/shared/undo-history";
import { lastUserModel } from "@milagre/shared/agent-runs";
import { CHAT_ROW_FIELDS } from "@milagre/shared/chat-row";
import { saveChatRowShow, useChatRowShow } from "./chat-row-store";
import { allComputers, chatsHomePath } from "./all-computers";
import type { HostView, ProjectCopy } from "./all-computers-store";
import { SENT_FROM } from "./sent-from";
import { type Destination, type HostBuild, type DoneMark } from "./navigation-build";
import { type RowActions, type RowView } from "./navigation-row";

import type { Dispatch, RefObject, SetStateAction } from "react";

export const ROW_FIELDS = CHAT_ROW_FIELDS.filter((field) => field.id !== "computer");
export type NavigationActionsContext = {
  busy: boolean;
  setBusy: (busy: boolean) => void;
  setError: (error: string) => void;
  session: Session;
  currentHostId?: string;
  currentPath?: string;
  onNavigate: Destination;
  snoozeMinutes: number;
  clientOf: (hostId: string) => Client | null;
  copyOf: (hostId: string, projectPath: string) => ProjectCopy | undefined;
  archiveRequests: Set<string>;
  setDoneMarks: Dispatch<SetStateAction<ReadonlyMap<string, DoneMark>>>;
  setSnoozeMarks: Dispatch<SetStateAction<ReadonlyMap<string, SnoozeMark>>>;
  alive: RefObject<boolean>;
  links: ReturnType<typeof useLinks>;
  worktreeForLinks: RowView["worktreeForLinks"];
  endNames: ReturnType<typeof endNamer>;
  builds: HostBuild[];
  readComposer: () => ReturnType<typeof useComposer>;
  load: RowActions["load"];
  views: HostView[];
  addHostId: string | undefined;
  setPage: (page: "add" | null) => void;
  setAddHostId: (hostId: string | undefined) => void;
  setChatsFolded: Dispatch<SetStateAction<boolean>>;
  setDoneOpen: Dispatch<SetStateAction<boolean>>;
  setSnoozedOpen: Dispatch<SetStateAction<boolean>>;
  setSubchatOpen: Dispatch<SetStateAction<ReadonlySet<string>>>;
  registerHeader: RowActions["registerHeader"];
  reorderProjects: RowActions["reorderProjects"];
  rowShow: ReturnType<typeof useChatRowShow>;
};

function openActions(ctx: NavigationActionsContext) {
  const { busy, setBusy, setError, session, currentHostId, onNavigate, alive } = ctx;
  function navigateTo(hostId: string, projectPath: string, chatId?: number, pending?: MobilePendingChat, prefill?: string) {
    closeBeside();
    const params = { projectPath, hostId };
    if (chatId === undefined)
      onNavigate({
        pathname: "/chat",
        params: prefill ? { ...params, prefill } : params,
      });
    else if (pending?.accepted && pending.preview.targetSessionId !== null)
      onNavigate({
        pathname: "/chat",
        params: { ...params, id: String(pending.preview.targetSessionId) },
      });
    else if (pending)
      onNavigate({
        pathname: "/chat",
        params: {
          ...params,
          ...(pending.originSessionId !== null
            ? { id: String(pending.originSessionId) }
            : {
                worktreeId: String(pending.worktreeId),
                ...(pending.draft ? { draft: pending.draft } : {}),
              }),
        },
      });
    else
      onNavigate({
        pathname: "/chat",
        params: {
          ...params,
          id: String(chatId),
        },
      });
  }
  async function enter(hostId: string, projectPath: string, chatId?: number, pending?: MobilePendingChat, prefill?: string) {
    if (busy) return;
    const host = hostId === currentHostId ? undefined : allComputers.hostFor(hostId);
    if (chatId !== undefined && !pending && (hostId === currentHostId || host)) {
      const cached = session.openCachedChat(projectPath, chatId, host);
      if (cached) {
        navigateTo(hostId, projectPath, chatId);
        return;
      }
    }
    if (hostId === currentHostId && session.client) {
      navigateTo(hostId, projectPath, chatId, pending, prefill);
      return;
    }
    if (!host) {
      setError("This computer is no longer in your list.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (chatId !== undefined && !pending) {
        if (!(await session.openNotificationTarget(host, projectPath, chatId)) || !alive.current) return;
      } else if (!(await session.connect(host, false)) || !alive.current) return;
      navigateTo(hostId, projectPath, chatId, pending, prefill);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  return { navigateTo, enter };
}

function linkActions(ctx: NavigationActionsContext, open: ReturnType<typeof openActions>) {
  const { setError, session, currentHostId, currentPath, clientOf, copyOf, links, worktreeForLinks, endNames, builds, readComposer, load } = ctx;
  const { navigateTo } = open;
  function registered(hostId: string, projectPath: string, worktreePath: string | undefined, remote?: LinkComputer): { id: string; name?: string } | undefined {
    if (remote) return worktreePath ? linksOf(clientOf(hostId))?.projects.find((project) => project.path === projectPath) : undefined;
    const target = worktreeForLinks(projectPath, worktreePath);
    return target && { id: target.project_id, name: links.projectNameOf(target.project_id) };
  }
  function linkChatOf(
    projectPath: string,
    chat: AgentSession,
    messages?: Parameters<typeof chatTitle>[1],
    hostId = currentHostId ?? "",
    remote?: LinkComputer,
  ): LinkChat | undefined {
    const copy = copyOf(hostId, projectPath);
    const worktree = copy && !copy.project.link ? copy.project.state.worktrees[chat.worktree_id] : undefined;
    const project = registered(hostId, projectPath, worktree?.path, remote);
    if (!copy || !worktree || !project) return undefined;
    return {
      projectPath: copy.project.path,
      projectName: project.name || copy.project.name || projectPath.split("/").at(-1) || "Project",
      projectId: project.id,
      chatId: chat.id,
      title: chatTitle(chat, messages ?? (copy.project.state.messages || []).filter((message) => message.session_id === chat.id)),
      branch: worktree.name,
      worktreePath: worktree.path,
      ...(remote ? { remote } : {}),
    };
  }
  function hostChats(hostId: string, first: string | undefined, remote?: LinkComputer) {
    const build = builds.find((item) => item.hostId === hostId);
    const paths = [...new Set([first, ...(build?.projects.map((item) => item.path) ?? [])].filter((path): path is string => !!path && !isLinkScopeKey(path)))];
    return paths.flatMap((projectPath) => {
      const copy = copyOf(hostId, projectPath);
      if (!copy || copy.project.link) return [];
      const byChat = new Map<number, typeof copy.project.state.messages>();
      for (const message of copy.project.state.messages || []) {
        const list = byChat.get(message.session_id) || [];
        list.push(message);
        byChat.set(message.session_id, list);
      }
      return Object.values(copy.project.state.sessions)
        .filter((chat) => !chat.archived && shownChat(chat, copy.runs.runs[`${copy.project.path}#${chat.id}`], chatSummary(chat, byChat.get(chat.id)).count))
        .sort((a, b) => b.id - a.id)
        .flatMap((chat) => linkChatOf(projectPath, chat, byChat.get(chat.id) ?? [], hostId, remote) ?? []);
    });
  }
  /** The current computer's Chats, then those of the phone's other computers it is paired with, which a Link reaches too. */
  async function linkChats(client: Client) {
    const known = fleetComputersOf(client);
    const reading = readFleetComputers(client);
    const fleet = fleetLinkHosts(known ?? (await reading), session.hosts, currentHostId);
    await Promise.all(
      fleet.map(({ hostId }) => {
        const other = clientOf(hostId);
        return other && !linksOf(other) ? refreshLinks(other) : undefined;
      }),
    );
    return [...hostChats(currentHostId ?? "", currentPath), ...fleet.flatMap(({ hostId, remote }) => hostChats(hostId, undefined, remote))];
  }
  async function askChat(projectPath: string, chat: AgentSession, message: { body: string; prompt: string }) {
    const copy = copyOf(currentHostId ?? "", projectPath);
    const client = session.client;
    const composer = readComposer();
    if (!copy || !client) throw new Error("Connection lost. Reconnect to your computer.");
    const key = `${copy.project.path}#${chat.id}`;
    const preferences = composer.preferences[key] || composer.defaults;
    const turn = turnTarget(composer.preferences[key], chat.provider, composer.defaults);
    const model = selectedModel(turn.provider, turn.model || (!turn.picked ? lastUserModel(copy.project.state, chat.id) : ""), session.models);
    await client.call("chat:send", [
      {
        projectPath: copy.project.path,
        sessionId: chat.id,
        worktreeId: chat.worktree_id,
        ...message,
        ...sendOptions(model, preferences),
        sentFrom: SENT_FROM,
      },
    ]);
    composer.setPreferences((current) => ({
      ...current,
      [key]: afterSend(current[key] || preferences, turn, chat.provider, model.id, !!copy.runs.runs[key]),
    }));
    session.expectActivity();
    await load(client.url, projectPath).catch(() => {});
  }
  function linkAction(projectPath: string, chat: AgentSession, action: "link-with" | "link-remove") {
    const client = session.client;
    const source = linkChatOf(projectPath, chat);
    if (!client || !source) return;
    setError("");
    clearArchiveNotice();
    if (action === "link-with")
      void linkChats(client).then((chats) =>
        linkWithChat({
          client,
          links: links.links,
          source,
          chats,
          send: (message) => askChat(projectPath, chat, message),
          notify: showArchiveNotice,
          onAsked: () => navigateTo(client.url, projectPath, chat.id),
        }),
      );
    else
      void removeLinkFromChat({
        client,
        ends: linkedLabels(links.links, linkWorktree(source), endNames),
        notify: showArchiveNotice,
      });
  }
  return { linkAction };
}

type ActRow = { hostId: string; path: string; chat: AgentSession; home?: boolean; folded?: FoldedTabs };

/** Done, Snooze and Delete on a Worktree's row reach every Chat it stands for. */
function rowMembers(row: ActRow, action: string, copy: ProjectCopy): AgentSession[] {
  if (!row.folded || !(action === "done" || action === "reopen" || action === "archive" || snoozePatch(action))) return [];
  return row.folded.chats.flatMap((id) => copy.project.state.sessions[id] ?? []);
}

function chatActions(ctx: NavigationActionsContext, link: ReturnType<typeof linkActions>) {
  const { setError, session, currentHostId, currentPath, onNavigate, snoozeMinutes, clientOf, copyOf, archiveRequests, setDoneMarks, setSnoozeMarks, alive } =
    ctx;
  const { linkAction } = link;
  function undoStep(row: ActRow, action: string): UndoAction | undefined {
    const run = (next: string) => () => void act(row, next, false);
    if (action === "done")
      return {
        text: "Moved to Done",
        kind: "done",
        undoneText: "Back in Chats",
        place: "list",
        undo: () => void act(row, "reopen", false).then(() => (row.chat.unread ? act(row, "unread", false) : undefined)),
        redo: run("done"),
      };
    if (action === "reopen")
      return {
        text: "Back in Chats",
        kind: "undone",
        undoneText: "Moved to Done",
        undoneKind: "done",
        place: "list",
        undo: run("done"),
        redo: run("reopen"),
      };
    const snooze = snoozeMarkFor(action);
    if (snooze?.until)
      return {
        text: "Snoozed",
        undoneText: "Back in Chats",
        place: "list",
        undo: run(WAKE),
        redo: run(action),
      };
    const wakeAt = row.chat.snoozed_until;
    if (action === WAKE && wakeAt && wakeAt > Date.now())
      return {
        text: "Back in Chats",
        kind: "undone",
        undoneText: "Snoozed",
        place: "list",
        undo: run(snoozeAt(wakeAt)),
        redo: run(WAKE),
      };
    if (action === "pin" || action === "unpin") {
      const other = action === "pin" ? "unpin" : "pin";
      return {
        text: action === "pin" ? "Pinned" : "Unpinned",
        undoneText: other === "pin" ? "Pinned" : "Unpinned",
        place: "list",
        undo: run(other),
        redo: run(action),
      };
    }
    return undefined;
  }
  async function act(row: ActRow, choice: string, record = true): Promise<void> {
    const { hostId, path: projectPath, chat } = row;
    const action = settleSnooze(choice, snoozeMinutes);
    if (action === "open-beside") {
      openBeside({ hostId, projectPath, chatId: chat.id });
      return;
    }
    const client = clientOf(hostId);
    const copy = copyOf(hostId, projectPath);
    if (action === "design-library") {
      onNavigate({ pathname: "/design-library", params: { hostId, path: projectPath, name: copy?.project.name || projectPath.split("/").at(-1) } }, true);
      return;
    }
    if (!copy || !client) return;
    const isCurrent = hostId === currentHostId;
    if (action === "link-with" || action === "link-remove") {
      if (isCurrent) linkAction(projectPath, chat, action);
      return;
    }
    const together = rowMembers(row, action, copy);
    if (together.length && action !== "archive") {
      const step = record ? undoStep(row, action) : undefined;
      if (step) undoHistory.record(step);
      const alone = (member: AgentSession): ActRow => ({ hostId, path: projectPath, chat: member, ...(row.home ? { home: true } : {}) });
      await Promise.all([chat, ...together].map((member) => act(alone(member), action, false)));
      return;
    }
    const archiveKey = `${hostId}|${projectPath}#${chat.id}`;
    if (archiveRequests.has(archiveKey)) return;
    const keys = action === "archive" ? [archiveKey, ...together.map((member) => `${hostId}|${projectPath}#${member.id}`)] : [archiveKey];
    const doneMark: DoneMark | undefined = action === "done" ? { doneAt: Date.now() } : action === "reopen" ? { doneAt: null } : undefined;
    const settleDone = () =>
      doneMark &&
      alive.current &&
      setDoneMarks((marks) => {
        if (marks.get(archiveKey) !== doneMark) return marks;
        const next = new Map(marks);
        next.delete(archiveKey);
        return next;
      });
    if (doneMark) setDoneMarks((marks) => new Map(marks).set(archiveKey, doneMark));
    const snoozeMark = snoozeMarkFor(action);
    const settleSnoozeMark = () =>
      snoozeMark &&
      alive.current &&
      setSnoozeMarks((marks) => {
        if (marks.get(archiveKey) !== snoozeMark) return marks;
        const next = new Map(marks);
        next.delete(archiveKey);
        return next;
      });
    if (snoozeMark) setSnoozeMarks((marks) => new Map(marks).set(archiveKey, snoozeMark));
    const step = record ? undoStep(row, action) : undefined;
    if (step) undoHistory.record(step);
    if (action === "archive") for (const key of keys) archiveRequests.add(key);
    let confirmed = false;
    setError("");
    clearArchiveNotice();
    try {
      const result = await runChatAction({
        action,
        chat,
        together,
        running: !!copy.runs.runs[`${copy.project.path}#${chat.id}`],
        client,
        projectPath: copy.project.path,
        state: copy.project.state,
        link: copy.project.link,
        chatsHome: row.home,
        hostId,
        pins: {
          saved: savedChatPins.pins(hostId),
          set: (sessions, id, order) => savedChatPins.set(hostId, copy.project.path, sessions, id, order),
        },
        onConfirm: () => {
          confirmed = true;
        },
        refresh: () =>
          !isCurrent || projectPath !== currentPath
            ? allComputers.refreshProject(hostId, projectPath)
            : Promise.all([session.refresh(), action === "archive" ? allComputers.refreshProject(hostId, projectPath) : undefined]),
        expectActivity: session.expectActivity,
        notify: showArchiveNotice,
      });
      if (result && typeof result === "object" && result.forkedSessionId && alive.current) {
        onNavigate({ pathname: "/chat", params: { projectPath, hostId, id: String(result.forkedSessionId) } });
      }
    } catch (e) {
      if (step) undoHistory.drop(step);
      if (confirmed) showArchiveNotice(`Could not delete Chat: ${(e as Error).message}`);
      else if (alive.current) setError((e as Error).message);
    } finally {
      for (const key of keys) archiveRequests.delete(key);
      settleDone();
      settleSnoozeMark();
    }
  }
  return { undoStep, act };
}

function projectActions(ctx: NavigationActionsContext, open: ReturnType<typeof openActions>) {
  const { busy, setBusy, setError, session, currentHostId, currentPath, onNavigate, clientOf, alive, builds, addHostId, setPage, setAddHostId } = ctx;
  const { enter } = open;
  async function projectAction(hostId: string, projectPath: string, name: string, action: string) {
    if (action === "new") {
      void enter(hostId, projectPath);
      return;
    }
    const isCurrent = hostId === currentHostId;
    if (isLinkScopeKey(projectPath)) {
      const linkId = projectPath.slice("milagre-link:".length);
      if (action === "copy") await Clipboard.setStringAsync(name);
      if (action === "edit" && isCurrent) onNavigate({ pathname: "/link-projects", params: { linkId } }, true);
      if (action === "delete" && isCurrent) await deleteLink(linkId, projectPath, name);
      return;
    }
    if (action === "copy") {
      await Clipboard.setStringAsync(projectPath);
      return;
    }
    if (action === "design-library") {
      onNavigate({ pathname: "/design-library", params: { hostId, path: projectPath, name } }, true);
      return;
    }
    const client = clientOf(hostId);
    if (action !== "remove" || !client) return;
    const confirmed = await confirm(
      `Remove ${name}?`,
      "It leaves this list on your phone and your computer. Files, Worktrees and saved Chats stay on disk. Add the Project again to bring it back. Running Chats keep running.",
      "Remove",
    );
    if (!confirmed) return;
    setError("");
    try {
      if (isCurrent) {
        const sameNavigation = await session.forgetProject(projectPath);
        if (sameNavigation && projectPath === currentPath) onNavigate("/projects");
      } else await client.call("project:forget", [projectPath]);
      await allComputers.refreshAll();
    } catch (e) {
      const message = (e as Error).message;
      if (alive.current) setError(/not available from mobile/i.test(message) ? "Update Milagre on your computer to remove Projects from your phone." : message);
    }
  }
  async function deleteLink(linkId: string, projectPath: string, name: string) {
    const client = session.client;
    if (!client) return;
    setError("");
    try {
      if (!(await confirmLinkDelete(client.call, linkId, name))) return;
      const { result, sameNavigation } = await session.deleteLink(linkId);
      if (sameNavigation && projectPath === currentPath) onNavigate("/projects");
      const kept = deletedLinkText(name, result.kept);
      if (kept) showArchiveNotice(kept);
      await allComputers.refreshAll();
    } catch (e) {
      if (alive.current) setError(linkDeleteError(e));
    }
  }
  function addProject(projectPath: string) {
    const hostId = addHostId ?? session.client?.url;
    if (busy || !hostId) return;
    setPage(null);
    onNavigate({ pathname: "/chat", params: { projectPath, hostId } });
  }
  function chooseComputer(title: string): Promise<string | null> {
    const reachable = builds.filter((build) => build.reach !== "offline");
    if (reachable.length <= 1) return Promise.resolve(reachable[0]?.hostId ?? currentHostId ?? null);
    return new Promise((resolve) => {
      let done = false;
      const finish = (id: string | null) => {
        if (done) return;
        done = true;
        resolve(id);
      };
      showChoiceSheet({
        title,
        placeholder: "Search computers",
        emptyLabel: "No computers",
        icon: LaptopIcon,
        items: reachable.map((build) => ({
          id: build.hostId,
          title: build.hostName,
          checked: build.hostId === currentHostId,
        })),
        onSelect: finish,
      });
    });
  }
  async function startAddProject() {
    const hostId = await chooseComputer("Add project to");
    if (!hostId || busy) return;
    if (hostId !== currentHostId) {
      const host = allComputers.hostFor(hostId);
      if (!host) return;
      setBusy(true);
      setError("");
      try {
        if (!(await session.connect(host, false)) || !alive.current) return;
      } catch (e) {
        if (alive.current) setError((e as Error).message);
        return;
      } finally {
        if (alive.current) setBusy(false);
      }
    }
    setAddHostId(hostId);
    setPage("add");
  }
  return { projectAction, deleteLink, addProject, chooseComputer, startAddProject };
}

function newChatActions(ctx: NavigationActionsContext, open: ReturnType<typeof openActions>, project: ReturnType<typeof projectActions>) {
  const { busy, setError, currentHostId, currentPath, onNavigate, clientOf, alive, views, rowShow, session } = ctx;
  const { enter } = open;
  const { startAddProject } = project;
  async function startNewChat(prefill?: string) {
    await savedChatDefaults.loadLastProject();
    const target = pickNewChatProject(
      newChatProjects(views),
      savedChatDefaults.readLastProject(),
      currentPath ? { hostId: currentHostId ?? "", projectPath: currentPath } : null,
    );
    if (!target) {
      if (noProjectChoice(views, null, currentHostId)) void startWithoutProject();
      else setError("Add a project from your computer to start a Chat.");
      return;
    }
    void enter(target.hostId, target.path, undefined, undefined, prefill);
  }
  async function startWithoutProject() {
    await savedChatDefaults.loadLastComputer();
    const choice = noProjectChoice(views, savedChatDefaults.readLastComputer(), currentHostId);
    const copy = choice?.copies.find((item) => item.hostId === choice.computerId);
    const client = copy && !copy.offline ? clientOf(copy.hostId) : null;
    if (busy) return;
    if (!copy || !client) {
      setError("Connect to your computer to start a Chat.");
      return;
    }
    setError("");
    try {
      const path = await chatsHomePath(client, copy.hostId, copy.home);
      if (alive.current) await enter(copy.hostId, path);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    }
  }
  function menuChoice(id: string) {
    if (id === "add") void startAddProject();
    else if (id === "link") onNavigate("/link-projects", true);
  }
  function filterChoice(id: string) {
    const field = ROW_FIELDS.find((item) => id === `field:${item.id}`);
    if (field) saveChatRowShow({ ...rowShow, [field.id]: !rowShow[field.id] });
    else if (id === "choose-projects") onNavigate("/choose-projects", "sheet");
    else if (id === "add-computer") onNavigate("/add-computer", true);
    else if (id.startsWith("computer:")) {
      const host = session.hosts.find((item) => item.id === id.slice("computer:".length));
      if (host)
        void savedHosts
          .setHidden(host.id, !host.hidden)
          .then(() => session.loadHosts())
          .catch((failure: Error) => setError(failure.message));
    }
  }
  return { startNewChat, startWithoutProject, menuChoice, filterChoice };
}

export function useNavigationActions(ctx: NavigationActionsContext) {
  const opening = openActions(ctx);
  const project = projectActions(ctx, opening);
  const current = { ...opening, ...chatActions(ctx, linkActions(ctx, opening)), ...project, ...newChatActions(ctx, opening, project) };
  const { onNavigate, setChatsFolded, setDoneOpen, setSnoozedOpen, setSubchatOpen, load, registerHeader, reorderProjects } = ctx;
  const { enter, act, projectAction, startNewChat, startWithoutProject } = current;
  const latestActions = useRef<RowActions | null>(null);
  useLayoutEffect(() => {
    latestActions.current = {
      enter,
      act,
      projectAction,
      startNewChat,
      startWithoutProject,
      openSetting: (page, find) =>
        onNavigate(find ? { pathname: `/${page}`, params: { find, findAt: String(Date.now()) } } : (`/${page}` as Href), page === "routines" ? true : "sheet"),
      foldChats: () => setChatsFolded((folded) => !folded),
      foldDone: () => setDoneOpen((open) => !open),
      foldSnoozed: () => setSnoozedOpen((open) => !open),
      foldSubchats: (key) =>
        setSubchatOpen((open) => {
          const next = new Set(open);
          if (!next.delete(key)) next.add(key);
          return next;
        }),
      load,
      registerHeader,
      reorderProjects,
    };
  });
  const actions = useMemo<RowActions>(
    () => ({
      enter: (...args) => latestActions.current!.enter(...args),
      act: (...args) => latestActions.current!.act(...args),
      projectAction: (...args) => latestActions.current!.projectAction(...args),
      startNewChat: (...args) => latestActions.current!.startNewChat(...args),
      startWithoutProject: () => latestActions.current!.startWithoutProject(),
      openSetting: (...args) => latestActions.current!.openSetting(...args),
      foldChats: () => latestActions.current!.foldChats(),
      foldDone: () => latestActions.current!.foldDone(),
      foldSnoozed: () => latestActions.current!.foldSnoozed(),
      foldSubchats: (key) => latestActions.current!.foldSubchats(key),
      load: (...args) => latestActions.current!.load(...args),
      registerHeader: (...args) => latestActions.current!.registerHeader(...args),
      reorderProjects: (...args) => latestActions.current!.reorderProjects(...args),
    }),
    [],
  );
  return { ...current, actions };
}
