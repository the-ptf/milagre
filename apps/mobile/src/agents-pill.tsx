import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import {
  agentByline,
  agentChildren,
  agentEntries,
  agentRowAction,
  agentsList,
  agentsPillFaces,
  agentsSpoken,
  agentsSummary,
  type AgentEntry,
  type AgentsSummary,
} from "@milagre/shared/agents-pill";
import type { AgentSession, ChatMessage, ModelProvider, Subagent } from "@milagre/shared/model";
import {
  answerArguments,
  approvalArguments,
  deeperSubchats,
  directSubchats,
  inlineQuestion,
  isRecommended,
  latestReports,
  subchatSummary,
  type SubchatState,
} from "@milagre/shared/subchat-states";
import { AgentsFooter, useAgentActions } from "./agent-actions";
import { AgentStart, type AgentStartMode } from "./agent-start";
import { Add01Icon, BotIcon } from "./icon-data";
import { Icon } from "./icons";
import { IconButton } from "./ui";
import { AgentSwipeRow } from "./agent-swipe-row";
import { useDisplayNow } from "./display-clock";
import { lineHeight, radius, type } from "./design-tokens";
import { pressStyle } from "./primitives/press-style";
import { PillPanel, usePillPanel } from "./plan-pill";
import { useSession } from "./session";
import { STATUS_PILL, StatusPill } from "./status-pill";
import { useTheme } from "./theme";
import { useRoutines } from "./use-routines";
import { SubchatAskCard } from "./subchat-ask-card";
import { askLines, subchatStates } from "./subchat-view";
import { AgentFaces, SubchatFace } from "./subagent-face";
import { SubagentRow, useClock } from "./subagent-glance";
import { useVisibleRunChatKeys } from "./visible-run-chats";

const NO_KEYS: string[] = [];

const NO_AGENTS: Subagent[] = [];

/** The Chat's subagents the pill lists: those not archived. */
function useListedAgents(chat: Pick<AgentSession, "subagents"> | null | undefined): Subagent[] {
  const agents = chat?.subagents;
  return useMemo(() => agents?.filter((agent) => !agent.archived) ?? NO_AGENTS, [agents]);
}

export function useAgentsPanel(
  sessions: Parameters<typeof directSubchats>[0],
  chatKey: string | undefined,
  chat: Pick<AgentSession, "subagents"> | null | undefined,
) {
  const agents = useListedAgents(chat).length;
  const joined = (sessions && chatKey ? directSubchats(sessions, chatKey) : NO_KEYS).join("\n");
  const keys = useMemo(() => (joined ? joined.split("\n") : NO_KEYS), [joined]);
  const deeperJoined = (sessions && chatKey ? deeperSubchats(sessions, chatKey) : NO_KEYS).join("\n");
  const deeper = useMemo(() => (deeperJoined ? deeperJoined.split("\n") : NO_KEYS), [deeperJoined]);
  const [started, setStarted] = useState<{ mode: AgentStartMode; chatKey: string }>({ mode: null, chatKey: "" });
  const start = started.chatKey === (chatKey ?? "") ? started.mode : null;
  const panel = usePillPanel(keys.length > 0 || agents > 0 || start !== null, chatKey ?? "");
  const [wasOpen, setWasOpen] = useState(false);
  if (panel.phase === "open" && !wasOpen) setWasOpen(true);
  if (panel.phase === "closed" && wasOpen) {
    setWasOpen(false);
    if (started.mode !== null) setStarted({ mode: null, chatKey: "" });
  }
  const setStart = useCallback((mode: AgentStartMode) => setStarted({ mode, chatKey: chatKey ?? "" }), [chatKey]);
  const { show } = panel;
  const begin = useCallback(
    (kind: AgentStartMode) => {
      setStart(kind);
      show();
    },
    [setStart, show],
  );
  return useMemo(() => ({ ...panel, keys, deeper, chatKey: chatKey ?? "", start, setStart, begin }), [panel, keys, deeper, chatKey, start, setStart, begin]);
}

export type AgentsPanelState = ReturnType<typeof useAgentsPanel>;

