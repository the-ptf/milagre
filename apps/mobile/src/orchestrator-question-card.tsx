import { useState, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import { ArrowDown01Icon, ArrowLeft01Icon, ArrowRight01Icon, BubbleChatIcon, InformationCircleIcon } from "@hugeicons/core-free-icons";
import type { AgentQuestion, QuestionRequest } from "@milagre/shared/model";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import { asksInComposer } from "@milagre/shared/question-composer";
import { QuestionOptions } from "./composer-question";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Icon, type IconData } from "./icons";
import { openTaskChat, taskChatKey } from "./orchestrator-actions";
import { projectName, type BoardItem } from "./orchestrator-board";
import type { Projects } from "./orchestrator-cards";
import type { OrchestratorStore } from "./orchestrator-store";
import { answerQuestion, projectQuestion, sentId, taskClient } from "./orchestrator-waiting-sheet";
import { ProjectIcon } from "./project-icon";
import { Approval } from "./questions";
import type { Session } from "./session";
import type { OrchestratorHost } from "./use-orchestrator-client";
import { useTheme } from "./theme";
import { ErrorNotice, IconButton, PillButton, pressStyle } from "./ui";

let asked = { id: "", turn: 0 };
const askedListeners = new Set<() => void>();

/** The Tasks sheet's Answer: brings that task's card up in the conversation's composer. */
export function askAbout(id: string) {
  asked = { id, turn: asked.turn + 1 };
  for (const listener of askedListeners) listener();
}

export function useAskedAbout() {
  return useSyncExternalStore(
    (listener) => {
      askedListeners.add(listener);
      return () => askedListeners.delete(listener);
    },
    () => asked,
  );
}

/** The one agent question a phone answers inline: a lone single choice it may type, else the waiting sheet takes it. */
function inlineQuestion(item: BoardItem): { request: QuestionRequest; question: AgentQuestion } | null {
  if (item.ask?.kind !== "question" || !asksInComposer(item.ask.request) || item.ask.request.questions.length !== 1) return null;
  const question = item.ask.request.questions[0];
  return question && !question.multiSelect ? { request: item.ask.request, question } : null;
}

function answerChat(item: BoardItem, session: Session, home: OrchestratorHost, label: string) {
  const inline = inlineQuestion(item);
  const chatId = taskChatKey(item.task);
  if (!inline || !chatId) return Promise.resolve(false);
  const { request, question } = inline;
  return taskClient(item.task, session, home).call("agent:answer-question", [
    { chatId, requestId: request.requestId, answers: { [question.id]: [label] }, summary: `${question.header || question.question}: ${label}` },
  ]);
}

/** Whether what the owner types in the composer answers this card, and so the prompt's placeholder. */
export function takesTypedAnswer(item: BoardItem | undefined) {
  if (!item) return false;
  if (item.kind === "needs-answer") return true;
  return !!inlineQuestion(item)?.question.allowOther;
}

/** Sends typed text as this card's answer; null when it doesn't take one, so the text goes to the Orchestrator instead. */
export function answerTyped(item: BoardItem | undefined, text: string, store: OrchestratorStore, session: Session, home: OrchestratorHost, projects: Projects) {
  if (!item || !text) return null;
  if (item.kind === "needs-answer") return store.act("orchestrator:task:answer", [item.task.id, text]);
  if (item.kind === "needs-project") {
    const project = projects.find((entry) => projectName(entry.path, projects).toLowerCase() === text.toLowerCase());
    return project ? store.act("orchestrator:task:project", [item.task.id, project.path]) : null;
  }
  return takesTypedAnswer(item) ? answerChat(item, session, home, text) : null;
}

