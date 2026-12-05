import { isChatsHomeProject } from "@milagre/shared/chats-home";
import { reconcileState } from "@milagre/shared/reconcile";
import { keepOrder } from "@milagre/shared/stable-order";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import type { AgentRun } from "@milagre/shared/agent-runs";
import { createClient, type ClientHost, type Client, type OpenProject, type RecentProject, type Runs, type Snapshot, type ProjectPreview } from "./client";
import { relayRuntime } from "./relay-native";
import { learnRoutes, lanRoutes } from "./routes-native";
import { syncProject } from "./live";
import { RunsStore } from "./session-runs-store.ts";
import { RunShapeReader, type RunShape } from "./run-shape";
import { visibleRunChats, watchVisibleRunChats } from "./visible-run-chats";
import { refreshLinks } from "./use-links";
import { savedHiddenProjects, savedHosts, savedNavigation, savedProjectOrder } from "./hosts-native";
import type { ChatLocation } from "./navigation-store";
import type { SavedHost } from "./hosts-store";
import type { AgentCliStatus, AgentModels, ModelProvider, NamedLinkDeleted } from "@milagre/shared/model";
import { isLinkScopeKey, scopeKey as keyOfScope } from "@milagre/shared/chat-scopes";
import { isDeletedLinkState, isLinkGone } from "@milagre/shared/worktree-link";
import { pendingChatSessionId, type PendingChat } from "@milagre/shared/chats";
import { READ_RETRY_BUDGET, retryKind, retrySend } from "@milagre/shared/send-retry";
import { noteChatProjectOpening, prefetchChatPage, recallChatPage } from "./chat-pages";
import { compactProject, computerChatDisk, usePhoneChatCache, type UnconfirmedProject } from "./computer-chat-disk";
import { applyHiddenProjects } from "./hidden-projects-store.ts";
import { pullRequestsChanged } from "./pr-status";
import { designLibraryChanged } from "./design-library";
import { ComposerProvider } from "./composer";

export { useComposer, useComposerDrafts } from "./composer";

