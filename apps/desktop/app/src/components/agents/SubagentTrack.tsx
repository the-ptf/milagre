import { useCallback, useMemo, useState, type KeyboardEvent } from "react";
import { bridgeForKey } from "../../lib/computer-bridge";
import { ipcErrorMessage } from "@milagre/shared/result";
import { useDisplayNow } from "../../lib/display-clock";
import { StopIcon, AlertCircleIcon, Archive02Icon, ArrowDown01Icon, ArrowLeft01Icon, ArrowRight01Icon, ArrowShrink02Icon } from "@hugeicons/core-free-icons";
import { subagentActivityLabel } from "@milagre/shared/agent-activity";
import { lastSaid, planCounts, subagentOutcome, subagentSteps, toolSummary } from "@milagre/shared/subagent-glance";
import { qaFleetFirst, qaPersona, qaPersonaMood } from "@milagre/shared/qa-personas";
import { subagentTree, type SubagentTreeRow } from "@milagre/shared/subagent-tree";
import { subagentState } from "@milagre/shared/subagent-identity";
import {
  agentByline,
  agentEntries,
  agentRowAction,
  agentsPillFaces,
  agentsPillLabel,
  agentsSpoken,
  agentsSummary,
  subagentKind,
  type AgentKind,
  type AgentsSummary,
} from "@milagre/shared/agents-pill";
import { answerArguments, inlineQuestion, isRecommended, latestReports, SUBCHAT_KINDS, type SubchatState } from "@milagre/shared/subchat-states";
import { AgentFaces, SubagentFace, SubchatFace } from "./SubagentFace";
import { useOpenSubagent } from "./SubagentStepRow";
import { SubagentApprovals } from "./SubagentApprovals";
import { PersonaAvatar } from "./PersonaAvatar";
import type { AgentSession, ChatMessage, LinkedWork, ModelProvider, Subagent } from "../../model";
import { KIND_INK, subchatList } from "../../lib/subchat-track";
import { useRuns } from "../../lib/agent-runs-store";
import { useRoutines } from "../../lib/routines";
import { subagentActive, subagentFinished } from "../../lib/subagents";
import { SpinnerRing } from "../primitives/SpinnerRing";
import { ScrollArea } from "../primitives/ScrollArea";
import Tooltip from "../primitives/Tooltip";
import { Button, IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { SectionLabel } from "../primitives/SectionLabel";
import { EmptyState } from "../primitives/EmptyState";
import { InlineError } from "../primitives/InlineError";
import { PillMorph } from "../motion/PillMorph";
import { AdvisorControls, elapsed, HOVER_ONLY, NativeStop, QaTag, SubagentDetail } from "./SubagentDetail";
import { RowStop, useAgentStops } from "./useAgentStops";
import { AgentStart, AgentStartButton, useAgentStartMode } from "./AgentStart";

const labels: Record<Subagent["status"], string> = {
  initializing: "Starting",
  running: "Running",
  waiting: "Waiting",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Stopped",
  unknown: "Status unavailable",
};

const LEAD_INK: Partial<Record<AgentKind, string>> = { "needs-you": "text-orange-ink", failed: "text-red-ink" };

function SummaryText({ summary }: { summary: AgentsSummary }) {
  return (
    <span className="tabular-nums">
      {summary.parts.flatMap((part, index) => {
        const text = (
          <span key={part.kind} className={LEAD_INK[part.kind]}>
            {part.text}
          </span>
        );
        return index ? [" · ", text] : [text];
      })}
    </span>
  );
}

function SubagentRow({ agent, provider }: { agent: Subagent; provider: ModelProvider }) {
  const running = subagentActive(agent);
  const counts = planCounts(agent.tasks);
  const said = agent.progress?.said ?? lastSaid(subagentSteps(agent.transcript));
  const needs = subagentState(agent) === "needs";
  const line = needs
    ? "Waiting for your approval"
    : running
      ? (said ?? subagentActivityLabel(agent))
      : (subagentOutcome(agent.transcript) ?? said ?? subagentActivityLabel(agent));
  const meta = [counts ? `${counts.done} of ${counts.total}` : agent.progress?.steps ? `Step ${agent.progress.steps}` : "", toolSummary(agent.progress?.tools)]
    .filter(Boolean)
    .join(" · ");
  const persona = qaPersona(agent);
  return (
    <span className="flex min-w-0 flex-1 items-start gap-3">
      {persona ? (
        <PersonaAvatar persona={persona} size={28} mood={qaPersonaMood(agent)} />
      ) : (
        <span className="mt-0.5 flex">
          <SubagentFace agent={agent} provider={provider} />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span data-subagent-title className={`min-w-0 truncate ${persona ? "font-semibold" : "flex-1 font-medium"} ${running ? "text-ink" : "text-ink-2"}`}>
            {persona?.name ?? agent.title}
          </span>
          {persona && (
            <>
              <QaTag persona={persona} />
              <span className="flex-1" />
              {running ? <SpinnerRing size={12} /> : agent.status === "failed" && <Icon icon={AlertCircleIcon} size={12} className="text-red" />}
            </>
          )}
        </span>
        {!persona && (
          <span data-subagent-byline className="truncate text-12 text-ink-3">
            {agentByline({ type: "subagent", key: agent.id, kind: subagentKind(agent), agent }, provider)}
          </span>
        )}
        {line && (
          <span className={`line-clamp-2 break-words ${needs ? "text-orange-ink" : running ? "text-ink-2" : "text-ink-3"}`} title={line}>
            {line}
          </span>
        )}
        {meta && <span className="truncate text-11 text-ink-3">{meta}</span>}
      </span>
    </span>
  );
}

const INDENT = 20;
const ICON_CENTER_X = 16;
const ICON_CENTER_Y = 18;
const guideX = (level: number) => ICON_CENTER_X + level * INDENT;

function BranchLines({ row }: { row: SubagentTreeRow }) {
  const line = "pointer-events-none absolute w-px bg-line-strong";
  return (
    <>
      {row.rails
        .flatMap((on, level) => (on ? [guideX(level)] : []))
        .map((left) => (
          <span key={left} aria-hidden className={`${line} top-0 -bottom-0.5`} style={{ left }} />
        ))}
      {row.depth > 0 && (
        <>
          <span
            aria-hidden
            className={`${line} top-0 ${row.last ? "" : "-bottom-0.5"}`}
            style={{ left: guideX(row.depth - 1), ...(row.last ? { height: ICON_CENTER_Y + 1 } : {}) }}
          />
          <span aria-hidden className="pointer-events-none absolute h-px w-2 bg-line-strong" style={{ left: guideX(row.depth - 1), top: ICON_CENTER_Y }} />
        </>
      )}
      {row.children > 0 && !row.folded && <span aria-hidden className={`${line} -bottom-0.5`} style={{ left: guideX(row.depth), top: ICON_CENTER_Y + 12 }} />}
    </>
  );
}

function BranchToggle({ row, onToggle }: { row: SubagentTreeRow; onToggle: (id: string) => void }) {
  const count = `${row.children} ${row.children === 1 ? "subagent" : "subagents"}`;
  return (
    <Tooltip label={`${row.folded ? "Show" : "Hide"} the ${count} it started`}>
      <button
        type="button"
        data-subagent-branch
        aria-expanded={!row.folded}
        aria-label={`${row.folded ? "Show" : "Hide"} the ${count} ${row.agent.title} started`}
        onClick={() => onToggle(row.agent.id)}
        className="relative flex h-5 items-center gap-1 rounded-chip bg-hover px-1.5 text-11 font-medium text-ink-2 tabular-nums transition-colors duration-fast before:absolute before:inset-x-0 before:-inset-y-0.5 hover:bg-hover-2 hover:text-ink"
      >
        {row.folded && row.hidden === "running" && <SpinnerRing size={12} />}
        {row.folded && row.hidden === "failed" && <Icon icon={AlertCircleIcon} size={12} className="text-red" />}
        {row.children}
        <Icon icon={row.folded ? ArrowRight01Icon : ArrowDown01Icon} size={12} className="text-ink-3" />
      </button>
    </Tooltip>
  );
}

const GONE = "This is no longer waiting on you. Open the Subchat to see where it is.";

function SubchatBody({ state, chat }: { state: SubchatState; chat?: AgentSession }) {
  const needs = state.kind === "needs-you";
  const live = needs || state.kind === "working" || state.kind === "holding";
  return (
    <span className="flex min-w-0 flex-1 items-start gap-3">
      <span className="mt-0.5 flex">
        <SubchatFace kind={state.kind} provider={chat?.provider} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span data-subchat-title className={`min-w-0 truncate font-medium ${live ? "text-ink" : "text-ink-2"}`}>
          {state.title}
        </span>
        <span data-subchat-byline className="truncate text-12 text-ink-3">
          {agentByline({ type: "subchat", key: state.key, kind: state.kind, subchat: state }, undefined, chat)}
        </span>
        {state.detail && (
          <span
            className={`line-clamp-2 break-words ${needs ? "text-orange-ink" : state.kind === "failed" ? "text-red-ink" : live ? "text-ink-2" : "text-ink-3"}`}
          >
            {state.via ? `In ${state.via} · ${state.detail}` : state.detail}
          </span>
        )}
      </span>
    </span>
  );
}

/** A Subchat that waits on the user, at the top of the open pill, answered there: Allow or Deny, or one of a single question's options. */
function SubchatAskRow({
  state,
  chat,
  onOpen,
  stop,
}: {
  state: SubchatState;
  chat?: AgentSession;
  onOpen: () => void;
  stop?: { busy: boolean; run: () => void };
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = state.request;
  const inline = inlineQuestion(request);
  const send = async (call: () => Promise<boolean>) => {
    setBusy(true);
    setError("");
    try {
      if (!(await call())) setError(GONE);
    } catch (failure) {
      setError(ipcErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  };
  const bridge = bridgeForKey(state.key);
  return (
    <li data-subchat-ask={state.key} className="group flex flex-col gap-2 rounded-card bg-orange-tint p-2">
      <span className="flex items-start gap-1">
        <button type="button" data-subagent-open onClick={onOpen} title={`Open ${state.title}`} className="flex min-w-0 flex-1 text-left text-13">
          <SubchatBody state={state} chat={chat} />
        </button>
        {stop && <RowStop title={state.title} disabled={stop.busy} onStop={stop.run} />}
      </span>
      {request && (
        <span className="flex flex-wrap gap-1.5 pl-10">
          {request.kind === "approval" ? (
            <>
              <Button size={24} disabled={busy} onClick={() => void send(() => bridge.respondToPermission(state.key, request.request.requestId, "allow"))}>
                Allow
              </Button>
              <Button
                size={24}
                variant="secondary"
                disabled={busy}
                onClick={() => void send(() => bridge.respondToPermission(state.key, request.request.requestId, "deny"))}
              >
                Deny
              </Button>
            </>
          ) : (
            <>
              {inline?.options.map((label) => (
                <Button
                  key={label}
                  size={24}
                  variant={isRecommended(label) ? "primary" : "secondary"}
                  disabled={busy}
                  onClick={() => {
                    const answer = answerArguments(state.key, request, inline.question, label);
                    void send(() => bridge.answerQuestion(answer.chatId, answer.requestId, answer.answers, answer.summary));
                  }}
                >
                  {label}
                </Button>
              ))}
              <Button size={24} variant="secondary" onClick={onOpen}>
                Reply…
              </Button>
            </>
          )}
        </span>
      )}
      {error && <InlineError className="pl-10">{error}</InlineError>}
    </li>
  );
}

function SubchatRow({
  state,
  chat,
  onOpen,
  stop,
}: {
  state: SubchatState;
  chat?: AgentSession;
  onOpen: () => void;
  stop?: { busy: boolean; run: () => void };
}) {
  return (
    <li
      data-subchat-row={state.kind}
      className="group relative flex items-start gap-1 rounded-control px-1 transition-colors duration-fast hover:bg-hover focus-within:bg-hover"
    >
      <button
        type="button"
        data-subagent-open
        onClick={onOpen}
        title={`${state.title} (${state.label})`}
        className="flex min-w-0 flex-1 py-2 pl-1 text-left text-13"
      >
        <SubchatBody state={state} chat={chat} />
      </button>
      <span className="flex shrink-0 items-center gap-1.5 pt-1.5 pr-1 text-11 tabular-nums">
        {stop && <RowStop title={state.title} disabled={stop.busy} onStop={stop.run} />}
        <span className={KIND_INK[state.kind]}>{state.label}</span>
        {state.elapsed && <span className="text-ink-3">{state.elapsed}</span>}
      </span>
    </li>
  );
}

function TrackFooter({
  archived,
  archivedCount,
  onArchived,
  onArchiveFinished,
  live,
  stopping,
  onStopAll,
}: {
  archived: boolean;
  archivedCount: number;
  onArchived: (archived: boolean) => void;
  onArchiveFinished?: () => void;
  live: number;
  stopping: boolean;
  onStopAll: () => void;
}) {
  return (
    <footer className="mt-1 flex shrink-0 items-center gap-1 border-t border-line pt-1">
      {archived ? (
        <Button variant="quiet" size={24} data-subagent-archived-toggle onClick={() => onArchived(false)}>
          <Icon icon={ArrowLeft01Icon} size={12} />
          Back to agents
        </Button>
      ) : (
        <>
          <Button variant="quiet" size={24} data-subagent-archive-finished disabled={!onArchiveFinished} onClick={onArchiveFinished}>
            <Icon icon={Archive02Icon} size={12} />
            Archive finished
          </Button>
          {archivedCount > 0 && (
            <Button variant="quiet" size={24} data-subagent-archived-toggle onClick={() => onArchived(true)}>
              Archived ({archivedCount})
            </Button>
          )}
          {live > 0 && (
            <Button variant="quiet" size={24} data-agents-stop-all disabled={stopping} onClick={onStopAll} className="ml-auto text-red-ink">
              <Icon icon={StopIcon} size={12} />
              Stop all {live}
            </Button>
          )}
        </>
      )}
    </footer>
  );
}

export interface AgentsFamily {
  sessions: Record<string, AgentSession> | undefined;
  work: Pick<LinkedWork, "delegations">;
  onOpenChat: (key: string) => void;
}

const NO_SUBCHATS: SubchatState[] = [];

function useSubchats(chatKey: string | null | undefined, family: AgentsFamily | undefined, messages: readonly ChatMessage[] | undefined, live: boolean) {
  const runs = useRuns();
  const { routines } = useRoutines();
  const now = useDisplayNow(1000, live);
  const reports = useMemo(() => latestReports(messages ?? []), [messages]);
  const sessions = family?.sessions;
  const work = family?.work;
  return useMemo(
    () => (chatKey && sessions && work ? subchatList(chatKey, { sessions, runs, work, routines, reports, now }) : NO_SUBCHATS),
    [chatKey, sessions, runs, work, routines, reports, now],
  );
}

const rank = (kind: AgentKind) => SUBCHAT_KINDS.indexOf(kind);

type TreeRows = { agent: Subagent; tree?: SubagentTreeRow }[];

/** The open list below Needs you: Subchats and subagent trees in one order, loudest state first, each tree kept whole under its top row. */
function rankedRows(subchats: readonly SubchatState[], others: Subagent[], tree: ReturnType<typeof subagentTree>) {
  const groups = tree.nested
    ? tree.rows.reduce<TreeRows[]>((all, item) => {
        if (item.depth === 0 || !all.length) all.push([]);
        all.at(-1)!.push({ agent: item.agent, tree: item });
        return all;
      }, [])
    : others.map((agent): TreeRows => [{ agent }]);
  return [
    ...subchats.filter((state) => state.kind !== "needs-you").map((state) => ({ type: "subchat" as const, state, kind: state.kind })),
    ...groups.map((rows) => ({ type: "subagents" as const, rows, kind: subagentKind(rows[0]!.agent) })),
  ]
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank(a.item.kind) - rank(b.item.kind) || a.index - b.index)
    .map(({ item }) => item);
}

function trackKeys(event: KeyboardEvent<HTMLDivElement>, treeRows: ReadonlyMap<string, SubagentTreeRow>, toggle: (id: string, fold?: boolean) => void) {
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    const id = (document.activeElement as HTMLElement | null)?.dataset.subagentId;
    const item = id ? treeRows.get(id) : undefined;
    if (!item) return;
    event.preventDefault();
    if (item.children && item.folded === (event.key === "ArrowRight")) toggle(item.agent.id, event.key === "ArrowLeft");
    else if (event.key === "ArrowLeft" && item.parent)
      event.currentTarget.querySelector<HTMLButtonElement>(`[data-subagent-id="${CSS.escape(item.parent)}"]`)?.focus();
    return;
  }
  if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-subagent-open]")];
  if (!buttons.length) return;
  event.preventDefault();
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    index < 0 ? (event.key === "ArrowDown" ? 0 : buttons.length - 1) : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
  buttons[next]?.focus();
  buttons[next]?.scrollIntoView({ block: "nearest" });
}

export function SubagentTrack({
  chatKey,
  agents,
  provider = "codex",
  onArchiveFinished,
  onArchive,
  onStop,
  onRetry,
  family,
  messages,
}: {
  chatKey?: string | null;
  agents: Subagent[];
  provider?: ModelProvider;
  family?: AgentsFamily;
  messages?: readonly ChatMessage[];
  onArchiveFinished?: () => void;
  onArchive?: (id: string, archived: boolean) => void;
  onStop?: (id: string) => void;
  onRetry?: (id: string) => void;
}) {
  const [opened, setOpened] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [archived, setArchived] = useState(false);
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const start = useAgentStartMode(
    chatKey,
    useCallback(() => {
      setSelected(null);
      setArchived(false);
      setOpened(true);
    }, []),
  );
  useOpenSubagent(
    chatKey,
    useCallback(
      (id: string) => {
        setArchived(!!agents.find((agent) => agent.id === id)?.archived);
        setSelected(id);
        setOpened(true);
      },
      [agents],
    ),
  );
  const visible = agents.filter((agent) => !agent.archived);
  const archivedCount = agents.length - visible.length;
  const rows = agents.filter((agent) => Boolean(agent.archived) === archived);
  const child = rows.find((agent) => agent.id === selected);
  const subchats = useSubchats(chatKey, family, messages, opened);
  const entries = agentEntries(subchats, agents);
  const summary = agentsSummary(entries);
  const stops = useAgentStops(chatKey);
  const subchatStop = (key: string) => {
    const entry = entries.find((each) => each.type === "subchat" && each.key === key);
    return entry && agentRowAction(entry) === "stop" ? { busy: stops.busy, run: () => void stops.stop([entry]) } : undefined;
  };
  const label = agentsPillLabel(summary) || "Agents";
  const chatOf = (key: string) => family?.sessions?.[key.slice(key.lastIndexOf("#") + 1)];
  const openChat = (key: string, close: () => void) => {
    close();
    family?.onOpenChat(key);
  };
  const now = useDisplayNow(1000, opened && rows.some(subagentActive));
  const { fleet, others } = qaFleetFirst(rows);
  const tree = subagentTree(others, folded);
  const treeRows = new Map(tree.rows.map((item) => [item.agent.id, item]));
  const toggle = (id: string, fold = !folded.has(id)) =>
    setFolded((current) => {
      if (current.has(id) === fold) return current;
      const next = new Set(current);
      if (fold) next.add(id);
      else next.delete(id);
      return next;
    });
  const ranked = rankedRows(archived ? [] : subchats, others, tree);
  const row = (agent: Subagent, item?: SubagentTreeRow) => (
    <li
      key={agent.id}
      data-subagent-row
      data-depth={item?.depth}
      className="group relative flex items-start gap-1 rounded-control px-1 transition-colors duration-fast hover:bg-hover focus-within:bg-hover"
    >
      {item && <BranchLines row={item} />}
      <button
        type="button"
        data-subagent-open
        data-subagent-id={agent.id}
        onClick={() => setSelected(agent.id)}
        title={`${agent.title} (${labels[agent.status]})`}
        className="flex min-w-0 flex-1 py-2 pl-1 text-left text-13"
        style={item?.depth ? { paddingLeft: 4 + item.depth * INDENT } : undefined}
      >
        <SubagentRow agent={agent} provider={provider} />
      </button>
      {/* The row's actions sit left of the elapsed time, so the time stays at the edge while they're hidden. */}
      <span className="flex shrink-0 items-center gap-1 pt-1.5 pr-1">
        <AdvisorControls agent={agent} onStop={onStop} onRetry={onRetry} />
        <NativeStop agent={agent} chatKey={chatKey} hoverOnly />
        <span className={HOVER_ONLY}>
          <Tooltip label={archived ? "Restore subagent" : "Archive subagent"}>
            <IconButton
              label={`${archived ? "Restore" : "Archive"} ${agent.title}`}
              icon={Archive02Icon}
              size={24}
              disabled={!onArchive || (agent.source === "milagre-advisor" && subagentActive(agent))}
              onClick={() => onArchive?.(agent.id, !archived)}
            />
          </Tooltip>
        </span>
        {item && item.children > 0 && <BranchToggle row={item} onToggle={toggle} />}
        <span data-subagent-elapsed className="text-11 text-ink-3 tabular-nums">
          {elapsed(agent, now)}
        </span>
      </span>
    </li>
  );
  return (
    <PillMorph
      shown={entries.length > 0 || (agents.length > 0 && opened) || start.mode !== null}
      slot="subagent-track"
      panelSlot="subagent-popover"
      title="Agents"
      tooltip="Subchats and subagents"
      opened={opened}
      onOpenChange={(next) => {
        if (next) {
          setSelected(null);
          setArchived(false);
        } else start.set(null);
        setOpened(next);
      }}
      width={child ? 440 : 420}
      height={child ? 600 : 460}
      pill={{
        leading: <AgentFaces entries={agentsPillFaces(entries)} provider={provider} sessions={family?.sessions} />,
        label,
        tone: summary.lead === "needs-you" ? "orange" : summary.lead === "failed" ? "red" : "ink",
        className: "gap-2",
        "aria-label": summary.parts.length ? agentsSpoken(summary) : "Agents",
      }}
    >
      {(close) => (
        <div className="flex min-h-0 flex-col p-1" onKeyDown={(event) => trackKeys(event, treeRows, toggle)}>
          {child ? (
            <>
              <header className="flex shrink-0 items-center gap-2 border-b border-line px-1.5 py-1.5">
                <IconButton label="Back to agents" icon={ArrowLeft01Icon} size={24} onClick={() => setSelected(null)} />
                <h2 className="min-w-0 flex-1 truncate text-13 font-medium">{qaPersona(child)?.name ?? child.title}</h2>
                <IconButton label="Collapse agents" icon={ArrowShrink02Icon} size={24} onClick={close} />
              </header>
              <ScrollArea>
                <SubagentDetail chatKey={chatKey} agent={child} onStop={onStop} onRetry={onRetry} />
              </ScrollArea>
            </>
          ) : (
            <>
              <div className="flex shrink-0 items-center gap-2 px-2 pt-1 pb-1">
                <SectionLabel as="h3" className="flex flex-1 items-center justify-between">
                  <span>{archived ? "Archived" : "Agents"}</span>
                  {!archived && <SummaryText summary={summary} />}
                </SectionLabel>
                {!archived && chatKey && <AgentStartButton mode={start.mode} onToggle={start.toggle} />}
                <IconButton label="Collapse agents" icon={ArrowShrink02Icon} size={24} onClick={close} className="-my-1" />
              </div>
              {!archived && chatKey && start.mode && (
                <AgentStart
                  chatKey={chatKey}
                  chatProvider={provider}
                  mode={start.mode}
                  onMode={(mode) => (mode || entries.length ? start.set(mode) : close())}
                  onStarted={() => start.set(null)}
                />
              )}
              <ScrollArea as="ul" className="flex flex-col gap-0.5">
                {!archived &&
                  subchats
                    .filter((state) => state.kind === "needs-you")
                    .map((state) => (
                      <SubchatAskRow
                        key={state.key}
                        state={state}
                        chat={chatOf(state.key)}
                        onOpen={() => openChat(state.key, close)}
                        stop={subchatStop(state.key)}
                      />
                    ))}
                {!archived && <SubagentApprovals chatKey={chatKey} agents={visible} provider={provider} />}
                {fleet.length > 0 && (
                  <li data-qa-fleet className="flex items-center gap-2 px-2 pt-1 pb-0.5 text-12">
                    <span className="flex pl-1.5">
                      {fleet.slice(0, 5).map((agent) => (
                        <PersonaAvatar key={agent.id} persona={qaPersona(agent)!} size={18} still overlap />
                      ))}
                    </span>
                    <span className="flex-1 font-semibold text-ink-2">QA fleet</span>
                    <span className="text-11 text-ink-3">
                      {fleet.length} {fleet.length === 1 ? "persona" : "personas"}
                    </span>
                  </li>
                )}
                {fleet.map((agent) => row(agent))}
                {fleet.length > 0 && others.length > 0 && <li aria-hidden className="mx-2 my-1 border-t border-line" />}
                {ranked.map((item) =>
                  item.type === "subchat" ? (
                    <SubchatRow
                      key={item.state.key}
                      state={item.state}
                      chat={chatOf(item.state.key)}
                      onOpen={() => openChat(item.state.key, close)}
                      stop={subchatStop(item.state.key)}
                    />
                  ) : (
                    item.rows.map(({ agent, tree: at }) => row(agent, at))
                  ),
                )}
              </ScrollArea>
              {!rows.length && !(subchats.length && !archived) && !start.mode && (
                <EmptyState size="compact" title={archived ? "No archived subagents" : "No agents to show"} />
              )}
              {stops.notices}
              <TrackFooter
                archived={archived}
                archivedCount={archivedCount}
                onArchived={setArchived}
                onArchiveFinished={visible.some(subagentFinished) ? onArchiveFinished : undefined}
                live={summary.live}
                stopping={stops.busy || !chatKey}
                onStopAll={() => void stops.stop(entries)}
              />
            </>
          )}
        </div>
      )}
    </PillMorph>
  );
}
