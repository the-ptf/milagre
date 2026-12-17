import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import {
  ORCHESTRATOR_DEFAULTS,
  isMemoryImporting,
  normalizeOrchestratorMemory,
  type OrchestratorMemoryNote,
  type OrchestratorSettings,
  type OrchestratorSnapshot,
  type BoardColumn,
  type OrchestratorChecksChange,
  type OrchestratorTask,
  type OrchestratorVideo,
} from "@milagre/shared/orchestrator";
import { chatKey } from "@milagre/shared/agent-runs";
import type { IdeaAction } from "@milagre/shared/orchestrator-ideas";
import { sentPrompts, warmWhileTyping } from "@milagre/shared/orchestrator-thread";
import { DELETE_UNDO_MS, deleteUndoWindow, undoDelete } from "@milagre/shared/archive";
import { taskForChat } from "./orchestrator-board";
import { getSettings } from "./settings";
import { undoHistory } from "./undo-history";

const EMPTY: OrchestratorSnapshot = {
  settings: { ...ORCHESTRATOR_DEFAULTS },
  tasks: [],
  memory: normalizeOrchestratorMemory(null),
  messages: [],
  assistant: null,
};

let snapshot = EMPTY;
let received = EMPTY;
let loaded = false;
let started = false;
const listeners = new Set<() => void>();
const sentHere = new Set<string>();
const deleting = new Set<string>();

function apply(raw: OrchestratorSnapshot | null | undefined) {
  if (!raw?.settings) return;
  const next = raw.messages ? raw : { ...raw, messages: [] };
  received = next;
  snapshot = deleting.size ? { ...next, tasks: next.tasks.filter((task) => !deleting.has(task.id)) } : next;
  if (page.view === "board" && (next.settings.boardHidden || !next.settings.enabled)) selectAngeloView("chat");
  loaded = true;
  listeners.forEach((notify) => notify());
}

function start() {
  if (started) return;
  started = true;
  window.milagre.onOrchestrator?.(apply);
  void window.milagre
    .readOrchestrator?.()
    .then(apply)
    .catch(() => {});
}

function subscribe(notify: () => void) {
  start();
  listeners.add(notify);
  return () => listeners.delete(notify);
}

export function useOrchestrator(): OrchestratorSnapshot & { loaded: boolean } {
  const current = useSyncExternalStore(subscribe, () => snapshot);
  return { ...current, loaded };
}

/** What you typed to Angelo, for ↑ in its composer. */
export function useSentPrompts(): string[] {
  const messages = useSyncExternalStore(subscribe, () => snapshot.messages);
  return useMemo(() => sentPrompts(messages), [messages]);
}

/** The mascot's shape, an id from MASCOT_AVATARS, without re-rendering on every other change to the Orchestrator. */
export function useMascotAvatar(): string {
  return useSyncExternalStore(subscribe, () => snapshot.settings.mascotAvatar);
}

/** How an `@Angelo` tag draws Angelo: its name, mascot shape and colour, re-rendering only when one of them changes. */
export function useMascotLook(): { name: string; avatar: string; color: string } {
  const name = useSyncExternalStore(subscribe, () => snapshot.settings.name);
  const avatar = useSyncExternalStore(subscribe, () => snapshot.settings.mascotAvatar);
  const color = useSyncExternalStore(subscribe, () => snapshot.settings.mascotColor);
  return useMemo(() => ({ name, avatar, color }), [name, avatar, color]);
}

/** The model and effort the Orchestrator started this Chat with, so its composer shows them until someone picks another. */
export function useTaskTurn(key: string | null): { model: string | null; effort: string | null } {
  const model = useSyncExternalStore(subscribe, () => taskForChat(snapshot.tasks, key)?.model ?? null);
  const effort = useSyncExternalStore(subscribe, () => taskForChat(snapshot.tasks, key)?.effort ?? null);
  return { model, effort };
}

function withTask(task: OrchestratorTask | null) {
  if (!task) return;
  const tasks = snapshot.tasks.some((entry) => entry.id === task.id)
    ? snapshot.tasks.map((entry) => (entry.id === task.id ? task : entry))
    : [...snapshot.tasks, task];
  apply({ ...snapshot, tasks });
}

export async function saveOrchestratorSettings(patch: Partial<OrchestratorSettings>) {
  apply({ ...snapshot, settings: { ...snapshot.settings, ...patch } });
  const settings = await window.milagre.saveOrchestratorSettings(patch);
  apply({ ...snapshot, settings });
  if (patch.todayOpenOnGithub !== undefined && settings?.todayOpenOnGithub !== patch.todayOpenOnGithub) {
    throw new Error("Update Milagre on Angelo’s computer to change how Today opens GitHub links.");
  }
  return settings;
}

