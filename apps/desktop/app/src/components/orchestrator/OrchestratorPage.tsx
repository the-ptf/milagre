import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AiChat02Icon, PanelRightCloseIcon, PanelRightOpenIcon } from "@hugeicons/core-free-icons";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import { callTerms } from "@milagre/shared/dictation";
import { cardsIn, type TaskCard } from "../../lib/orchestrator-board";
import { assistantChatKey, followTask, followedTask, requestTaskOpen, sendOrchestratorTask, useOrchestratorNav } from "../../lib/orchestrator-store";
import { preferenceStorage as localStorage } from "../../lib/preference-storage.ts";
import { undoHistory } from "../../lib/undo-history";
import { useDockHeight } from "../../lib/use-dock-height";
import { useOrchestratorBoard } from "../../lib/use-orchestrator-board";
import { useControlsClearance, useWindowChrome } from "../../lib/window-chrome";
import { usePanelWidth } from "../agents/panel-width";
import { CORNER_PITCH } from "../agents/PanelToggles";
import { IconButton } from "../primitives/Button";
import { chipClass } from "../primitives/Chip";
import { EmptyState } from "../primitives/EmptyState";
import { useAnswerQueue } from "./answer-queue";
import { AngeloPill, type AngeloView } from "./AngeloPill";
import { FirstRunTour } from "./FirstRunTour";
import { Mascot } from "./Mascot";
import { OrchestratorBoard } from "./OrchestratorBoard";
import { OrchestratorComposer } from "./OrchestratorComposer";
import { OrchestratorSidePanel } from "./OrchestratorSidePanel";
import { OrchestratorThread } from "./OrchestratorThread";
import { useVoiceCall } from "./useVoiceCall";
import { VoiceCallPill } from "./VoiceCallPill";
import { RoutinesPage } from "../routines/RoutinesPage";
import type { ModelOption } from "@milagre/shared/model";

const SIDE_PANEL_KEY = "milagre.orchestrator.sidePanel";
const PILL_ROOM = 136;
const SUGGESTIONS = ["What's running?", "Review today's PRs", "Pause everything tonight"];

type View = AngeloView;
const NO_MODELS: ModelOption[] = [];
const openable = () => true;

function useOpenRequests(cards: readonly TaskCard[], onOpenTask: (key: string) => void) {
  const { pendingOpen, boxFocus } = useOrchestratorNav();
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
  return boxFocus;
}

export function OrchestratorPage({ pane, corner, onOpen: onOpenTask }: { pane: string | null; corner: number; onOpen: (key: string) => void }) {
  const { orchestrator, cards, env, names } = useOrchestratorBoard();
  const { settings, messages } = orchestrator;
  const boxFocus = useOpenRequests(cards, onOpenTask);
  const queue = useAnswerQueue(cardsIn(cards, "needs"));
  const [view, setView] = useState<View>("chat");
  const [routineId, setRoutineId] = useState<string | null>(null);
  const [side, setSide] = useState(() => localStorage.getItem(SIDE_PANEL_KEY) !== "0");
  const sidePanel = usePanelWidth("orchestratorSide");
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  const [reply, setReply] = useState<OrchestratorMessage | null>(null);
  const [replyFocus, setReplyFocus] = useState(0);
  const [atEnd, setAtEnd] = useState(true);
  const threadPane = useRef<HTMLDivElement>(null);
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
  const call = useVoiceCall(messages, (text, id) => sendOrchestratorTask(text, [], undefined, id), voices, terms);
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
  const toggleSide = () => {
    localStorage.setItem(SIDE_PANEL_KEY, side ? "0" : "1");
    setSide(!side);
  };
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
      onOpen={onOpenTask}
      onTalk={() => void call.start()}
    />
  );
  return (
    <div data-orchestrator-page className="relative flex min-h-0 flex-1 flex-col">
      <OrchestratorHeader
        name={settings.name}
        color={settings.mascotColor}
        projects={names.projects.length}
        needs={cardsIn(cards, "needs").length}
        view={view}
        boardShown={!settings.boardHidden}
        onView={setView}
        side={board || routines || pane ? null : side}
        onSide={toggleSide}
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
      ) : board ? (
        <OrchestratorBoard cards={cards} env={env} hiddenTask={null} onOpen={onOpenTask} />
      ) : (
        <div className="flex min-h-0 flex-1">
          <div ref={threadPane} className="relative flex min-w-0 flex-1 flex-col">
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
          {side && !pane && (
            <OrchestratorSidePanel
              panel={sidePanel}
              cards={cards}
              env={env}
              onOpen={onOpenTask}
              onPick={(card) => {
                queue.focusOn(card.task.id);
                setHiddenFor(null);
              }}
            />
          )}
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

function pillCenter(box: WindowBox, clear: { left: number; right: number | null; corner: number }) {
  const left = box.left + clear.left;
  const right = clear.right === null ? clear.corner : box.viewport - box.right + clear.right;
  const even = Math.max(left, right);
  return box.viewport - 2 * even >= PILL_ROOM ? { left: even, right: even } : { left, right };
}

function OrchestratorHeader({
  name,
  color,
  projects,
  needs,
  view,
  boardShown,
  onView,
  side,
  onSide,
  corner,
  onAssistant,
}: {
  name: string;
  color: string;
  projects: number;
  needs: number;
  view: View;
  boardShown: boolean;
  onView: (view: View) => void;
  side: boolean | null;
  onSide: () => void;
  corner: number | null;
  onAssistant: () => void;
}) {
  const { bar, inset } = useControlsClearance<HTMLDivElement>(true);
  const chrome = useWindowChrome();
  const assistant = <IconButton size={32} label={`Open ${name}'s Chat`} icon={AiChat02Icon} side="bottom" className="no-drag z-[60]" onClick={onAssistant} />;
  const [box, measure] = useWindowBox();
  const controls = (corner === null ? 32 : 0) + (side === null ? 0 : 32) + (corner === null && side !== null ? 8 : 0);
  const centre =
    box &&
    pillCenter(box, {
      left: inset.paddingLeft + 12,
      right: corner === null ? inset.paddingRight + (controls ? controls + 8 : 0) : null,
      corner: 12 + chrome.rightInset + (corner ?? 0) * CORNER_PITCH + 32 + 8,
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
      <div data-orchestrator-header-controls className="relative flex shrink-0 items-center gap-2">
        {corner === null ? (
          assistant
        ) : (
          <div
            data-orchestrator-corner
            className="no-drag fixed top-[var(--window-chrome-top)] z-[60]"
            style={{ right: 12 + chrome.rightInset + corner * CORNER_PITCH }}
          >
            {assistant}
          </div>
        )}
        {side !== null && (
          <IconButton
            size={32}
            label={side ? "Hide the side panel" : "Show the side panel"}
            icon={side ? PanelRightCloseIcon : PanelRightOpenIcon}
            side="bottom"
            aria-pressed={side}
            className="no-drag z-[60]"
            onClick={onSide}
          />
        )}
      </div>
    </div>
  );
}