function Link({ label, icon, onPress }: { label: string; icon: IconData; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [
        { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 32, paddingHorizontal: space.md },
        pressStyle({ pressed }),
      ]}
    >
      <Icon icon={icon} tone="ink2" size={16} />
      <Text style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

function heading(item: BoardItem) {
  if (item.kind === "needs-answer") return item.task.question?.text ?? item.detail;
  if (item.kind === "needs-project") return "Which Project is this for?";
  if (item.kind === "failed") return `Couldn't start ${item.task.title}`;
  if (item.ask?.kind === "question") return item.ask.request.questions[0]?.question ?? item.detail;
  if (item.ask?.kind === "approval") return null;
  return item.detail;
}

function context(item: BoardItem, messages: readonly OrchestratorMessage[], projects: Projects) {
  const brief = messages.findLast((message) => message.taskId === item.task.id && message.brief)?.brief;
  if (item.kind === "needs-answer") return brief?.summary ?? item.task.request ?? item.task.prompt;
  if (item.kind === "needs-project") return item.task.reason.project ?? item.task.request ?? item.task.prompt;
  const where = item.task.projectPath ? `${projectName(item.task.projectPath, projects)}${item.task.computer ? ` · ${item.task.computer}` : ""}` : "";
  return [item.detail, where].filter(Boolean).join("\n");
}

function Body({
  item,
  projects,
  store,
  session,
  home,
  busy,
  act,
}: {
  item: BoardItem;
  projects: Projects;
  store: OrchestratorStore;
  session: Session;
  home: OrchestratorHost;
  busy: boolean;
  act: (run: () => Promise<unknown>) => void;
}) {
  const { task } = item;
  const chatId = taskChatKey(task);
  if (item.kind === "needs-answer" && task.question) {
    const question = answerQuestion(task).questions[0]!;
    return (
      <QuestionOptions question={question} picked={[]} busy={busy} onChoose={(label) => act(() => store.act("orchestrator:task:answer", [task.id, label]))} />
    );
  }
  if (item.kind === "needs-project") {
    const question = projectQuestion(item, projects).questions[0]!;
    return (
      <QuestionOptions
        question={question}
        picked={[]}
        busy={busy}
        onChoose={(label) => {
          const project = projects.find((entry) => projectName(entry.path, projects) === label);
          if (project) act(() => store.act("orchestrator:task:project", [task.id, project.path]));
        }}
      />
    );
  }
  const inline = inlineQuestion(item);
  if (inline)
    return <QuestionOptions question={inline.question} picked={[]} busy={busy} onChoose={(label) => act(() => answerChat(item, session, home, label))} />;
  if (item.ask?.kind === "question")
    return (
      <View style={{ flexDirection: "row", paddingVertical: space.sm }}>
        <PillButton title="Answer" size="small" onPress={() => router.push({ pathname: "/orchestrator-waiting", params: { id: task.id } })} />
      </View>
    );
  if (item.ask?.kind === "approval" && chatId) {
    const approval = item.ask.request;
    return (
      <Approval
        approval={approval}
        busy={busy}
        variant="inline"
        respond={(decision) =>
          act(() => taskClient(task, session, home).call("agent:respond-permission", [{ chatId, requestId: approval.requestId, decision }]))
        }
      />
    );
  }
  if (item.kind === "failed")
    return (
      <View style={{ flexDirection: "row", gap: space.md, paddingVertical: space.sm }}>
        <PillButton
          title="Re-route"
          size="small"
          variant="secondary"
          disabled={busy}
          onPress={() => act(() => store.act("orchestrator:task:reroute", [task.id, {}]))}
        />
        <PillButton title="Dismiss" size="small" variant="plain" disabled={busy} onPress={() => act(() => store.act("orchestrator:task:dismiss", [task.id]))} />
      </View>
    );
  return null;
}

/** Everything that needs the owner, one at a time above the prompt: the Orchestrator's own questions and its tasks' asks. */
export function QuestionCard({
  items,
  index,
  name,
  messages,
  projects,
  store,
  session,
  home,
  onIndex,
  onCollapse,
  onSent,
}: {
  items: readonly BoardItem[];
  index: number;
  name: string;
  messages: readonly OrchestratorMessage[];
  projects: Projects;
  store: OrchestratorStore;
  session: Session;
  home: OrchestratorHost;
  onIndex: (index: number) => void;
  onCollapse: () => void;
  onSent: (key: string) => void;
}) {
  const { colors } = useTheme();
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const item = items[index];
  if (!item) return null;
  const { task } = item;
  const own = task.state !== "started";
  const title = heading(item);
  const move = (by: number) => {
    setMore(false);
    setError("");
    onIndex(Math.min(items.length - 1, Math.max(0, index + by)));
  };
  const act = (run: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    void (async () => {
      try {
        if ((await run()) === false) throw new Error("This is no longer waiting.");
        onSent(sentId(item));
        setMore(false);
      } catch (failure) {
        setError((failure as Error).message || "Couldn't send your answer.");
      } finally {
        setBusy(false);
      }
    })();
  };
  const text = { color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote } as const;
  return (
    <View accessibilityLabel="Needs you" style={{ paddingHorizontal: space.xs, gap: space.xs }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 32 }}>
        <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm, minWidth: 0 }}>
          <View style={{ width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors.orange }} />
          {!own && task.projectPath ? (
            <ProjectIcon client={home.client} path={task.projectPath} name={projectName(task.projectPath, projects)} size={16} />
          ) : null}
          <Text numberOfLines={1} style={[text, { flexShrink: 1 }]}>
            {own ? `${name} · new task` : task.title}
          </Text>
        </View>
        {items.length > 1 ? (
          <>
            <IconButton label="Previous" icon={ArrowLeft01Icon} size={32} disabled={index === 0} onPress={() => move(-1)} />
            <Text style={[text, { color: colors.ink2, fontVariant: ["tabular-nums"] }]}>
              {index + 1} of {items.length}
            </Text>
            <IconButton label="Next" icon={ArrowRight01Icon} size={32} disabled={index === items.length - 1} onPress={() => move(1)} />
          </>
        ) : null}
        <IconButton label="Hide" icon={ArrowDown01Icon} size={32} onPress={onCollapse} />
      </View>
      {title ? (
        <Text
          accessibilityRole="header"
          style={{ color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "600", paddingHorizontal: space.xxs }}
        >
          {title}
        </Text>
      ) : null}
      {more ? (
        <Text
          style={{
            color: colors.ink2,
            fontSize: type.footnote,
            lineHeight: lineHeight.footnote,
            backgroundColor: colors.field,
            borderRadius: radius.control,
            borderCurve: "continuous",
            paddingHorizontal: space.md,
            paddingVertical: space.md,
          }}
        >
          {context(item, messages, projects)}
        </Text>
      ) : null}
      <Body key={sentId(item)} item={item} projects={projects} store={store} session={session} home={home} busy={busy} act={act} />
      {error ? <ErrorNotice message={error} /> : null}
      <View style={{ flexDirection: "row", gap: space.xs, marginLeft: -space.md }}>
        <Link label={more ? "Less context" : "More context"} icon={InformationCircleIcon} onPress={() => setMore(!more)} />
        {task.sessionId !== null ? (
          <Link
            label="Open Chat"
            icon={BubbleChatIcon}
            onPress={() => void openTaskChat(task, session, home.hostId).catch((failure: Error) => setError(failure.message))}
          />
        ) : null}
      </View>
    </View>
  );
}