/** Hears Angelo's composer: typing warms the router so the message routes without its start-up. */
export const typingToOrchestrator = warmWhileTyping(() => void window.milagre.warmOrchestratorCall({ routerOnly: true }).catch(() => {}));

export async function sendOrchestratorTask(
  prompt: string,
  images: { id: string; name: string; dataUrl: string }[] = [],
  replyTo?: string,
  call?: string,
  videos: OrchestratorVideo[] = [],
  turn: { holdMs?: number; idea?: string } = {},
) {
  const task = await window.milagre.sendToOrchestrator(prompt, {
    permissionMode: getSettings().defaultPermissionMode,
    ...(images.length ? { images } : {}),
    ...(videos.length ? { videos: videos.map(({ name, path }) => ({ name, path })) } : {}),
    ...(replyTo ? { replyTo } : {}),
    ...(call ? { call } : {}),
    ...(turn.holdMs ? { holdMs: turn.holdMs } : {}),
    ...(turn.idea ? { idea: turn.idea } : {}),
  });
  if (!task) return task;
  if (!("id" in task)) {
    requestTaskOpen(chatKey(task.projectPath, task.sessionId));
    return task;
  }
  sentHere.add(task.id);
  withTask(task);
  return task;
}

/** Sends what the caller said on a call. */
export const sendCallTurn = (text: string, call: string, turn: { holdMs?: number; idea?: string }) => sendOrchestratorTask(text, [], undefined, call, [], turn);

/** Stops what Angelo is doing for a message of the owner's: no late reply to it lands. */
export const stopOrchestratorMessage = (messageId: string) => window.milagre.stopOrchestratorMessage(messageId);

/** Puts the owner's emoji on a message in Angelo's conversation, replacing theirs; null takes it off. */
export async function reactToMessage(messageId: string, emoji: string | null) {
  const message = await window.milagre.reactToOrchestratorMessage(messageId, emoji);
  snapshot = { ...snapshot, messages: snapshot.messages.map((entry) => (entry.id === message.id ? message : entry)) };
  listeners.forEach((notify) => notify());
}

export const wasSentHere = (taskId: string) => sentHere.has(taskId);

export async function pickTaskProject(taskId: string, projectPath: string) {
  withTask(await window.milagre.pickOrchestratorProject(taskId, projectPath));
}

export async function rerouteTask(taskId: string, change: { projectPath?: string; role?: string }) {
  sentHere.add(taskId);
  const current = snapshot.tasks.find((task) => task.id === taskId);
  if (current) withTask({ ...current, state: "routing", sessionId: null, error: null });
  withTask(await window.milagre.rerouteOrchestratorTask(taskId, change));
}

const messageImages = new Map<string, Promise<{ id: string; name: string; dataUrl: string }[]>>();

/** The photos sent with one message, read once: a message's photos never change. */
export function readMessageImages(messageId: string) {
  let images = messageImages.get(messageId);
  if (!images) {
    images = window.milagre.readOrchestratorMessageImages(messageId).catch(() => {
      messageImages.delete(messageId);
      return [];
    });
    messageImages.set(messageId, images);
  }
  return images;
}

export async function answerTask(taskId: string, answer: string) {
  withTask(await window.milagre.answerOrchestratorTask(taskId, answer));
}

export function resolveIdea(messageId: string, action: IdeaAction) {
  return window.milagre.resolveIdea(messageId, action);
}

export async function startTaskNow(taskId: string) {
  withTask(await window.milagre.startOrchestratorTask(taskId));
}

export async function changeTaskChecks(taskId: string, change: OrchestratorChecksChange) {
  withTask(await window.milagre.changeOrchestratorTaskChecks(taskId, change));
}

export async function cancelTask(taskId: string) {
  apply({ ...snapshot, tasks: snapshot.tasks.filter((task) => task.id !== taskId) });
  await window.milagre.cancelOrchestratorTask(taskId);
}

export async function undoTask(taskId: string) {
  apply({ ...snapshot, tasks: snapshot.tasks.filter((task) => task.id !== taskId) });
  await window.milagre.undoOrchestratorTask(taskId);
}

export async function dismissTask(taskId: string) {
  apply({ ...snapshot, tasks: snapshot.tasks.filter((task) => task.id !== taskId) });
  await window.milagre.dismissOrchestratorTask(taskId);
}

export async function moveTask(taskId: string, column: BoardColumn) {
  await window.milagre.moveOrchestratorTask(taskId, column);
}

const deleteKey = (taskId: string) => `orchestrator-task:${taskId}`;

