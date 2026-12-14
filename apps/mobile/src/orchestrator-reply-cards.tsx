import { useState } from "react";
import { Alert, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { Calendar03Icon, File01Icon, GitMergeIcon, GitPullRequestIcon, Link01Icon, Message01Icon, Ticket01Icon } from "./icon-data";
import type { ReplyCard, ReplyCardKind, ReplySource } from "@milagre/shared/orchestrator-cards";
import { allComputers } from "./all-computers";
import type { Client } from "./client";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Icon, type IconData } from "./icons";
import type { BoardItem } from "./orchestrator-board";
import { ANGELO_COLUMN } from "./orchestrator-reply";
import { writePr } from "./pr-store";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { PillButton, pressStyle } from "./ui";

const KIND_ICON: Record<ReplyCardKind, IconData> = {
  issue: Ticket01Icon,
  event: Calendar03Icon,
  message: Message01Icon,
  pr: GitPullRequestIcon,
  file: File01Icon,
  link: Link01Icon,
};

const CARD_RADIUS = 22;

const open = (url: string) => void Linking.openURL(url).catch(() => {});

function useHostClient() {
  const session = useSession();
  return (hostId: string): Client | null => (session.client?.url === hostId ? session.client : allComputers.clientFor(hostId));
}

async function merge(client: Client | null, target: NonNullable<BoardItem["mergeTarget"]>) {
  if (!client) throw new Error("That computer isn't connected.");
  const result = await writePr(client, target.cwd, target.number, "pr:merge", { method: "squash" });
  if (!result.ok) throw new Error(result.message);
}

/** A row's PR action: Merge (asking once more) when it can merge now, else Open PR on GitHub. */
export function PullRequestAction({ item }: { item: BoardItem }) {
  const clientFor = useHostClient();
  const target = item.mergeTarget;
  const [state, setState] = useState<"idle" | "confirm" | "busy">("idle");
  if (!target) return null;
  if (!target.ready) return <PillButton title="Open PR" size="small" variant="plain" onPress={() => open(target.url)} />;
  return (
    <PillButton
      title={state === "confirm" ? "Confirm" : "Merge"}
      icon={GitMergeIcon}
      size="small"
      variant={state === "confirm" ? "primary" : "secondary"}
      loading={state === "busy"}
      accessibilityLabel={`Merge pull request #${target.number}`}
      onPress={() => {
        if (state === "idle") return setState("confirm");
        setState("busy");
        void merge(clientFor(target.hostId), target).then(
          () => setState("idle"),
          (error: Error) => {
            setState("idle");
            Alert.alert(`Couldn't merge #${target.number}`, error.message);
          },
        );
      }}
    />
  );
}

/** Under a reply's task rows: one button for what several share, merging their PRs or starting them. */
export function BulkActions({ items, start }: { items: readonly BoardItem[]; start: (taskId: string) => Promise<unknown> }) {
  const clientFor = useHostClient();
  const ready = items.filter((item) => item.mergeTarget?.ready);
  const waiting = items.filter((item) => item.task.state === "waiting");
  const [state, setState] = useState<"idle" | "confirm" | "busy">("idle");
  if (ready.length < 2 && waiting.length < 2) return null;
  const merging = ready.length >= 2;
  const run = async () => {
    const failed: string[] = [];
    for (const item of merging ? ready : waiting) {
      try {
        if (merging && item.mergeTarget) await merge(clientFor(item.mergeTarget.hostId), item.mergeTarget);
        else await start(item.task.id);
      } catch {
        failed.push(item.task.title);
      }
    }
    if (failed.length) Alert.alert(merging ? "Some didn't merge" : "Some didn't start", failed.join("\n"));
  };
  return (
    <View style={{ flexDirection: "row", gap: space.sm, alignSelf: "flex-start" }}>
      <PillButton
        title={state === "confirm" ? `Confirm: merge ${ready.length}` : merging ? `Merge all ${ready.length}` : `Start all ${waiting.length}`}
        icon={merging ? GitMergeIcon : undefined}
        size="small"
        variant={state === "confirm" ? "primary" : "secondary"}
        loading={state === "busy"}
        onPress={() => {
          if (merging && state === "idle") return setState("confirm");
          setState("busy");
          void run().finally(() => setState("idle"));
        }}
      />
      {state === "confirm" ? <PillButton title="Cancel" size="small" variant="plain" onPress={() => setState("idle")} /> : null}
    </View>
  );
}

/** What the Orchestrator's own Chat put under its answer: issues, events, messages, PRs, files and pages, one row each. */
export function ReplyCards({ cards }: { cards: readonly ReplyCard[] }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        alignSelf: "flex-start",
        width: ANGELO_COLUMN,
        overflow: "hidden",
        backgroundColor: colors.surface,
        borderRadius: CARD_RADIUS,
        borderCurve: "continuous",
      }}
    >
      {cards.map((card, index) => {
        const url = card.url;
        return (
          <Pressable
            key={`${card.kind}:${url ?? card.title}`}
            accessibilityRole={url ? "link" : undefined}
            accessibilityLabel={[card.title, card.detail, card.status].filter(Boolean).join(". ")}
            disabled={!url}
            onPress={url ? () => open(url) : undefined}
            style={({ pressed }) => [
              {
                flexDirection: "row",
                alignItems: "center",
                gap: space.md,
                minHeight: 52,
                paddingHorizontal: space.lg,
                paddingVertical: space.sm,
                ...(index ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line } : null),
              },
              pressStyle({ pressed, kind: "row" }),
            ]}
          >
            <View style={{ width: 28, height: 28, borderRadius: radius.full, alignItems: "center", justifyContent: "center", backgroundColor: colors.field }}>
              <Icon icon={KIND_ICON[card.kind]} size={16} tone="ink2" />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}>
                {card.title}
              </Text>
              {card.detail ? (
                <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
                  {card.detail}
                </Text>
              ) : null}
            </View>
            {card.status ? (
              <Text
                numberOfLines={1}
                style={{
                  color: colors.ink2,
                  fontSize: type.caption1,
                  lineHeight: lineHeight.caption1,
                  paddingHorizontal: space.sm,
                  paddingVertical: 2,
                  borderRadius: radius.full,
                  backgroundColor: colors.field,
                  overflow: "hidden",
                }}
              >
                {card.status}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** Where an answer came from, as small chips that open in the browser. */
export function SourceChips({ sources }: { sources: readonly ReplySource[] }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs, maxWidth: ANGELO_COLUMN }}>
      {sources.map((source) => (
        <Pressable
          key={source.url}
          accessibilityRole="link"
          accessibilityLabel={`Source: ${source.title}`}
          onPress={() => open(source.url)}
          style={({ pressed }) => [
            {
              flexDirection: "row",
              alignItems: "center",
              gap: space.xxs,
              height: 28,
              maxWidth: 220,
              paddingHorizontal: space.sm,
              borderRadius: radius.full,
              backgroundColor: colors.field,
            },
            pressStyle({ pressed }),
          ]}
        >
          <Icon icon={Link01Icon} size={12} tone="ink3" />
          <Text numberOfLines={1} style={{ color: colors.ink2, fontSize: type.caption1, lineHeight: lineHeight.caption1, flexShrink: 1 }}>
            {source.title}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
