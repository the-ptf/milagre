import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import { pendingMessage, threadRows } from "@milagre/shared/orchestrator-thread";
import type { TaskCard } from "../../lib/orchestrator-board";
import { useMotionScale } from "../../lib/ease";
import { ScrollArea } from "../primitives/ScrollArea";
import type { CardEnv } from "./TaskCards";
import { ThreadMessage } from "./ThreadMessage";
import { CheerLine, WorkingLine } from "./WorkingLine";

const STICK_PX = 80;

type Cheer = { id: string; text: string; after: string | null };

/** Tasks that reach Done while the page is open, each placed after the message that was last when it finished. */
function useCheers(cards: readonly TaskCard[], last: string | null) {
  const seen = useRef<Map<string, TaskCard["column"]> | null>(null);
  const [cheers, setCheers] = useState<Cheer[]>([]);
  useEffect(() => {
    const before = seen.current;
    seen.current = new Map(cards.map((card) => [card.task.id, card.column]));
    if (!before) return;
    const finished = cards.filter((card) => card.column === "done" && before.has(card.task.id) && before.get(card.task.id) !== "done");
    if (!finished.length) return;
    setCheers((list) => [
      ...list.filter((cheer) => !finished.some((card) => card.task.id === cheer.id)),
      ...finished.map((card) => ({
        id: card.task.id,
        text: card.pullRequest === "merged" ? `Merged ${card.task.title}` : `Finished ${card.task.title}`,
        after: last,
      })),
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
}: {
  messages: readonly OrchestratorMessage[];
  cards: readonly TaskCard[];
  env: CardEnv;
  color: string;
  onOpen: (key: string) => void;
  onReply: (message: OrchestratorMessage) => void;
}) {
  const scale = useMotionScale();
  const [initial] = useState(() => new Set(messages.map((message) => message.id)));
  const scroller = useRef<HTMLElement>(null);
  const stick = useRef(true);
  const rows = threadRows(messages, env.now);
  const byTask = new Map(cards.map((card) => [card.task.id, card]));
  const last = messages.at(-1) ?? null;
  const cheers = useCheers(cards, last?.id ?? null);
  const placing = cards.find((card) => card.task.state === "routing");
  const since = pendingMessage(messages)?.at ?? placing?.task.createdAt ?? null;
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
  const cheersAfter = (id: string | null) =>
    cheers.filter((cheer) => cheer.after === id).map((cheer) => <CheerLine key={cheer.id} text={cheer.text} color={color} />);

  useLayoutEffect(() => {
    const node = scroller.current;
    if (node && stick.current) node.scrollTop = node.scrollHeight;
  });

  return (
    <ScrollArea
      ref={scroller}
      data-orchestrator-thread
      onScroll={(event) => {
        const node = event.currentTarget;
        stick.current = node.scrollHeight - node.scrollTop - node.clientHeight < STICK_PX;
      }}
      className="flex-1 px-8"
    >
      <div role="log" aria-label="Conversation" className="mx-auto flex max-w-[680px] flex-col gap-1.5 pt-3 pb-6">
        {cheersAfter(null)}
        {rows.map((row, index) => {
          if (row.type === "time")
            return (
              <p key={row.key} className="mt-4 mb-1.5 text-center text-12 text-ink-3">
                {row.label}
              </p>
            );
          const { message } = row;
          const before = rows[index - 1];
          return [
            <ThreadMessage
              key={row.key}
              message={message}
              card={message.taskId ? byTask.get(message.taskId) : undefined}
              env={env}
              color={color}
              spaced={before?.type === "message" && before.message.role !== message.role}
              fresh={scale > 0 && !initial.has(message.id)}
              onOpen={onOpen}
              onReply={onReply}
              quoted={message.replyTo ? byId.get(message.replyTo.id) : undefined}
              onJump={jump}
              flashed={flashed === message.id}
            />,
            ...cheersAfter(message.id),
          ];
        })}
        {since !== null && <WorkingLine since={since} color={color} />}
      </div>
    </ScrollArea>
  );
}
