import { useEffect, useState } from "react";
import { View } from "react-native";
import type { ChatStep } from "@milagre/shared/model";
import { Markdown } from "./markdown";
import { usePopover } from "./popover-frame";
import { useSession } from "./session";
import { ToolRow } from "./tool-row";

type Entry = { type: "step"; step: ChatStep } | { type: "text"; text: string };

/**
 * A reply's tool calls as the computer shows them on an iPad: in place in the transcript, each opening its output inline.
 * A saved reply keeps only step titles, so its whole steps are read once when one has output to show.
 */
export function useInlineSteps(steps: ChatStep[], messageId: number | undefined, live: boolean) {
  const inline = usePopover();
  const { client, snapshot } = useSession();
  const projectPath = snapshot?.project.path;
  const slim = inline && !live && messageId !== undefined && steps.some((step) => step.hasDetail && !step.detail);
  const [full, setFull] = useState<{ id: number; steps: ChatStep[] } | null>(null);
  useEffect(() => {
    if (!slim || !client || !projectPath || messageId === undefined) return;
    let cancelled = false;
    client.message(projectPath, messageId).then(
      (whole) => {
        if (!cancelled) setFull({ id: messageId, steps: whole.steps ?? [] });
        return undefined;
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [slim, client, projectPath, messageId]);
  const byId = new Map(full && full.id === messageId ? full.steps.map((step) => [step.id, step]) : []);
  return { inline, whole: (step: ChatStep) => byId.get(step.id) ?? step };
}

/** A reply's activity unfolded under its summary row on an iPad. */
export function InlineActivityList({
  entries,
  whole,
  live,
  waitingIds,
}: {
  entries: Entry[];
  whole: (step: ChatStep) => ChatStep;
  live: boolean;
  waitingIds: string[];
}) {
  return (
    <View style={{ gap: 2 }}>
      {entries.map((entry, index) =>
        entry.type === "step" ? (
          <ToolRow key={entry.step.id} step={whole(entry.step)} live={live} waiting={waitingIds.includes(entry.step.id)} />
        ) : (
          <View key={`text-${index}`} style={{ paddingVertical: 6 }}>
            <Markdown text={entry.text} />
          </View>
        ),
      )}
    </View>
  );
}