const hostOf = (url: string) =>
  // oxlint-disable-next-line unicorn/prefer-string-starts-ends-with -- url comes from a pairing payload that is not validated here (see the String(url || '') fallback), so it may be empty or missing
  /^relay:/.test(url)
    ? "Computer"
    : String(url || "")
        .replace(/^https?:\/\//, "")
        .replace(/[:/].*$/, "") || "Computer";
/** A computer to connect to: a saved one, a scanned pairing, or an address and token typed in. */
export type HostLink = ClientHost & { name?: string };

const NO_SUBSCRIBE = () => () => {};
// The snapshots useSession hands out read their runs live; each one's own snapshot, for the store's checks.
const bases = new WeakMap<Snapshot, Snapshot>();
const baseOf = (snapshot: Snapshot) => bases.get(snapshot) ?? snapshot;
// Each component gets its own copy of a session (it tracks whether that component read the runs); the session it copies.
const sessionBases = new WeakMap<Session, Session>();
/** Whether two sessions from useSession / useMainSession are the same one (each component holds its own copy). */
export function sameSession(a: Session, b: Session) {
  return (sessionBases.get(a) ?? a) === (sessionBases.get(b) ?? b);
}
/** The runs that show now for `session`'s Project. */
function runsOf(session: Session): Runs | undefined {
  if (!session.snapshot) return undefined;
  const base = baseOf(session.snapshot);
  if (!session.client || !session.runsStore.owns(base)) return base.runs;
  return session.runsStore.runsFor(`${session.client.url}|${base.project.path}`, base);
}

/**
 * Hands out `session` with a snapshot whose `runs` reads the live ones. A component re-renders for runs only once it
 * has read them: the screens that never look at the turns (most of them) no longer re-render on every runs read.
 */
class LiveRuns {
  private touched = false;
  private last: { session: Session; version: number; value: Session } | null = null;
  private touch = () => {
    this.touched = true;
  };
  version(store: RunsStore) {
    return this.touched ? store.version : 0;
  }
  wrap(session: Session, version: number): Session {
    if (this.last?.session === session && this.last.version === version) return this.last.value;
    const base = session.snapshot;
    const client = session.client;
    let value = session;
    if (base && client && session.runsStore.owns(base)) {
      const key = `${client.url}|${base.project.path}`;
      const store = session.runsStore;
      const touch = this.touch;
      const snapshot = { ...base };
      Object.defineProperty(snapshot, "runs", {
        enumerable: true,
        configurable: true,
        get: () => {
          touch();
          return store.runsFor(key, base);
        },
      });
      bases.set(snapshot, base);
      value = { ...session, snapshot };
      sessionBases.set(value, session);
    }
    this.last = { session, version, value };
    return value;
  }
}
function useLiveRuns(session: Session | null): Session | null {
  const [reader] = useState(() => new LiveRuns());
  const store = session?.runsStore;
  const version = useSyncExternalStore(store?.subscribe ?? NO_SUBSCRIBE, () => (store ? reader.version(store) : 0));
  return session ? reader.wrap(session, version) : null;
}

const projectReads = new WeakMap<Client, Promise<RecentProject[]>>();
function readProjects(client: Client) {
  const pending = projectReads.get(client);
  if (pending) return pending;
  const hidden = savedHiddenProjects.load(client.url);
  const work = Promise.all([client.recentScopes().then((projects) => savedProjectOrder.apply(client.url, projects)), hidden])
    .then(([projects, paths]) => applyHiddenProjects(paths, projects))
    .finally(() => projectReads.delete(client));
  projectReads.set(client, work);
  return work;
}

function missingChat(state: Snapshot, chatId: number) {
  const chat = state.project.state.sessions[chatId];
  return chat && !chat.archived ? "" : "This Chat is no longer available on your computer.";
}

function openForChat(client: Client, path: string, chatId?: number) {
  const opened = client.open(path);
  if (chatId !== undefined) {
    noteChatProjectOpening(client, path, opened);
    prefetchChatPage(client, path, chatId);
  }
  return opened;
}

async function saveComputer(host: HostLink, address: string, name: string) {
  try {
    await savedHosts.save({ name, address, token: host.token.trim(), access: host.access, relay: host.relay });
  } catch {
    throw new Error("Could not save this computer on your device. Try pairing again.");
  }
}

function useSavedHosts() {
  const [hosts, setHosts] = useState<SavedHost[]>([]);
  const [booted, setBooted] = useState(false);
  const [lastLocation, setLastLocation] = useState<ChatLocation | null>(null);
  const loadHosts = useCallback(async () => {
    const list = await savedHosts.list();
    setHosts(list);
    for (const saved of list) lanRoutes.set(saved.id, saved.token, saved.routes?.lan);
    return list;
  }, []);
  // Saved computers are read once at launch; the startup splash waits for them.
  useEffect(() => {
    void Promise.all([
      Promise.resolve()
        .then(loadHosts)
        .catch(() => {}),
      savedNavigation.read().then(setLastLocation),
    ]).finally(() => setBooted(true));
  }, [loadHosts]);
  return { hosts, booted, lastLocation, setLastLocation, loadHosts };
}

function useSessionState() {
  const [client, setClient] = useState<Client | null>(null);
  const [recent, setRecent] = useState<RecentProject[]>([]);
  // The computer whose Projects list `recent` holds, once it has answered: an empty list before that is not "no Projects".
  const listedFor = useRef<string | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [runsStore] = useState(() => new RunsStore());
  // The snapshot last put on screen, which a runs read lands on and the next whole read reconciles with.
  const latest = useRef<Snapshot | null>(null);
  /** Every snapshot goes on screen here, so its runs and the runs read apart stay ordered. */
  const putSnapshot = useCallback(
    (next: Snapshot | null) => {
      latest.current = next;
      if (next) runsStore.confirm(next);
      else runsStore.clear();
      setSnapshot(next);
    },
    [runsStore],
  );
  const [error, setError] = useState("");
  // How many times the connection came back after an error: the Chat on screen reads its pages again on each.
  const [reconnects, setReconnects] = useState(0);
  const lost = useRef(false);
  useEffect(() => {
    if (error) lost.current = true;
  }, [error]);
  const [models, setModels] = useState<AgentModels | null>(null);
  const [cliStatus, setCliStatus] = useState<AgentCliStatus | null>(null);
  const [providerError, setProviderError] = useState("");
  const { hosts, booted, lastLocation, setLastLocation, loadHosts } = useSavedHosts();
  const [hostName, setHostName] = useState("");
  const unconfirmed = useRef<UnconfirmedProject | null>(null);
  const busyUntil = useRef(0);
  const generation = useRef(0);
  // The Links this phone is deleting now (`host|scope`), and the last open Link it left because another device deleted it.
  const deletingLinks = useRef(new Set<string>());
  const [deletedLink, setDeletedLink] = useState<{ hostId: string; path: string; name: string } | null>(null);
  const selection = useRef<{ client: Client; path: string } | null>(null);
  // The last snapshot of each Project this session saw, so reopening one shows its Chats at once while it refreshes.
  const seen = useRef(new Map<string, Snapshot>());
  const listed = useRef(new Map<string, Snapshot | ProjectPreview>());
  const previews = useRef(new Map<Client, Map<string, Promise<Snapshot | ProjectPreview>>>());
  // The Project the live snapshot is for: its cached copy is the live one, which a list read must not replace.
  const liveKey = useRef<string | null>(null);
  // Keep streamed status and local refreshes in the copy a remounted drawer will read.
  useEffect(() => {
    if (client && snapshot) {
      const key = `${client.url}|${snapshot.project.path}`;
      seen.current.set(key, snapshot);
      listed.current.set(key, snapshot);
      liveKey.current = key;
    } else liveKey.current = null;
  }, [client, snapshot]);
  const cachedProject = useCallback(
    (path: string) => (client ? (listed.current.get(`${client.url}|${path}`) ?? seen.current.get(`${client.url}|${path}`)) : undefined),
    [client],
  );
  /** The Project being opened, and whether its last copy is already on screen. */
  const [opening, setOpening] = useState<{ path: string; cached: boolean } | null>(null);
  // Launch may open the only saved computer once; after any connect or a Disconnect it never does again.
  const autoOpen = useRef(true);
  const claimAutoOpen = () => {
    const first = autoOpen.current;
    autoOpen.current = false;
    return first;
  };
  const scopeKey = snapshot?.project.path;
  const providerRequest = useRef(0);
  // Each Project's last model lists and CLI status, per computer, shown at once on a switch while they reload.
  const providerCache = useRef(new Map<string, { models: AgentModels; status: AgentCliStatus }>());
  const providerContext = useRef({ client, scopeKey });
  useEffect(() => {
    providerContext.current = { client, scopeKey };
  }, [client, scopeKey]);
  const [providerRevision, setProviderRevision] = useState(0);
  const refreshProviders = useCallback(async () => {
    if (!client || process.env.EXPO_PUBLIC_DEMO === "1") return;
    const version = ++providerRequest.current;
    const current = () => version === providerRequest.current && providerContext.current.client === client && providerContext.current.scopeKey === scopeKey;
    setProviderRevision((value) => value + 1);
    const key = `${client.url}|${scopeKey ?? ""}`;
    const hit = providerCache.current.get(key);
    setModels(hit?.models ?? null);
    setCliStatus(hit?.status ?? null);
    setProviderError("");
    try {
      const args = scopeKey ? [scopeKey] : [];
      // A busy Mac (429) answers these on a later try; the error shows only once a minute of tries gives up.
      const read = <T,>(command: string) =>
        retrySend(() => client.call<T>(command, args), { retryable: (error) => current() && retryKind(error) !== null, budget: READ_RETRY_BUDGET });
      const [models, status] = await Promise.all([read<AgentModels>("agent:models"), read<AgentCliStatus>("agent:cli-status")]);
      if (!current()) return;
      providerCache.current.set(key, { models, status });
      setModels(models);
      setCliStatus(status);
    } catch {
      if (current()) setProviderError("Could not check the installed agents. Reconnect to check again.");
    }
  }, [client, scopeKey]);
  const invalidateProviders = useCallback(() => {
    providerRequest.current++;
  }, []);
  useEffect(() => {
    // Invalidate previously displayed discovery when the selected Project changes.
    void refreshProviders();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refreshProviders();
    });
    return () => {
      invalidateProviders();
      subscription.remove();
    };
  }, [refreshProviders, invalidateProviders]);
  const rememberChat = useCallback(
    (chatId: number) => {
      if (!client || !snapshot || !Number.isSafeInteger(chatId) || chatId <= 0) return;
      const location = { hostId: client.url, projectPath: snapshot.project.path, chatId };
      setLastLocation(location);
      void savedNavigation.save(location);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, snapshot?.project.path],
  );
  const adopt = (next: Client, name: string, state: Snapshot | null, projects?: RecentProject[]) => {
    setModels(null);
    setCliStatus(null);
    setProviderError("");
    autoOpen.current = false;
    selection.current = state ? { client: next, path: state.project.path } : null;
    setOpening(null);
    setClient(next);
    listedFor.current = projects ? next.url : null;
    setRecent(projects ?? []);
    putSnapshot(state);
    setError("");
    setHostName(name);
  };
  const connect = async (host: HostLink, remember = true, target?: { projectPath: string; chatId?: number; onOpen: (state: Snapshot) => void }) => {
    const next = createClient(host, undefined, undefined, relayRuntime);
    const current = ++generation.current;
    const previous = selection.current;
    try {
      const projectRead = target ? openForChat(next, target.projectPath, target.chatId) : Promise.resolve(null);
      const [projects, state] = await Promise.all([readProjects(next), target?.chatId === undefined ? projectRead : projectRead.catch(() => null)]);
      if (current !== generation.current) return false;
      const saved = hosts.find((entry) => entry.id === next.url);
      const label = host.name || saved?.name || hostOf(next.url);
      if (remember && process.env.EXPO_PUBLIC_DEMO !== "1") {
        await saveComputer(host, next.url, label);
        void loadHosts().catch(() => {});
      }
      if (current !== generation.current) return false;
      if (state && target) {
        target.onOpen(state);
        seen.current.set(`${next.url}|${target.projectPath}`, state).set(`${next.url}|${state.project.path}`, state);
      }
      if (process.env.EXPO_PUBLIC_DEMO !== "1") void learnRoutes(next, { token: host.token.trim(), relay: host.relay }).catch(() => {});
      adopt(next, label, state, projects);
      return true;
    } catch (error) {
      if (current === generation.current) selection.current = previous;
      throw error;
    }
  };
  /** Adopt a previously read Chat before routing, then refresh it from its computer. */
  const openCachedChat = (projectPath: string, sessionId: number, host?: SavedHost, preview?: Snapshot | ProjectPreview): Client | null => {
    const next = host ? createClient(host, undefined, undefined, relayRuntime) : client;
    if (!next) return null;
    const sameProject = next === client && latest.current?.project.path === projectPath;
    const key = `${next.url}|${projectPath}`;
    const copy = preview ?? listed.current.get(key);
    const cached = sameProject ? latest.current : ((preview && !preview.previewOnly ? preview : seen.current.get(key)) ?? (copy ? compactProject(copy) : null));
    const chat = cached?.project.state.sessions[sessionId];
    if (!cached || cached.project.path !== projectPath || !chat || chat.archived) return null;
    if (sameProject && selection.current?.client === next && selection.current.path === projectPath) {
      if (cached.project.state.messagesInChats) prefetchChatPage(next, projectPath, sessionId);
      return next;
    }
    generation.current++;
    if (next !== client) adopt(next, host!.name, cached);
    else {
      selection.current = { client: next, path: cached.project.path };
      setOpening(null);
      putSnapshot(cached);
    }
    const selected = selection.current;
    setError("Reconnecting to your computer…");
    const opened = openForChat(next, projectPath, cached.project.state.messagesInChats ? sessionId : undefined);
    const pending: UnconfirmedProject = { snapshot: cached, opening: opened, chatId: sessionId };
    unconfirmed.current = pending;
    // The route handoff cancels pending navigation; this selection is already committed. Guard background reads by
    // selection instead, and don't replace a newer live snapshot with the answer to this earlier open.
    void opened
      .then((state) => {
        if (selection.current !== selected || latest.current !== cached) return;
        seen.current.set(`${next.url}|${projectPath}`, state).set(`${next.url}|${state.project.path}`, state);
        unconfirmed.current = null;
        putSnapshot(reconcileState(cached, state));
        setError(missingChat(state, sessionId));
        return undefined;
      })
      .catch((cause) => {
        if (selection.current === selected && latest.current === cached) setError(cause instanceof Error ? cause.message : String(cause));
        pending.opening = null;
      });
    if (host) {
      void readProjects(next)
        .then((projects) => {
          if (selection.current !== selected) return;
          listedFor.current = next.url;
          setRecent(projects);
          return undefined;
        })
        .catch(() => {});
    }
    return next;
  };
  const restoreHost = async (host: SavedHost, location: ChatLocation | null, ready: (chat?: ChatLocation) => void) => {
    const current = ++generation.current;
    const target = location?.hostId === host.id ? location : null;
    if (target) void recallChatPage(`${host.id}|${target.projectPath}#${target.chatId}`);
    const [list, diskProject] = await Promise.all([computerChatDisk.readList(host), target && computerChatDisk.readProject(host)]);
    if (current !== generation.current) return;
    if (target) {
      const { projectPath, chatId } = target;
      const copy = diskProject?.project.path === projectPath ? diskProject : list?.copies.find(([path]) => path === projectPath)?.[1];
      const restored = copy && openCachedChat(projectPath, chatId, host, copy);
      if (restored) {
        ready(target);
        return;
      }
    }
    if (list) {
      const next = createClient(host, undefined, undefined, relayRuntime);
      adopt(next, host.name, null);
      ready();
      if (target) void openForChat(next, target.projectPath, target.chatId).catch(() => {});
      return;
    }
    let chat: ChatLocation | undefined;
    const connected = await connect(
      host,
      false,
      target
        ? {
            ...target,
            onOpen(state) {
              const saved = state.project.state.sessions[target.chatId];
              if (saved && !saved.archived) chat = { ...target, projectPath: state.project.path };
            },
          }
        : undefined,
    );
    if (connected) ready(chat);
  };
  const openNotificationTarget = async (host: SavedHost, projectPath: string, sessionId: number) => {
    autoOpen.current = false;
    const current = ++generation.current;
    const next = createClient(host, undefined, undefined, relayRuntime);
    try {
      if (process.env.EXPO_PUBLIC_DEMO !== "1") void learnRoutes(next, { token: host.token, relay: host.relay }).catch(() => {});
      const [projects, state] = await Promise.all([readProjects(next), openForChat(next, projectPath, sessionId)]);
      const project = state.project;
      if (current !== generation.current) return false;
      if (!state.project.state.sessions[sessionId]) throw new Error("This Chat is no longer available on your computer.");
      seen.current.set(`${next.url}|${projectPath}`, state).set(`${next.url}|${project.path}`, state);
      adopt(next, host.name, state, projects);
      return true;
    } catch (error) {
      if (current !== generation.current) return false;
      throw error;
    }
  };
  const navigationVersion = useCallback(() => generation.current, []);
  const cancelNavigation = useCallback(() => {
    generation.current++;
  }, []);
  const open = async (projectPath: string, options: { background?: boolean; chatId?: number; onOpen?: (state: Snapshot) => void } = {}) => {
    if (!client) throw new Error("Connect to your computer first.");
    const current = ++generation.current;
    const previous = selection.current;
    if (!options.background) selection.current = null;
    const cached = seen.current.get(`${client.url}|${projectPath}`);
    if (!options.background) {
      setOpening({ path: projectPath, cached: !!cached });
      if (cached) putSnapshot(cached);
    }
    try {
      const state = await client.open(projectPath);
      const project = state.project;
      if (current === generation.current) {
        if (options.chatId !== undefined && !state.project.state.sessions[options.chatId])
          throw new Error("This Chat is no longer available. Choose another Chat.");
        options.onOpen?.(state);
        selection.current = { client, path: project.path };
        seen.current.set(`${client.url}|${projectPath}`, state).set(`${client.url}|${project.path}`, state);
        putSnapshot(reconcileState(latest.current ?? undefined, state));
        setError("");
        // The Chats home is opened like a Project but never listed as one (the drawer's Chats group holds its Chats).
        setRecent((previous) =>
          previous.some((item) => item.path === project.path) || isChatsHomeProject(project)
            ? previous
            : [
                ...previous,
                {
                  path: project.path,
                  name: project.name,
                  ...(savedHiddenProjects.hidden(client.url).has(project.path) ? { hidden: true } : {}),
                  ...(project.link ? { link: project.link.link, projects: project.link.projects } : {}),
                },
              ],
        );
        return state;
      }
    } catch (error) {
      if (current === generation.current) selection.current = previous;
      throw error;
    } finally {
      if (current === generation.current) setOpening(null);
    }
  };
  // Reading a drawer group does not select it or disturb the Chat behind the drawer.
  const previewProject = useCallback(
    (path: string): Promise<Snapshot | ProjectPreview> => {
      if (!client) return Promise.reject(new Error("Connect to your computer first."));
      let pending = previews.current.get(client);
      if (!pending) {
        pending = new Map();
        previews.current.set(client, pending);
      }
      const existing = pending.get(path);
      if (existing) return existing;
      const key = `${client.url}|${path}`;
      const previous = listed.current.get(key) ?? seen.current.get(key);
      const work = (async () => {
        const linked = path.startsWith("milagre-link:");
        const project = linked ? { path } : await client.call<OpenProject>("project:open", [path]);
        const canonicalKey = `${client.url}|${project.path}`;
        const canonicalPrevious = listed.current.get(canonicalKey) ?? seen.current.get(canonicalKey);
        const copy = linked ? await client.open(path) : await client.preview(project.path);
        // A live update or foreground open that landed meanwhile is newer than this preview.
        const latest = listed.current.get(canonicalKey) ?? seen.current.get(canonicalKey);
        const requested = listed.current.get(key) ?? seen.current.get(key);
        const next = latest && latest !== canonicalPrevious ? latest : requested && requested !== previous ? requested : copy;
        listed.current.set(key, next).set(canonicalKey, next);
        // Only full snapshots can warm navigation. A summary must never erase already-read messages.
        if (!next.previewOnly) seen.current.set(key, next).set(canonicalKey, next);
        return next;
      })().finally(() => {
        pending.delete(path);
        if (!pending.size) previews.current.delete(client);
      });
      pending.set(path, work);
      return work;
    },
    [client],
  );
  // The sidebar's own reads of this computer's Projects warm opening them, as previewProject does, without a second request.
  const seedPreview = useCallback(
    (source: Pick<Client, "url">, path: string, copy: Snapshot | ProjectPreview) => {
      if (!client || source !== client) return;
      const key = `${client.url}|${path}`;
      const canonicalKey = `${client.url}|${copy.project.path}`;
      if (key === liveKey.current || canonicalKey === liveKey.current) return;
      listed.current.set(key, copy).set(canonicalKey, copy);
      if (!copy.previewOnly) seen.current.set(key, copy).set(canonicalKey, copy);
    },
    [client],
  );
  const reloadProjects = useCallback(async () => {
    if (!client) return;
    const current = generation.current;
    const projects = await readProjects(client);
    // Opening a Chat opens its Project, which moves it to the top of the host's recent list; rows keep their place.
    if (current === generation.current) {
      listedFor.current = client.url;
      setRecent((previous) => keepOrder(previous, projects, (item) => item.path));
    }
  }, [client]);
  const forgetProject = async (path: string) => {
    if (!client) throw new Error("Connect to your computer first.");
    const removingGeneration = generation.current;
    await client.call("project:forget", [path]);
    return dropScope(client.url, path, removingGeneration);
  };
  // A deleted Link leaves this phone as a removed Project does. Resolves to what link:delete did, and whether this
  // navigation is still the one the delete started from.
  const deleteLink = async (linkId: string) => {
    if (!client) throw new Error("Connect to your computer first.");
    const removingGeneration = generation.current;
    const path = keyOfScope({ kind: "link", linkId });
    // Its link:state says deleted before link:delete answers: the open Link's refresh leaves it to this.
    deletingLinks.current.add(`${client.url}|${path}`);
    try {
      const result = await client.call<NamedLinkDeleted>("link:delete", [linkId]);
      return { result, sameNavigation: await dropScope(client.url, path, removingGeneration) };
    } finally {
      deletingLinks.current.delete(`${client.url}|${path}`);
    }
  };
  // The Project or Link at `path` is gone from computer `hostId`: its open, saved location and list row go too.
  const dropScope = async (hostId: string, path: string, removingGeneration: number) => {
    const sameNavigation = generation.current === removingGeneration;
    // Invalidate an in-flight open before it can put the removed Project back on screen.
    if (sameNavigation && (selection.current?.path === path || snapshot?.project.path === path || opening?.path === path)) {
      generation.current++;
      selection.current = null;
      setSnapshot(null);
      setOpening(null);
    }
    const completionGeneration = generation.current;
    setLastLocation((current) => (current?.hostId === hostId && current.projectPath === path ? null : current));
    await savedNavigation.forgetProject(hostId, path);
    seen.current.delete(`${hostId}|${path}`);
    listed.current.delete(`${hostId}|${path}`);
    // A removed Project's saved location/cache belongs to its computer; the visible list and navigation belong to
    // the current selection. Neither an RPC nor a keychain write may replace a newer computer or Chat.
    if (!sameNavigation || generation.current !== completionGeneration) return false;
    setRecent((previous) => previous.filter((item) => item.path !== path));
    void reloadProjects().catch(() => {});
    return true;
  };
  const dropScopeRef = useRef(dropScope);
  useEffect(() => {
    dropScopeRef.current = dropScope;
  });
  const setProjectHidden = useCallback(
    async (path: string, hidden: boolean) => {
      setRecent((previous) =>
        previous.map((item) => {
          if (item.path !== path) return item;
          const { hidden: _hidden, ...rest } = item;
          return hidden ? { ...rest, hidden: true } : rest;
        }),
      );
      if (client && process.env.EXPO_PUBLIC_DEMO !== "1") await savedHiddenProjects.setHidden(client.url, path, hidden);
    },
    [client],
  );
  // A Project header dragged in the sidebar: the list takes the new order at once, and the effect below saves it.
  const reorderProjects = useCallback((order: string[]) => {
    // A Project the order doesn't know (added since the drag began) stays on top, as a new one does.
    const rank = (path: string) => order.indexOf(path);
    setRecent((previous) => [...previous].sort((a, b) => rank(a.path) - rank(b.path)));
  }, []);
  // The order shown is this computer's saved order, so the next launch starts from it. An empty list is saved too once
  // the computer has answered, so Projects removed and added back don't return to their old places.
  useEffect(() => {
    if (!client || listedFor.current !== client.url || process.env.EXPO_PUBLIC_DEMO === "1") return;
    void savedProjectOrder.save(
      client.url,
      recent.map((item) => item.path),
    );
  }, [client, recent]);
  const projectPath = snapshot?.project.path;
  const refresh = useCallback(async () => {
    const current = selection.current;
    if (!client || !projectPath || current?.client !== client || current.path !== projectPath) return;
    const linked = isLinkScopeKey(projectPath);
    // The open Link was deleted on another device: it goes as a removed Project does, and the Chat on screen leaves for
    // the Projects list (deletedLink). One this phone is deleting is dropped when link:delete answers.
    const leave = async () => {
      if (deletingLinks.current.has(`${client.url}|${projectPath}`)) return;
      const shown = latest.current?.project.path === projectPath ? latest.current.project : null;
      const name = shown?.link?.link.name || shown?.name;
      if (await dropScopeRef.current(client.url, projectPath, generation.current))
        setDeletedLink({ hostId: client.url, path: projectPath, name: name || "This Link" });
    };
    try {
      const pending = unconfirmed.current;
      const cached = pending?.snapshot === latest.current ? pending : null;
      const state = cached && !cached.opening ? await client.open(projectPath) : await client.snapshot(projectPath);
      if (current === selection.current) {
        if (linked && isDeletedLinkState(state.project.state)) return await leave();
        seen.current.set(`${client.url}|${projectPath}`, state);
        unconfirmed.current = null;
        putSnapshot(reconcileState(latest.current ?? undefined, state));
        setError(cached ? missingChat(state, cached.chatId) : "");
        if (lost.current) {
          lost.current = false;
          setReconnects((count) => count + 1);
        }
      }
    } catch (error) {
      if (current !== selection.current) return;
      if (linked && deletingLinks.current.has(`${client.url}|${projectPath}`)) return;
      if (linked && isLinkGone(error instanceof Error ? error.message : String(error))) return await leave();
      throw error;
    }
  }, [client, projectPath, putSnapshot]);
  /** Fetches only the Project's streaming turns: they go to the runs store, and the snapshot on screen stays as it is. */
  const refreshRuns = useCallback(async () => {
    const current = selection.current;
    if (!client || !projectPath || current?.client !== client || current.path !== projectPath || latest.current === unconfirmed.current?.snapshot) return;
    try {
      const runs = await client.runs(projectPath, visibleRunChats(client, projectPath));
      const shown = latest.current;
      // A snapshot that landed meanwhile may already hold later runs (the store compares their seq).
      if (current === selection.current && shown?.project.path === projectPath) {
        const key = `${client.url}|${projectPath}`;
        if (runsStore.update(key, shown, runs)) {
          // Reopening the Project, or a list's read of it, starts from these runs, as it did when they were in the snapshot.
          const copy = { ...shown, runs: runsStore.runsFor(key, shown) };
          seen.current.set(key, copy);
          if (liveKey.current === key) listed.current.set(key, copy);
        }
        setError("");
      }
    } catch (error) {
      if (current === selection.current) throw error;
    }
  }, [client, projectPath, runsStore]);
  /** Poll quickly for a while after the user acts, so a new turn shows up before its first event arrives. */
  const expectActivity = (): void => void (busyUntil.current = Date.now() + 15000);
  // The bridge's live socket says when to fetch; polling is the fallback while it is down or the bridge predates it.
  useEffect(() => {
    if (!client) return;
    return syncProject({
      // All Chats can open Canvas before a Project is selected; Links still change on that computer.
      connect: (options) => client.live(projectPath ?? "", options),
      snapshot: refresh,
      skipInitialPull: true,
      runs: refreshRuns,
      watchRuns: (listener) => (projectPath ? watchVisibleRunChats(client, projectPath, listener) : () => {}),
      accounts: () => {
        providerCache.current.clear();
        void refreshProviders();
      },
      links: () => void refreshLinks(client),
      pulls: () => pullRequestsChanged(client),
      library: () => designLibraryChanged(client),
      onError: (error) => setError(error.message),
      active: () => AppState.currentState === "active",
      watchActive: (listener) => {
        const subscription = AppState.addEventListener("change", (state) => listener(state === "active"));
        return () => subscription.remove();
      },
      // Live turns refresh every second; an idle Project only needs a slower check for changes made elsewhere.
      pollDelay: () => {
        const shown = latest.current;
        const running = !!shown && Object.keys(runsStore.runsFor(`${client.url}|${shown.project.path}`, shown).runs).length > 0;
        return running || Date.now() < busyUntil.current ? 1000 : 4000;
      },
    });
  }, [client, projectPath, refresh, refreshRuns, refreshProviders, runsStore]);
  usePhoneChatCache(client, hosts, snapshot, unconfirmed);
  const selected = selection.current;
  const isSelected = () => selected !== null && selection.current === selected;
  const disconnect = () => {
    autoOpen.current = false;
    generation.current++;
    selection.current = null;
    setClient(null);
    putSnapshot(null);
    setError("");
  };
  return {
    booted,
    lastLocation,
    rememberChat,
    cachedProject,
    previewProject,
    seedPreview,
    reloadProjects,
    reorderProjects,
    forgetProject,
    deleteLink,
    /** The open Link this phone left because another device deleted it, set each time; the Chat screen leaves it. */
    deletedLink,
    setProjectHidden,
    claimAutoOpen,
    opening,
    hosts,
    loadHosts,
    hostName,
    expectActivity,
    client,
    recent,
    recentLoaded: !!client && listedFor.current === client.url,
    /** The Project state the computer last sent whole; its streaming turns live in `runsStore` (useRun). */
    snapshot,
    runsStore,
    error,
    reconnects,
    setError,
    models,
    cliStatus,
    providerError,
    refreshProviders,
    providerRevision,
    connect,
    restoreHost,
    open,
    openCachedChat,
    openNotificationTarget,
    navigationVersion,
    cancelNavigation,
    refresh,
    isSelected,
    disconnect,
  };
}
export type MobilePendingChat = {
  preview: PendingChat;
  hostId: string;
  projectPath: string;
  originChatId: string;
  /** The New Chat screen's draft id (pending-chats.ts), so the drawer reopens that screen. */
  draft?: string;
  originSessionId: number | null;
  worktreeId: number;
  newWorktree: boolean;
  accepted: boolean;
  promoted?: boolean;
  /** The provider the send went to, which the agent starting is named after. */
  provider?: ModelProvider;
};
type PendingChats = {
  pendingChats: Record<string, MobilePendingChat>;
  setPendingChats: React.Dispatch<React.SetStateAction<Record<string, MobilePendingChat>>>;
};
const PendingChatsContext = createContext<PendingChats | null>(null);
/** The previews of sends the computer took that `snapshot`, of `hostId`, now holds itself: they can go. */
function caughtUp(pendingChats: Record<string, MobilePendingChat>, snapshot: Snapshot | null, hostId?: string) {
  return snapshot
    ? Object.entries(pendingChats)
        .filter(
          ([, pending]) =>
            pending.accepted &&
            pending.promoted &&
            pending.hostId === hostId &&
            pending.projectPath === snapshot.project.path &&
            pendingChatSessionId(snapshot.project.state, pending.preview) !== null,
        )
        .map(([key]) => key)
    : [];
}
const without = (keys: string[]) => (current: Record<string, MobilePendingChat>) =>
  Object.fromEntries(Object.entries(current).filter(([key]) => !keys.includes(key)));
