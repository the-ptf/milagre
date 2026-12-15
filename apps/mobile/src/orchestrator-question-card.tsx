import { useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import { ArrowDown01Icon, ArrowLeft01Icon, ArrowRight01Icon, BubbleChatIcon } from "./icon-data";
import type { AgentQuestion, QuestionRequest } from "@milagre/shared/model";
import { asksInComposer } from "@milagre/shared/question-composer";
import { QuestionOptions } from "./composer-question";
import { lineHeight, radius, space, type } from "./design-tokens";
import { questionCap, useDockRoom } from "./dock-room";
import { Icon, type IconData } from "./icons";
import { openBoardItem, taskChatKey, taskClient } from "./orchestrator-actions";
import { TaskDesigns } from "./orchestrator-task-designs";
import { projectName, type BoardItem } from "./orchestrator-board";
import type { Projects } from "./orchestrator-cards";
import type { OrchestratorStore } from "./orchestrator-store";
import { answerKey, sentAnswers } from "./orchestrator-answers";
import { useAnswers } from "./use-orchestrator-board";
import { projectQuestion } from "./orchestrator-waiting-sheet";
import { ProjectIcon } from "./project-icon";
import { Approval } from "./questions";
import type { Session } from "./session";
import type { OrchestratorHost } from "./use-orchestrator-client";
import { useTheme } from "./theme";
import { ErrorNotice, IconButton, PillButton, pressStyle } from "./ui";

const CARD_CHROME = 100;

let asked = { id: "", turn: 0 };
const askedListeners = new Set<() => void>();

/** The Tasks sheet's Answer: brings that task's card up in the composer, or scrolls to Angelo's own question in the conversation. */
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
  return !!item && !!inlineQuestion(item)?.question.allowOther;
}

/** Sends typed text as this card's answer; null when it doesn't take one, so the text goes to the Orchestrator instead. */
export function answerTyped(item: BoardItem | undefined, text: string, store: OrchestratorStore, session: Session, home: OrchestratorHost, projects: Projects) {
  if (!item || !text) return null;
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
  if (item.kind === "needs-project") return "Which Project is this for?";
  if (item.kind === "failed") return `Couldn't start ${item.task.title}`;
  if (item.ask?.kind === "question") return item.ask.request.questions[0]?.question ?? item.detail;
  if (item.ask?.kind === "approval") return null;
  if (item.designPick) return "Pick a design";
  return item.detail;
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
  const { colors } = useTheme();
  const { task } = item;
  const chatId = taskChatKey(task);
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
  if (item.designPick)
    return (
      <View style={{ gap: space.sm, paddingHorizontal: space.xxs }}>
        <Text style={{ color: colors.ink2, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>{item.designPick.note}</Text>
        <TaskDesigns
          task={task}
          offered={item.designPick.options}
          chips
          onOpen={(design) => void openBoardItem(item, task.id, session, home.hostId, { target: "chat", design })}
        />
      </View>
    );
  return null;
}

/** Everything that needs the owner, one at a time above the prompt: the Orchestrator's own questions and its tasks' asks. */
export function QuestionCard({
  items,
  index,
  name,
  projects,
  store,
  session,
  home,
  onIndex,
  onCollapse,
}: {
  items: readonly BoardItem[];
  index: number;
  name: string;
  projects: Projects;
  store: OrchestratorStore;
  session: Session;
  home: OrchestratorHost;
  onIndex: (index: number) => void;
  onCollapse: () => void;
}) {
  const { colors } = useTheme();
  const sending = useAnswers();
  const room = useDockRoom();
  const [error, setError] = useState("");
  const item = items[index];
  if (!item) return null;
  const { task } = item;
  const key = answerKey(item);
  const busy = sending.marks.has(key);
  const shownError = error || sending.errors.get(key) || "";
  const own = task.state !== "started";
  const title = heading(item);
  const move = (by: number) => {
    setError("");
    onIndex(Math.min(items.length - 1, Math.max(0, index + by)));
  };
  const act = (run: () => Promise<unknown>) => {
    if (busy) return;
    setError("");
    void sentAnswers.send(key, run);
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
      <ScrollView
        key={key}
        style={{ flexGrow: 0, maxHeight: questionCap(room - CARD_CHROME) }}
        contentContainerStyle={{ gap: space.xs }}
        keyboardShouldPersistTaps="handled"
      >
        {title ? (
          <Text
            accessibilityRole="header"
            style={{ color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "600", paddingHorizontal: space.xxs }}
          >
            {title}
          </Text>
        ) : null}
        <Body key={key} item={item} projects={projects} store={store} session={session} home={home} busy={busy} act={act} />
      </ScrollView>
      {shownError ? <ErrorNotice message={shownError} /> : null}
      {task.sessionId !== null ? (
        <View style={{ flexDirection: "row", gap: space.xs, marginLeft: -space.md }}>
          <Link
            label={item.away ? "View task" : "Open Chat"}
            icon={BubbleChatIcon}
            onPress={() => openBoardItem(item, task.id, session, home.hostId, { target: "chat" })}
          />
        </View>
      ) : null}
    </View>
  );
}
