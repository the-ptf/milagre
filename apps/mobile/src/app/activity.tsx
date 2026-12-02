import { useEffect, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { usePageClose, usePageParams } from "../panel-page";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { activitySummary, replyActivity } from "@milagre/shared/reply-parts";
import type { ChatStep } from "@milagre/shared/model";
import { waitingStepIds } from "@milagre/shared/tool-activity";
import { ToolRow } from "../tool-row";
import { ChatStepSubagents } from "../subagent-step-row";
import { Markdown } from "../markdown";
import { useSession } from "../session";
import { CircleButton, PageScroll, PillButton, SheetHeader, useStyles } from "../ui";
import { useChatPage } from "../chat-pages";
import { useVisibleRunChatKeys } from "../visible-run-chats";

/** The Chat's subagents, so the tool calls that started them show as those subagents here too. */
function ActivitySubagents({ id, children }: { id: string; children: ReactNode }) {
  const chat = useSession().snapshot?.project?.state.sessions[Number(id)];
  return (
    <ChatStepSubagents id={chat?.id} agents={chat?.subagents} provider={chat?.provider}>
      {children}
    </ChatStepSubagents>
  );
}

export default function ActivitySheet() {
  const styles = useStyles();
  const { id, message, stepId } = usePageParams<{ id: string; message: string; stepId?: string }>();
  const close = usePageClose();
  const session = useSession();
  const project = session.snapshot?.project;
  const chatId = `${project?.path}#${id}`;
  const run = message === "run" ? session.snapshot?.runs.runs[chatId] : undefined;
  useVisibleRunChatKeys(session.client, message === "run" && project?.path ? [chatId] : []);
  const page = useChatPage(project?.state.messagesInChats ? session.client : null, project?.path, Number(id), session.snapshot, session.reconnects);
  const chatMessages = project?.state.messagesInChats ? page.messages : (project?.state.messages ?? []);
  const saved =
    message === "run"
      ? run
        ? undefined
        : chatMessages.findLast((entry) => entry.session_id === Number(id) && entry.role !== "user")
      : chatMessages.find((entry) => entry.id === Number(message));
  const [full, setFull] = useState<{ id: number; steps: ChatStep[]; body: string } | null>(null);
  const [readFailure, setReadFailure] = useState<{ id: number; attempt: number; connection?: number } | null>(null);
  const [retry, setRetry] = useState(0);
  const outside = !saved && message !== "run" && !!project?.state.messagesInChats && !page.loading;
  const client = session.client,
    projectPath = project?.path,
    savedId = saved?.id ?? (outside ? Number(message) : undefined),
    slim = outside || !!saved?.steps?.some((step) => step.hasDetail);
  const outputPending = slim && full?.id !== savedId;
  const readError = outputPending && readFailure?.id === savedId && readFailure?.attempt === retry && readFailure?.connection === session.reconnects;
  useEffect(() => {
    if (!client || !projectPath || savedId === undefined || !slim) return;
    let cancelled = false;
    void client
      .message(projectPath, savedId)
      .then((whole) => {
        if (!cancelled) setFull({ id: savedId, steps: whole.steps ?? [], body: whole.body });
      })
      .catch(() => {
        if (!cancelled) setReadFailure({ id: savedId, attempt: retry, connection: session.reconnects });
      });
    return () => {
      cancelled = true;
    };
  }, [client, projectPath, savedId, slim, retry, session.reconnects]);
  const steps = run?.steps ?? (full && full.id === savedId ? full.steps : saved?.steps) ?? [];
  const { setup, activity, images, desktop } = replyActivity(run?.text ?? saved?.body ?? (full && full.id === savedId ? full.body : "") ?? "", steps);
  const waiting = waitingStepIds(run?.approvals);
  const summary = activitySummary(steps, { credits: run ? undefined : saved?.credits });
  const selected = stepId ? steps.find((step) => step.id === stepId) : undefined;
  return (
    <ActivitySubagents id={id}>
      <PageScroll style={styles.screen} contentContainerStyle={{ padding: 0, gap: 0, paddingBottom: 40, flexGrow: 1 }}>
        <SheetHeader
          title={selected ? "Tool call" : "Activity"}
          subtitle={!selected && summary.text ? (run ? "Running" : summary.text) : undefined}
          leading={<CircleButton label="Close" icon={Cancel01Icon} onPress={close} />}
        />
        <View style={{ paddingHorizontal: 16, paddingTop: 4 }}>
          {outputPending && (
            // A live region, as pr-overview's caption: "status" is no accessibilityRole, and Android rejects the view with it.
            <Text accessibilityLiveRegion="polite" style={styles.muted}>
              {readError ? "Could not load tool output." : "Loading output…"}
            </Text>
          )}
          {readError && <PillButton title="Try again" secondary onPress={() => setRetry((value) => value + 1)} />}
          {!steps.length && <Text style={styles.muted}>No activity yet.</Text>}
          {selected ? (
            <ToolRow key={selected.id} step={selected} live={!!run} waiting={waiting.includes(selected.id)} expanded />
          ) : (
            <>
              {setup.map((step) => (
                <ToolRow key={step.id} step={step} live={!!run} waiting={waiting.includes(step.id)} />
              ))}
              {activity.map((entry, index) =>
                entry.type === "step" ? (
                  <ToolRow key={entry.step.id} step={entry.step} live={!!run} waiting={waiting.includes(entry.step.id)} />
                ) : (
                  <View key={`text-${index}`} style={{ paddingVertical: 6 }}>
                    <Markdown text={entry.text} />
                  </View>
                ),
              )}
              {images.map((step) => (
                <ToolRow key={step.id} step={step} live={!!run} waiting={waiting.includes(step.id)} />
              ))}
              {desktop.map((step) => (
                <ToolRow key={step.id} step={step} live={!!run} waiting={waiting.includes(step.id)} />
              ))}
            </>
          )}
        </View>
      </PageScroll>
    </ActivitySubagents>
  );
}