function PendingChatsProvider({ children, snapshot, hostId }: { children: React.ReactNode; snapshot: Snapshot | null; hostId?: string }) {
  const [pendingChats, setPendingChats] = useState<Record<string, MobilePendingChat>>({});
  // Retire acknowledged previews as the live snapshot catches up, before children render the new state.
  const accepted = caughtUp(pendingChats, snapshot, hostId);
  if (accepted.length) setPendingChats(without(accepted));
  const value = useMemo(() => ({ pendingChats, setPendingChats }), [pendingChats]);
  return <PendingChatsContext.Provider value={value}>{children}</PendingChatsContext.Provider>;
}
/** Retires previews as another Project's snapshot catches up, as the provider does for the open one (the Chat beside it). */
export function useRetireCaughtUp(snapshot: Snapshot | null, hostId?: string) {
  const { pendingChats, setPendingChats } = usePendingChats();
  const accepted = caughtUp(pendingChats, snapshot, hostId);
  const key = accepted.join("\n");
  useEffect(() => {
    if (key) setPendingChats(without(key.split("\n")));
  }, [key, setPendingChats]);
}
export function usePendingChats() {
  const pending = useContext(PendingChatsContext);
  if (!pending) throw new Error("SessionProvider is required");
  return pending;
}
export type Session = ReturnType<typeof useSessionState>;
const SessionContext = createContext<Session | null>(null);
/** A Chat of another Project or computer than the open one (the Chat beside it) reads its own Project's session here. */
const ScopedSessionContext = createContext<Session | null>(null);
export function SessionProvider({ children }: { children: React.ReactNode }) {
  const session = useSessionState();
  return (
    <SessionContext.Provider value={session}>
      <PendingChatsProvider snapshot={session.snapshot} hostId={session.client?.url}>
        <ComposerProvider cliStatus={session.cliStatus}>{children}</ComposerProvider>
      </PendingChatsProvider>
    </SessionContext.Provider>
  );
}
/** The connection and Project this screen works with: the open one, or the one a SessionScope above it names. */
export function useSession() {
  const scoped = useContext(ScopedSessionContext);
  const session = useLiveRuns(useContext(SessionContext));
  const own = useLiveRuns(scoped);
  if (!session) throw new Error("SessionProvider is required");
  return own ?? session;
}
/** The open computer and Project, whatever SessionScope is above. */
export function useMainSession() {
  const session = useLiveRuns(useContext(SessionContext));
  if (!session) throw new Error("SessionProvider is required");
  return session;
}
/** The session useSession reads, without subscribing to its runs. */
function useSessionContext() {
  const scoped = useContext(ScopedSessionContext);
  const session = useContext(SessionContext);
  if (!session) throw new Error("SessionProvider is required");
  return scoped ?? session;
}
/** The streaming turn of one Chat ("path#id"), if any; re-renders only as that turn changes. */
export function useRun(chatKey: string | null | undefined): AgentRun | undefined {
  const session = useSessionContext();
  return useSyncExternalStore(session.runsStore.subscribe, () => (chatKey ? runsOf(session)?.runs[chatKey] : undefined));
}
/**
 * The shape of one Chat's streaming turn ("path#id"), if any (run-shape.ts): whether it runs and what it waits on, not
 * its text or steps. It re-renders only as the turn starts, asks, answers or ends, not with each streamed batch.
 */