function useSubchats(panel: AgentsPanelState, messages: readonly ChatMessage[], live: boolean) {
  const session = useSession();
  const { routines, enabled } = useRoutines(session.client);
  const now = useDisplayNow(live ? 1000 : 60_000);
  const reports = useMemo(() => latestReports(messages), [messages]);
  useVisibleRunChatKeys(
    session.client,
    useMemo(() => [...panel.keys, ...panel.deeper], [panel.keys, panel.deeper]),
  );
  const sessions = session.snapshot?.project.state.sessions;
  const runs = session.snapshot?.runs.runs;
  const { keys, deeper } = panel;
  return useMemo(
    () => subchatStates({ keys, deeper, sessions: sessions ?? {}, runs, routines, routinesOn: enabled === true, reports, now }),
    [keys, deeper, sessions, runs, routines, enabled, reports, now],
  );
}

type Faces = { provider?: ModelProvider; sessions?: Record<number, AgentSession | undefined> };

function SummaryContent({ summary, entries, faces }: { summary: AgentsSummary; entries: readonly AgentEntry[]; faces: Faces }) {
  const { colors } = useTheme();
  const lead = summary.lead === "needs-you" ? colors.orangeInk : summary.lead === "failed" ? colors.redInk : colors.ink2;
  const live = agentsPillFaces(entries);
  return (
    <>
      {live.length ? <AgentFaces entries={live} provider={faces.provider} sessions={faces.sessions} /> : <Icon icon={BotIcon} tone="ink2" size={12} />}
      <Text numberOfLines={1} style={{ fontSize: type.caption2, lineHeight: lineHeight.caption2, fontVariant: ["tabular-nums"] }}>
        {summary.parts.slice(0, 2).map((part, index) => (
          <Text key={part.kind} style={{ color: index === 0 ? lead : colors.ink3 }}>
            {index > 0 ? " · " : ""}
            {part.text}
          </Text>
        ))}
      </Text>
    </>
  );
}

function useAgents(panel: AgentsPanelState, messages: readonly ChatMessage[], agents: readonly Subagent[], live: boolean) {
  const states = useSubchats(panel, messages, live);
  const entries = useMemo(() => agentEntries(states, agents), [states, agents]);
  return { states, entries, summary: agentsSummary(entries) };
}

/** A lone Subchat question shows its ask card in place of the pill, unless subagents share the pill. */
function lonelyAsk(states: readonly SubchatState[], agents: readonly Subagent[]) {
  return agents.length ? null : askLines(subchatSummary(states));
}

export const AgentsPill = memo(function AgentsPill({
  panel,
  messages,
  agents,
  provider,
}: {
  panel: AgentsPanelState;
  messages: readonly ChatMessage[];
  agents: readonly Subagent[];
  provider?: ModelProvider;
}) {
  const { phase, show, close, attachChip, relayout } = panel;
  const session = useSession();
  const { states, entries, summary } = useAgents(panel, messages, agents, false);
  useEffect(() => close, [close]);
  const asking = !!lonelyAsk(states, agents);
  useEffect(() => {
    if (asking) close();
  }, [asking, close]);
  if (!entries.length || asking) return null;
  const away = phase !== "closed";
  return (
    <StatusPill
      chipRef={attachChip}
      leading={<SummaryContent summary={summary} entries={entries} faces={{ provider, sessions: session.snapshot?.project.state.sessions }} />}
      accessibilityLabel={agentsSpoken(summary)}
      accessibilityHint="Opens the list of Subchats and subagents"
      expanded={away}
      hidden={away}
      onPress={show}
      onLayout={relayout}
    />
  );
});

export const SubchatAsk = memo(function SubchatAsk({
  panel,
  messages,
  agents,
  onOpenChat,
}: {
  panel: AgentsPanelState;
  messages: readonly ChatMessage[];
  agents: readonly Subagent[];
  onOpenChat: (chatKey: string) => void;
}) {
  const states = useSubchats(panel, messages, false);
  const lines = lonelyAsk(states, agents);
  if (!lines) return null;
  return <SubchatAskCard title={lines.title} rest={lines.rest} ask={lines.ask} onOpen={() => onOpenChat(lines.key)} />;
});

function AnswerButton({ title, primary = false, disabled, onPress }: { title: string; primary?: boolean; disabled: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={{ top: 6, bottom: 6, left: 2, right: 2 }}
      style={({ pressed }) => ({
        minHeight: 32,
        maxWidth: "100%",
        paddingHorizontal: 12,
        borderRadius: radius.control,
        borderCurve: "continuous",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: primary ? colors.ink : colors.surface,
        borderWidth: primary ? 0 : 1,
        borderColor: colors.lineStrong,
        ...pressStyle({ pressed, disabled }),
      })}
    >
      <Text numberOfLines={1} style={{ color: primary ? colors.onInk : colors.ink, fontSize: type.footnote, fontWeight: "600" }}>
        {title}
      </Text>
    </Pressable>
  );
}

