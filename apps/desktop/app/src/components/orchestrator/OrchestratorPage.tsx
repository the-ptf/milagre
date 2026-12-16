import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import { callTerms } from "@milagre/shared/dictation";
import { ideaToBringUp } from "@milagre/shared/idea-mentions";
import { cardsIn, type TaskCard } from "../../lib/orchestrator-board";
import {
  assistantChatKey,
  followTask,
  followedTask,
  requestTaskOpen,
  selectAngeloView,
  sendCallTurn,
  sendOrchestratorTask,
  useOrchestratorNav,
  type AngeloView,
} from "../../lib/orchestrator-store";
import { undoHistory } from "../../lib/undo-history";
import { useDockHeight } from "../../lib/use-dock-height";
import { useOrchestratorBoard } from "../../lib/use-orchestrator-board";
import { useControlsClearance, useWindowChrome } from "../../lib/window-chrome";
import { CORNER_PITCH } from "../agents/PanelToggles";
import { chipClass } from "../primitives/Chip";
import { Dialog } from "../primitives/Dialog";
import { EmptyState } from "../primitives/EmptyState";
import { useAnswerQueue } from "./answer-queue";
import { AngeloPill } from "./AngeloPill";
import { FirstRunTour } from "./FirstRunTour";
import { Mascot } from "./Mascot";
import { OrchestratorBoard } from "./OrchestratorBoard";
import { OrchestratorToday } from "./OrchestratorToday";
import { OrchestratorComposer } from "./OrchestratorComposer";
import { OrchestratorThread } from "./OrchestratorThread";
import { useAngeloCall } from "./useAngeloCall";
import { VoiceCallPill } from "./VoiceCallPill";
import { RoutinesPage } from "../routines/RoutinesPage";
import type { ModelOption } from "@milagre/shared/model";

const PILL_ROOM = 136;
const SUGGESTIONS = ["What's running?", "Review today's PRs", "Pause everything tonight"];

const NO_MODELS: ModelOption[] = [];
const openable = () => true;

