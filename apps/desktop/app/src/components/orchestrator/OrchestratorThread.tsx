import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import {
  agentOpening,
  askedAfter,
  lastStarted,
  newlyDone,
  openChoice,
  pendingMessage,
  threadRows,
  workingLine,
  type ThreadRow,
} from "@milagre/shared/orchestrator-thread";
import type { TaskCard } from "../../lib/orchestrator-board";
import { stopOrchestratorMessage, takeTaskQuestion } from "../../lib/orchestrator-store";
import { useMotionScale } from "../../lib/ease";
import { ScrollArea } from "../primitives/ScrollArea";
import type { CardEnv } from "./TaskCards";
import { AskedQuestion } from "./AskedQuestion";
import { CallGroup } from "./CallGroup";
import { StartedGroup, ThreadMessage } from "./ThreadMessage";
import { CheerGroup, WorkingLine, type Cheer } from "./WorkingLine";

const STICK_PX = 80;

type Placed = Cheer & { after: string | null };

/** Tasks that reach Done while the page is open, each placed after the message that was last when it finished. */
function useCheers(cards: readonly TaskCard[], last: string | null) {
  const seen = useRef<Map<string, string>>(new Map());
  const [cheers, setCheers] = useState<Placed[]>([]);
  useEffect(() => {
    const look = newlyDone(
      seen.current,
      cards.map((card) => ({ id: card.task.id, column: card.column, settled: card.kind !== "chat" || (Boolean(card.session) && card.pullRequestKnown) })),
    );
    seen.current = look.seen;
    if (!look.done.length) return;
    const finished = cards.filter((card) => look.done.includes(card.task.id));
    setCheers((list) => [
      ...list.filter((cheer) => !look.done.includes(cheer.id)),
      ...finished.map((card) => ({ id: card.task.id, title: card.task.title, merged: card.pullRequest === "merged", key: card.key, after: last })),
    ]);
  }, [cards, last]);
  return cheers;
}

export function OrchestratorThread({
  messages,
  cards,
  env,
  color,
  onOpen,
  onReply,
  onChoose,
  onAtEndChange,
  activeCall = null,
  name = "Angelo",
}: {
  onAtEndChange?: (atEnd: boolean) => void;
  activeCall?: string | null;
  name?: string;
  messages: readonly OrchestratorMessage[];
  cards: readonly TaskCard[];
  env: CardEnv;
  color: string;
  onOpen: (key: string) => void;
  onReply: (message: OrchestratorMessage) => void;
  onChoose?: (message: OrchestratorMessage, choice: string) => void;
}) {
  const scale = useMotionScale();
  const [initial] = useState(() => new Set(messages.map((message) => message.id)));
  const scroller = useRef<HTMLElement>(null);
  const stick = useRef(true);
  const pinnedTop = useRef<number | null>(null);
  const rows = threadRows(messages, env.now);
  const choice = openChoice(messages);
  const byTask = new Map(cards.map((card) => [card.task.id, card]));
  const asked = askedAfter(
    rows,
    cards.map((card) => card.task),
  );
  const last = messages.at(-1) ?? null;
  const cheers = useCheers(cards, last?.id ?? null);
  const placing = cards.find((card) => card.task.state === "routing");
  const opened = byTask.get(lastStarted(messages) ?? "");
  const working = workingLine(
    pendingMessage(messages),
    placing?.task,
    opened && !opened.offline ? { task: opened.task, status: agentOpening(opened.task, opened.run, opened.session) } : null,
  );
  const [flashed, setFlashed] = useState<string | null>(null);
  const byId = new Map(messages.map((message) => [message.id, message]));
  const jump = useCallback(
    (id: string) => {
      const node = scroller.current?.querySelector(`[data-thread-message="${CSS.escape(id)}"]`);
      if (!node) return;
      node.scrollIntoView({ block: "center", behavior: scale > 0 ? "smooth" : "auto" });
      setFlashed(id);
    },
    [scale],
  );
  useEffect(() => {
    if (!flashed) return;
    const timer = window.setTimeout(() => setFlashed(null), 1200);
    return () => window.clearTimeout(timer);
  }, [flashed]);
  const cheersAfter = (id: string | null) => {
    const here = cheers.filter((cheer) => cheer.after === id);
    return here.length ? [<CheerGroup key={`cheers-${id ?? "start"}`} cheers={here} color={color} onOpen={onOpen} />] : [];
  };

  const pinToEnd = useCallback(() => {
    const node = scroller.current;
    if (!node || !stick.current) return;
    node.scrollTop = node.scrollHeight;
    pinnedTop.current = node.scrollTop;
  }, []);
  useLayoutEffect(() => {
    const taskId = takeTaskQuestion();
    const node = taskId && scroller.current?.querySelector(`[data-thread-question="${CSS.escape(taskId)}"]`);
    if (!node) return;
    stick.current = false;
    node.scrollIntoView({ block: "center" });
  }, []);
  useLayoutEffect(pinToEnd);
  useEffect(() => {
    const log = scroller.current?.firstElementChild;
    if (!log) return;
    const observer = new ResizeObserver(pinToEnd);
    observer.observe(log, { box: "border-box" });
    return () => observer.disconnect();
  }, [pinToEnd]);

  const threadRow = (row: ThreadRow, index: number) => {
    if (row.type === "time")
      return (
        <p key={row.key} className="mt-4 mb-1.5 text-center text-12 text-ink-3">
          {row.label}
        </p>
      );
    if (row.type === "started") return <StartedGroup key={row.key} messages={row.messages} cards={byTask} env={env} />;
    if (row.type === "call") return row.call === activeCall ? null : <CallGroup key={row.key} messages={row.messages} name={name} />;
    const { message } = row;
    const before = rows[index - 1];
    return (
      <ThreadMessage
        key={row.key}
        message={message}
        card={message.taskId ? byTask.get(message.taskId) : undefined}
        listed={(message.taskIds ?? []).flatMap((id) => byTask.get(id) ?? [])}
        env={env}
        color={color}
        spaced={before?.type === "message" && before.message.role !== message.role}
        fresh={scale > 0 && !initial.has(message.id)}
        onOpen={onOpen}
        onReply={onReply}
        onChoose={message.id === choice ? onChoose : undefined}
        quoted={message.replyTo ? byId.get(message.replyTo.id) : undefined}
        onJump={jump}
        flashed={flashed === message.id}
      />
    );
  };
  return (
    <ScrollArea
      ref={scroller}
      data-orchestrator-thread
      onScroll={(event) => {
        const node = event.currentTarget;
        const left = node.scrollHeight - node.scrollTop - node.clientHeight;
        if (node.scrollTop === pinnedTop.current) pinnedTop.current = null;
        else stick.current = left < STICK_PX;
        onAtEndChange?.(left < 1);
      }}
      className="flex-1 px-8"
    >
      <div role="log" aria-label="Conversation" className="mx-auto flex max-w-[680px] flex-col gap-1.5 pt-3 pb-[calc(var(--composer-dock,0px)+24px)]">
        {cheersAfter(null)}
        {rows.flatMap((row, index) => [
          threadRow(row, index),
          ...(asked.get(row.key) ?? []).flatMap((id) => {
            const task = byTask.get(id)?.task;
            return task ? [<AskedQuestion key={`asked-${id}`} task={task} />] : [];
          }),
          ...(row.type === "message" ? cheersAfter(row.message.id) : []),
        ])}
        {working && <WorkingLine {...working} color={color} onStop={(id) => void stopOrchestratorMessage(id).catch(() => {})} />}
      </div>
    </ScrollArea>
  );
}
