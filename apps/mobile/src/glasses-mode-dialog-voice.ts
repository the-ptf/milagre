import { useCallback, useRef, useState, type MutableRefObject } from "react";
import {
  glassesDialogReduce,
  matchGlassesOption,
  spokenGlassesProblem,
  spokenGlassesPromptSummary,
  spokenGlassesStatusSummary,
  type GlassesDialogState,
  type GlassesLanguage,
  type GlassesPrompt,
} from "@milagre/shared/glasses-mode";
import type { PermissionDecision } from "@milagre/shared/model";
import type { SpokenIdea } from "@milagre/shared/idea-mentions";
import { spokenAnswer } from "@milagre/shared/orchestrator-voice";
import { columnItems, type BoardItem } from "./orchestrator-board";
import { sentAnswers } from "./orchestrator-answers";
import { glassesPromptItems } from "./glasses-board-prompts";
import { createGlassesIdeas } from "./glasses-ideas";
import type { GlassesReplies } from "./glasses-reply";
import { taskChatKey, taskClient } from "./orchestrator-actions";
import type { OrchestratorStore } from "./orchestrator-store";
import type { Session } from "./session";
import type { useOrchestratorClient } from "./use-orchestrator-client";

type OrchestratorHome = ReturnType<typeof useOrchestratorClient>;

type ActivePrompt = { prompt: GlassesPrompt; item: BoardItem };

const ANSWER_WAIT_MS = 90_000;

export function useGlassesDialogVoice(input: {
  client: OrchestratorHome["client"];
  home: OrchestratorHome;
  session: Session;
  storeRef: MutableRefObject<OrchestratorStore | null>;
  needs: BoardItem[];
  shown: BoardItem[];
  speak: (line: string) => Promise<boolean>;
  chime: (kind: "start" | "end") => Promise<void>;
  replies: GlassesReplies;
  call: string;
  language: GlassesLanguage;
}) {
  const { client, home, session, storeRef, needs, shown, speak, chime, replies, call, language } = input;
  const dialog = useRef<GlassesDialogState>({ step: "idle" });
  const active = useRef<ActivePrompt | null>(null);
  const announced = useRef(new Set<string>());
  const [ideas] = useState(createGlassesIdeas);

  const submitAnswer = useCallback(
    async (text: string) => {
      const current = active.current;
      const hostStore = storeRef.current;
      const hostClient = client;
      if (!current || !hostStore || !hostClient) return;
      const { item, prompt } = current;
      const key = prompt.key;
      await sentAnswers.send(key, async () => {
        if (item.kind === "needs-answer") {
          const label = matchGlassesOption(text, item.task.question?.options?.map((option) => option.label) ?? []) ?? text.trim();
          if (!label) throw new Error("Empty answer");
          await hostStore.act("orchestrator:task:answer", [item.task.id, label]);
          return;
        }
        const chatId = taskChatKey(item.task);
        if (!chatId || item.ask?.kind !== "question") throw new Error("This question can't be answered from glasses mode");
        const request = item.ask.request;
        const question = request.questions[0];
        if (!question) throw new Error("The question has no text");
        const labels = question.options?.map((option) => option.label) ?? [];
        const picked = question.options?.length ? matchGlassesOption(text, labels) : null;
        const answersPayload = picked ? { [question.id]: [picked] } : { [question.id]: [text.trim()] };
        const task = item.task;
        await taskClient(task, session, home).call("agent:answer-question", [
          { chatId, requestId: request.requestId, answers: answersPayload, summary: text.trim() },
        ]);
      });
      dialog.current = { step: "idle" };
      active.current = null;
    },
    [client, home, session, storeRef],
  );

  const submitApproval = useCallback(
    async (decision: PermissionDecision) => {
      const current = active.current;
      if (!current?.item.ask || current.item.ask.kind !== "approval") return;
      const key = current.prompt.key;
      const chatId = taskChatKey(current.item.task);
      if (!chatId) return;
      await sentAnswers.send(key, () =>
        taskClient(current.item.task, session, home).call("agent:respond-permission", [{ chatId, requestId: current.item.ask!.request.requestId, decision }]),
      );
      dialog.current = { step: "idle" };
      active.current = null;
    },
    [home, session],
  );

  const applyEffects = useCallback(
    async (effects: ReturnType<typeof glassesDialogReduce>["effects"]) => {
      for (const effect of effects) {
        if (effect.type === "speak") await speak(effect.line);
        if (effect.type === "answer") await submitAnswer(effect.text);
        if (effect.type === "approve" || effect.type === "deny") await submitApproval(effect.decision);
      }
    },
    [speak, submitAnswer, submitApproval],
  );

  const heard = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      if (dialog.current.step !== "idle") {
        const result = glassesDialogReduce(dialog.current, { type: "heard", text: trimmed }, language);
        dialog.current = result.state;
        await applyEffects(result.effects);
        return;
      }
      const status = () => {
        const running = columnItems(shown, "running");
        const waiting = needs.length;
        return spokenGlassesStatusSummary(
          {
            running: running.length,
            waiting,
            runningDetail: running[0]?.task.title,
            waitingDetail: needs[0] ? (glassesPromptItems(needs)[0]?.prompt.text ?? needs[0].detail) : null,
          },
          language,
        );
      };
      const send = async (idea: string | null) => {
        if (!storeRef.current) throw new Error("Connect to a computer to use glasses mode.");
        const before = replies.known();
        await storeRef.current.send(trimmed, { call, ...(idea && { idea }) });
        const answer = await replies.wait(call, before, ANSWER_WAIT_MS);
        return answer ? spokenAnswer(answer) : spokenGlassesProblem("no-answer", language);
      };
      await speak(await ideas.heard(trimmed, { status, send }));
    },
    [applyEffects, call, ideas, language, needs, replies, shown, speak, storeRef],
  );

  const announcePrompt = useCallback(
    async (row: { item: BoardItem; prompt: GlassesPrompt }) => {
      if (announced.current.has(row.prompt.key) || dialog.current.step !== "idle") return;
      announced.current.add(row.prompt.key);
      active.current = row;
      ideas.forget();
      dialog.current = glassesDialogReduce({ step: "idle" }, { type: "open", prompt: row.prompt }, language).state;
      await chime("start");
      await speak(spokenGlassesPromptSummary(row.prompt, language));
    },
    [chime, ideas, language, speak],
  );

  const announceIdea = useCallback(
    (idea: SpokenIdea) => ideas.announce(idea, { idle: () => dialog.current.step === "idle", chime: () => chime("start"), speak }),
    [chime, ideas, speak],
  );

  return { heard, announcePrompt, announceIdea };
}