/** Takes the task off the board at once and deletes it with its Chat once the Undo toast's time is up. */
export async function deleteTask(taskId: string) {
  deleting.add(taskId);
  apply(received);
  undoHistory.record({
    text: "Task deleted",
    kind: "deleted",
    undoneText: "Task restored",
    undo: () => undoDelete(deleteKey(taskId)),
    undoWindowMs: DELETE_UNDO_MS,
  });
  const undone = await deleteUndoWindow(deleteKey(taskId));
  if (!undone) await window.milagre.deleteOrchestratorTask(taskId).catch((error: Error) => undoHistory.notify(`Couldn't delete the task: ${error.message}`));
  deleting.delete(taskId);
  apply(received);
}

/** The Orchestrator's own Chat, made on first use, as a Chat key to open. */
export async function assistantChatKey() {
  const chat = await window.milagre.openOrchestratorAssistant();
  return chatKey(chat.projectPath, chat.sessionId);
}

export async function showTaskInSidebar(taskId: string, shown: boolean) {
  await window.milagre.showOrchestratorTaskInSidebar(taskId, shown);
}

export async function importMemory() {
  const memory = await window.milagre.importOrchestratorMemory();
  apply({ ...snapshot, memory });
  await new Promise<void>((resolve) => {
    const check = () => {
      if (isMemoryImporting(snapshot.memory)) return;
      listeners.delete(check);
      resolve();
    };
    listeners.add(check);
    check();
  });
  return snapshot.memory;
}

export async function saveMemoryNotes(notes: OrchestratorMemoryNote[]) {
  apply({ ...snapshot, memory: { ...snapshot.memory, notes } });
  const memory = await window.milagre.saveOrchestratorMemory(notes);
  apply({ ...snapshot, memory });
}

export async function forgetMemory() {
  const memory = await window.milagre.forgetOrchestratorMemory();
  apply({ ...snapshot, memory });
}

export type AngeloView = "chat" | "today" | "board" | "routines";
let page: { view: AngeloView; boardProject: string | null; todayProject: string | null } = { view: "chat", boardProject: null, todayProject: null };
let pendingOpen: string | null = null;
let boxFocus = 0;
const navListeners = new Set<() => void>();
const navChanged = () => navListeners.forEach((notify) => notify());
const subscribeNav = (notify: () => void) => {
  navListeners.add(notify);
  return () => navListeners.delete(notify);
};

let followed: { taskId: string; leaving: string | null } | null = null;

/** Opens the task's Chat once it has a new one, as after Re-route starts it over; `leaving` is the Chat it had. */
export function followTask(taskId: string | null, leaving: string | null = null) {
  followed = taskId ? { taskId, leaving } : null;
}

export const followedTask = () => followed;

export function requestTaskOpen(key: string | null) {
  pendingOpen = key;
  navChanged();
}

export function selectAngeloView(view: AngeloView, boardProject = view === "board" ? page.boardProject : null, todayProject = page.todayProject) {
  page = { view, boardProject, todayProject };
  navChanged();
}

let questionTask: string | null = null;

/** Shows the conversation at the question a task asked before starting, which newer messages may have pushed up. */
export function showTaskQuestion(taskId: string) {
  questionTask = taskId;
  selectAngeloView("chat");
}

export function takeTaskQuestion() {
  const taskId = questionTask;
  questionTask = null;
  return taskId;
}

/** Which of Angelo's views its page shows (conversation, Board or Routines), for notifications. */
export const useAngeloView = () => useSyncExternalStore(subscribeNav, () => page.view);

export function focusOrchestratorBox() {
  boxFocus += 1;
  navChanged();
}

const pageRequests = new Set<() => void>();

/** Opens Angelo's page from anywhere in the window, such as an `@Angelo` tag in a message. */
export function requestOrchestratorPage() {
  pageRequests.forEach((open) => open());
}

/** The window's way to open Angelo's page with `show`, which `requestOrchestratorPage` also calls. */
export function useOrchestratorPageRequests(show: (view: "orchestrator") => void) {
  const open = useCallback(() => show("orchestrator"), [show]);
  useEffect(() => {
    pageRequests.add(open);
    return () => void pageRequests.delete(open);
  }, [open]);
  return open;
}

export function useOrchestratorNav() {
  const current = useSyncExternalStore(subscribeNav, () => page);
  const open = useSyncExternalStore(subscribeNav, () => pendingOpen);
  const focus = useSyncExternalStore(subscribeNav, () => boxFocus);
  return { ...current, pendingOpen: open, boxFocus: focus };
}

export function orchestratorEnabled() {
  start();
  return snapshot.settings.enabled;
}

export type FlightRequest = { id: string; text: string; from: DOMRect };
const flightListeners = new Set<(request: FlightRequest) => void>();

/** Sends the sidebar's mascot to pick up `text` from `from` and carry it to the task, as a send from the quick box does. */
export function flyToOrchestrator(request: FlightRequest) {
  flightListeners.forEach((listener) => listener(request));
}

export function onOrchestratorFlight(listener: (request: FlightRequest) => void) {
  flightListeners.add(listener);
  return () => void flightListeners.delete(listener);
}