function SubchatRow({
  state,
  chat,
  sending,
  error,
  onOpen,
  onAnswer,
  onDecide,
}: {
  state: SubchatState;
  chat?: AgentSession;
  sending: boolean;
  error: string | undefined;
  onOpen: () => void;
  onAnswer: (label: string) => void;
  onDecide: (decision: "allow" | "deny") => void;
}) {
  const { colors } = useTheme();
  const needsYou = state.kind === "needs-you";
  const inline = inlineQuestion(state.request);
  const detailInk = state.kind === "failed" ? colors.redInk : state.kind === "done" ? colors.ink2 : colors.ink3;
  const labelInk = {
    "needs-you": colors.orangeInk,
    failed: colors.redInk,
    working: colors.accentInk,
    holding: colors.purpleInk,
    queued: colors.ink3,
    stopped: colors.ink3,
    done: colors.greenInk,
  }[state.kind];
  const request = state.request;
  return (
    <View style={{ borderRadius: radius.control, borderCurve: "continuous", backgroundColor: needsYou ? colors.orangeTint : undefined }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${state.title}, ${state.label}${state.elapsed ? `, ${state.elapsed}` : ""}. ${state.via ? `In ${state.via}. ` : ""}${state.detail}`}
        accessibilityHint="Opens this Subchat"
        onPress={onOpen}
        style={({ pressed }) => ({
          minHeight: 56,
          paddingHorizontal: 12,
          paddingVertical: 8,
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 12,
          borderRadius: radius.control,
          borderCurve: "continuous",
          ...pressStyle({ pressed, kind: "row" }),
        })}
      >
        <View style={{ paddingTop: 2 }}>
          <SubchatFace kind={state.kind} provider={chat?.provider} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
            <Text numberOfLines={1} style={{ flex: 1, color: colors.ink, fontSize: type.subheadline, fontWeight: "600" }}>
              {state.title}
            </Text>
            <Text numberOfLines={1} style={{ color: labelInk, fontSize: type.footnote, fontVariant: ["tabular-nums"] }}>
              {state.label}
              {state.elapsed ? ` · ${state.elapsed}` : ""}
            </Text>
          </View>
          <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.footnote }}>
            {agentByline({ type: "subchat", key: state.key, kind: state.kind, subchat: state }, undefined, chat)}
          </Text>
          {!!state.detail && (
            <Text numberOfLines={state.kind === "done" ? 2 : 1} style={{ color: detailInk, fontSize: type.footnote }}>
              {state.via ? `in ${state.via} · ${state.detail}` : state.detail}
            </Text>
          )}
        </View>
      </Pressable>
      {needsYou && request && (
        <View style={{ paddingLeft: 56, paddingRight: 12, paddingBottom: 12, gap: 8 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {request.kind === "approval" ? (
              <>
                <AnswerButton title="Allow" primary disabled={sending} onPress={() => onDecide("allow")} />
                <AnswerButton title="Deny" disabled={sending} onPress={() => onDecide("deny")} />
              </>
            ) : (
              <>
                {inline?.options.map((label) => (
                  <AnswerButton key={label} title={label} primary={isRecommended(label)} disabled={sending} onPress={() => onAnswer(label)} />
                ))}
                <AnswerButton title="Reply…" disabled={sending} onPress={onOpen} />
              </>
            )}
          </View>
          {!!error && (
            <Text accessibilityRole="alert" style={{ color: colors.redInk, fontSize: type.footnote }}>
              {error}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

export function AgentsPanel({
  panel,
  messages,
  chat,
  onOpenChat,
}: {
  panel: AgentsPanelState;
  messages: readonly ChatMessage[];
  chat: AgentSession | null | undefined;
  onOpenChat: (chatKey: string) => void;
}) {
  const session = useSession();
  const agents = useListedAgents(chat);
  const provider = chat?.provider ?? "claude";
  const open = panel.phase !== "closed";
  const { entries, summary } = useAgents(panel, messages, agents, open);
  const now = useClock(open);
  const [sent, setSent] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ requestId: string; message: string } | null>(null);
  const actions = useAgentActions(panel.chatKey, chat);
  const { start, setStart, close } = panel;
  if (!entries.length && start === null) return null;
  const client = session.client;
  const sessions = session.snapshot?.project.state.sessions;
  const chatOf = (key: string) => sessions?.[Number(key.slice(key.lastIndexOf("#") + 1))];
  const openChat = (key: string) => {
    panel.close();
    onOpenChat(key);
  };
  const openAgent = (agent?: string) => {
    panel.close();
    if (chat) router.push({ pathname: "/agents", params: agent ? { id: String(chat.id), agent } : { id: String(chat.id) } });
  };
  const send = async (requestId: string, call: () => Promise<unknown>, refused: string) => {
    if (!client) return;
    setSent(requestId);
    setFailure(null);
    try {
      if (!(await call())) throw new Error(refused);
    } catch (error) {
      setSent((current) => (current === requestId ? null : current));
      setFailure({ requestId, message: error instanceof Error ? error.message : refused });
    }
  };
  const subchatRow = (state: SubchatState) => {
    const request = state.request;
    const requestId = request?.kind === "approval" ? request.request.requestId : request?.requestId;
    const inline = inlineQuestion(request);
    return (
      <SubchatRow
        key={state.key}
        state={state}
        chat={chatOf(state.key)}
        sending={!!requestId && sent === requestId}
        error={failure && failure.requestId === requestId ? failure.message : undefined}
        onOpen={() => openChat(state.key)}
        onAnswer={(label) => {
          if (request?.kind !== "question" || !inline) return;
          const args = answerArguments(state.key, request, inline.question, label);
          void send(args.requestId, () => client!.call("agent:answer-question", [args]), "This question is no longer pending.");
        }}
        onDecide={(decision) => {
          if (request?.kind !== "approval") return;
          const args = approvalArguments(state.key, request, decision);
          void send(args.requestId, () => client!.call("agent:respond-permission", [args]), "This approval is no longer pending.");
        }}
      />
    );
  };
  const children = agentChildren(entries);
  const swipe = (entry: AgentEntry, title: string, body: ReactNode) => (
    <AgentSwipeRow
      key={entry.key}
      action={agentRowAction(entry)}
      title={title}
      onAction={() => void (agentRowAction(entry) === "stop" ? actions.stop([entry]) : actions.archive(entry.key))}
    >
      {body}
    </AgentSwipeRow>
  );
  const row = (entry: AgentEntry, depth = 0): ReactNode =>
    entry.type === "subchat" ? (
      swipe(entry, entry.subchat.title, subchatRow(entry.subchat))
    ) : (
      <View key={entry.key} style={{ gap: 4 }}>
        {swipe(
          entry,
          entry.agent.title,
          <View style={{ flexDirection: "row", paddingLeft: 12 + depth * 24, paddingRight: 12 }}>
            {/* A subagent that waits on an approval opens the subagent list, where its Allow and Deny sit. */}
            <SubagentRow agent={entry.agent} provider={provider} now={now} onPress={() => openAgent(entry.kind === "needs-you" ? undefined : entry.key)} />
          </View>,
        )}
        {depth < 4 && children.get(entry.key)?.map((child) => row(child, depth + 1))}
      </View>
    );
  const { needsYou, rest } = agentsList(entries);
  return (
    <PillPanel
      panel={panel}
      name="Agents"
      testId="agents"
      title="Agents"
      count={entries.length}
      accessory={
        chat?.readOnlyReason ? undefined : (
          <IconButton label="Start an agent" icon={Add01Icon} tone="ink3" size={36} selected={start !== null} onPress={() => setStart(start ? null : "menu")} />
        )
      }
      face={
        <View
          style={{
            height: STATUS_PILL.height,
            paddingHorizontal: STATUS_PILL.paddingHorizontal + 1,
            flexDirection: "row",
            alignItems: "center",
            gap: STATUS_PILL.gap,
          }}
        >
          <SummaryContent summary={summary} entries={entries} faces={{ provider, sessions }} />
        </View>
      }
    >
      <View style={{ gap: 4 }}>
        {start && (
          <AgentStart
            chatKey={panel.chatKey}
            chatProvider={chat?.provider}
            mode={start}
            onMode={(mode) => (mode || entries.length ? setStart(mode) : close())}
            onStarted={() => (entries.length ? setStart(null) : close())}
          />
        )}
        {needsYou.map((entry) => row(entry))}
        {rest.map((entry) => row(entry))}
        <AgentsFooter entries={entries} actions={actions} />
      </View>
    </PillPanel>
  );
}