function useOpenRequests(cards: readonly TaskCard[], onOpenTask: (key: string) => void) {
  const { pendingOpen, ...page } = useOrchestratorNav();
  const following = followedTask();
  const followedKey = cards.find((card) => card.task.id === following?.taskId && card.key && card.key !== following.leaving)?.key ?? null;
  useEffect(() => {
    if (!followedKey) return;
    followTask(null);
    requestTaskOpen(followedKey);
  }, [followedKey]);
  useEffect(() => {
    if (!pendingOpen) return;
    const timer = window.setTimeout(() => {
      requestTaskOpen(null);
      onOpenTask(pendingOpen);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pendingOpen, onOpenTask]);
  return page;
}

export function OrchestratorPage({ pane, corner, onOpen }: { pane: string | null; corner: number; onOpen: (key: string) => void }) {
  const { orchestrator, cards, env, names } = useOrchestratorBoard();
  const { settings, messages } = orchestrator;
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const missing = cards.find((card) => card.key === unavailable && card.offline && !card.session);
  if (unavailable && !missing) setUnavailable(null);
  const onOpenTask = useCallback(
    (key: string) => {
      if (cards.some((card) => card.key === key && card.offline && !card.session)) setUnavailable(key);
      else onOpen(key);
    },
    [cards, onOpen],
  );
  const { boxFocus, view, boardProject, todayProject } = useOpenRequests(cards, onOpenTask);
  const queue = useAnswerQueue(cardsIn(cards, "needs").filter((card) => card.kind !== "answer"));
  const [routineId, setRoutineId] = useState<string | null>(null);
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  const [reply, setReply] = useState<OrchestratorMessage | null>(null);
  const [replyFocus, setReplyFocus] = useState(0);
  const [atEnd, setAtEnd] = useState(true);
  const threadPane = useRef<HTMLDivElement>(null);
  const [dropZone, setDropZone] = useState<HTMLDivElement | null>(null);
  const paneRef = useCallback((node: HTMLDivElement | null) => {
    threadPane.current = node;
    setDropZone(node);
  }, []);
  const dockRef = useDockHeight(threadPane, messages.length > 0);
  const waitingIds = queue.shown.map((card) => card.task.id).join(",");
  const voices = useMemo(
    () => ({ ...settings.callVoices, speed: settings.callSpeed, language: settings.callLanguage }),
    [settings.callVoices, settings.callSpeed, settings.callLanguage],
  );
  const terms = useMemo(
    () => callTerms({ name: settings.name, projects: names.projects.map((project) => project.name), tasks: orchestrator.tasks.map((task) => task.title) }),
    [settings.name, names.projects, orchestrator.tasks],
  );
  const idea = ideaToBringUp(messages, settings, cardsIn(cards, "needs").length);
  const call = useAngeloCall(messages, sendCallTurn, voices, terms, settings.realtimeVoice, idea);
  useEffect(() => {
    if (call.error) undoHistory.notify(call.error.text);
  }, [call.error]);

  if (!settings.enabled)
    return (
      <div className="flex flex-1 items-center justify-center">
        <EmptyState size="page" title="Angelo is off.">
          Turn it on in Settings › Church › Angelo. Your tasks stay where they were.
        </EmptyState>
      </div>
    );
  if (!settings.tourDone) return <FirstRunTour memory={orchestrator.memory} settings={settings} project={names.projects[0]?.name ?? "Your Project"} />;

  const board = !settings.boardHidden && view === "board";
  const routines = view === "routines";
  const composer = (empty: boolean) => (
    <OrchestratorComposer
      name={settings.name}
      color={settings.mascotColor}
      queue={queue}
      env={env}
      size={empty ? "large" : "compact"}
      autoFocus
      focusSignal={boxFocus + replyFocus}
      reply={reply}
      onClearReply={() => setReply(null)}
      hidden={hiddenFor === waitingIds}
      onHide={() => setHiddenFor(waitingIds)}
      onShow={() => setHiddenFor(null)}
      onOpen={onOpenTask}
      onTalk={() => void call.start()}
      dropZone={dropZone}
    />
  );
  return (
    <div data-orchestrator-page className="relative flex min-h-0 flex-1 flex-col">
      {missing && (
        <Dialog
          title={`${missing.offline} isn't connected`}
          description="There’s no saved Chat here. You can read the task while you wait for the computer to reconnect."
          onClose={() => setUnavailable(null)}
        >
          <h3 className="mt-4 text-13 font-semibold">{missing.task.title}</h3>
          <p className="mt-2 text-13 whitespace-pre-wrap break-words select-text">{missing.task.prompt}</p>
        </Dialog>
      )}
      <OrchestratorHeader
        name={settings.name}
        color={settings.mascotColor}
        projects={names.projects.length}
        needs={cardsIn(cards, "needs").length}
        view={view}
        boardShown={!settings.boardHidden}
        onView={selectAngeloView}
        corner={pane ? corner : null}
        onAssistant={() =>
          void assistantChatKey().then(onOpenTask, (error: Error) => undoHistory.notify(`Couldn't open ${settings.name}'s Chat: ${error.message}`))
        }
      />
      {routines ? (
        <div data-orchestrator-routines className="flex min-h-0 flex-1 flex-col">
          <RoutinesPage
            scope="orchestrator"
            models={NO_MODELS}
            routineId={routineId}
            canOpen={openable}
            runChat={pane}
            onOpenRoutine={setRoutineId}
            onOpenChat={onOpenTask}
            onOpenRunChat={onOpenTask}
          />
        </div>
      ) : view === "today" ? (
        <OrchestratorToday
          cards={cards}
          tasks={orchestrator.tasks}
          env={env}
          project={todayProject}
          openOnGithub={settings.todayOpenOnGithub}
          boardShown={!settings.boardHidden}
          onProject={(path) => selectAngeloView("today", null, path)}
          onOpen={onOpenTask}
          onAnswer={(taskId) => {
            queue.show(taskId);
            setHiddenFor(null);
            selectAngeloView("chat");
          }}
        />
      ) : board ? (
        <OrchestratorBoard
          cards={cards}
          env={env}
          project={boardProject}
          onProject={(path) => selectAngeloView("board", path)}
          hiddenTask={null}
          onOpen={onOpenTask}
        />
      ) : (
        <div className="flex min-h-0 flex-1">
          <div ref={paneRef} data-orchestrator-drop-zone className="relative flex min-w-0 flex-1 flex-col">
            <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center">
              <VoiceCallPill call={call} name={settings.name} color={settings.mascotColor} />
            </div>
            {messages.length === 0 ? (
              <EmptyThread color={settings.mascotColor}>{composer(true)}</EmptyThread>
            ) : (
              <>
                <OrchestratorThread
                  messages={messages}
                  activeCall={call.callId}
                  name={settings.name}
                  cards={cards}
                  env={env}
                  color={settings.mascotColor}
                  onOpen={onOpenTask}
                  onReply={(message) => {
                    setReply(message);
                    setReplyFocus((count) => count + 1);
                  }}
                  onAtEndChange={setAtEnd}
                  onChoose={(message, choice) => void sendOrchestratorTask(choice, [], message.id).catch((error: Error) => undoHistory.notify(error.message))}
                />
                <div
                  ref={dockRef}
                  data-composer-dock
                  data-at-end={atEnd || undefined}
                  className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-8 pb-4"
                >
                  <div className="pointer-events-auto mx-auto w-full max-w-[680px]">{composer(false)}</div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function EmptyThread({ color, children }: { color: string; children: ReactNode }) {
  return (
    <div data-orchestrator-empty className="flex flex-1 flex-col items-center justify-center gap-4 px-8 pb-24">
      <Mascot size={72} color={color} followPointer />
      <h2 className="text-22 font-semibold tracking-[-0.02em] text-ink">What should we work on?</h2>
      <div className="w-full max-w-[680px]">{children}</div>
      <div className="flex flex-wrap justify-center gap-1.5">
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            className={chipClass({ variant: "filter" })}
            onClick={() => void sendOrchestratorTask(suggestion).catch((error: Error) => undoHistory.notify(error.message))}
          >
            {suggestion}
          </button>
        ))}
      </div>
    </div>
  );
}

type WindowBox = { top: number; height: number; left: number; right: number; viewport: number };

function useWindowBox() {
  const node = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<WindowBox | null>(null);
  const read = useCallback(() => {
    if (!node.current) return;
    const rect = node.current.getBoundingClientRect();
    const next = { top: rect.top, height: rect.height, left: rect.left, right: rect.right, viewport: window.innerWidth };
    setBox((last) => (last && (Object.keys(next) as (keyof WindowBox)[]).every((key) => last[key] === next[key]) ? last : next));
  }, []);
  useLayoutEffect(read);
  useLayoutEffect(() => {
    if (!node.current) return;
    const observer = new ResizeObserver(read);
    observer.observe(node.current);
    window.addEventListener("resize", read);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", read);
    };
  }, [read]);
  return [box, node] as const;
}

function pillCenter(box: WindowBox, clear: { left: number; right: number }) {
  const left = box.left + clear.left;
  const even = Math.max(left, clear.right);
  return box.viewport - 2 * even >= PILL_ROOM ? { left: even, right: even } : { left, right: clear.right };
}

function OrchestratorHeader({
  name,
  color,
  projects,
  needs,
  view,
  boardShown,
  onView,
  corner,
  onAssistant,
}: {
  name: string;
  color: string;
  projects: number;
  needs: number;
  view: AngeloView;
  boardShown: boolean;
  onView: (view: AngeloView) => void;
  corner: number | null;
  onAssistant: () => void;
}) {
  const { bar, inset } = useControlsClearance<HTMLDivElement>(true);
  const chrome = useWindowChrome();
  const [box, measure] = useWindowBox();
  const centre =
    box &&
    pillCenter(box, {
      left: inset.paddingLeft + 12,
      right: corner === null ? box.viewport - box.right + inset.paddingRight : 12 + chrome.rightInset + corner * CORNER_PITCH,
    });
  return (
    <div
      ref={bar}
      style={{ paddingLeft: inset.paddingLeft + 12, paddingRight: inset.paddingRight }}
      className="relative flex h-[var(--window-chrome-height)] shrink-0 items-center justify-end gap-2"
    >
      <span ref={measure} aria-hidden className="pointer-events-none absolute inset-0" />
      {box && centre && (
        <div
          data-orchestrator-header-center
          className="pointer-events-none fixed inset-x-0 z-[60] grid items-center"
          style={{ top: box.top, height: box.height, gridTemplateColumns: `minmax(${centre.left}px, 1fr) minmax(0, auto) minmax(${centre.right}px, 1fr)` }}
        >
          <div className="pointer-events-auto col-start-2 flex min-w-0">
            <AngeloPill
              name={name}
              color={color}
              projects={projects}
              needs={needs}
              view={!boardShown && view === "board" ? "chat" : view}
              boardShown={boardShown}
              onView={onView}
              onAssistant={onAssistant}
            />
          </div>
        </div>
      )}
    </div>
  );
}