export function useRunShape(chatKey: string | null | undefined): RunShape | undefined {
  const session = useSessionContext();
  const [reader] = useState(() => new RunShapeReader());
  return useSyncExternalStore(session.runsStore.subscribe, () => reader.pick(chatKey ? runsOf(session)?.runs[chatKey] : undefined));
}
/** What a Chat list reads of a turn: that it runs, and whether it waits on an approval or a question. */
const listShape = (runs: Runs) =>
  Object.entries(runs.runs)
    .map(([key, run]) => `${key}:${run.approvals.length}:${run.questions.length}`)
    .join("\n");
class ListRuns {
  private last: { shape: string; runs: Runs } | null = null;
  pick(runs: Runs | undefined) {
    if (!runs) return undefined;
    const shape = listShape(runs);
    if (this.last?.shape !== shape) this.last = { shape, runs };
    return this.last.runs;
  }
}
/**
 * This screen's Project with its runs as a Chat list reads them: they change as a turn starts, asks or ends, not with
 * every step it streams, so a list re-renders only for what its rows show.
 */
export function useListSnapshot(): Snapshot | null {
  const session = useSessionContext();
  const [reader] = useState(() => new ListRuns());
  const runs = useSyncExternalStore(session.runsStore.subscribe, () => reader.pick(runsOf(session)));
  const base = session.snapshot;
  return useMemo(() => (base && runs && runs !== base.runs ? { ...base, runs } : base), [base, runs]);
}
/** Everything under it reads `session` from useSession instead of the open one; null leaves the open one. */
export function SessionScope({ session, children }: { session: Session | null; children: React.ReactNode }) {
  return <ScopedSessionContext.Provider value={session}>{children}</ScopedSessionContext.Provider>;
}
