import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import Animated, { FadeIn } from "react-native-reanimated";
import { ArrowDown01Icon, CheckmarkCircle02Icon, GitMergeIcon } from "@hugeicons/core-free-icons";
import { cheerLabel, newlyDone } from "@milagre/shared/orchestrator-thread";
import { duration, lineHeight, radius, space, type } from "./design-tokens";
import { Icon } from "./icons";
import { Mascot } from "./mascot";
import { useReducedMotion } from "./motion";
import type { BoardItem } from "./orchestrator-board";
import { useTheme } from "./theme";
import { pressStyle } from "./ui";

const HOP_MS = 2600;

export type Cheer = { id: string; title: string; merged: boolean; after: string | null };

/** Tasks that reach Done while the screen is open, each placed after the message that was last when it finished. */
export function useCheers(items: readonly BoardItem[], last: string | null) {
  const seen = useRef<Map<string, string>>(new Map());
  const [cheers, setCheers] = useState<Cheer[]>([]);
  useEffect(() => {
    const look = newlyDone(
      seen.current,
      items.map((item) => ({ id: item.task.id, column: item.column, settled: item.kind !== "loading" && item.pullRequestKnown })),
    );
    seen.current = look.seen;
    if (!look.done.length) return;
    const finished = items.filter((item) => look.done.includes(item.task.id));
    setCheers((list) => [
      ...list.filter((cheer) => !look.done.includes(cheer.id)),
      ...finished.map((item) => ({ id: item.task.id, title: item.task.title, merged: item.pullRequest === "merged", after: last })),
    ]);
  }, [items, last]);
  return cheers;
}

function Mark({ merged }: { merged: boolean }) {
  return <Icon icon={merged ? GitMergeIcon : CheckmarkCircle02Icon} tone={merged ? "purple" : "ink3"} size={16} />;
}

/**
 * Tasks that finished while the screen was open, folded like a turn's tool calls: "Merged 3 PRs", tapped open to list
 * each one. Pebble hops once when a task joins the line, never again when the screen opens.
 */
/** The finished tasks placed after one message (`after` null: before the first), as one folded line. */
export function CheersAfter({ cheers, after, color }: { cheers: readonly Cheer[]; after: string | null; color: string }) {
  const here = cheers.filter((cheer) => cheer.after === after);
  return here.length ? <CheerGroup cheers={here} color={color} onOpen={(id) => router.push({ pathname: "/orchestrator-task", params: { id } })} /> : null;
}

/** A run of thread events folded into one line like a turn's tool calls, tapped open to list each one. */
export function Fold({ lead, label, children }: { lead: ReactNode; label: string; children: ReactNode }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 32 }, pressStyle({ pressed, kind: "row" })]}
      >
        {lead}
        <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>
          {label}
        </Text>
        <View style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}>
          <Icon icon={ArrowDown01Icon} tone="ink3" size={14} />
        </View>
      </Pressable>
      {open ? children : null}
    </>
  );
}

/** The round chip a folded line leads with. */
export function FoldChip({ children, overlap = false }: { children: ReactNode; overlap?: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        marginLeft: overlap ? -space.sm : 0,
        width: 24,
        height: 24,
        borderRadius: radius.full,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.surface,
        borderWidth: 2,
        borderColor: colors.page,
      }}
    >
      {children}
    </View>
  );
}

function CheerGroup({ cheers, color, onOpen }: { cheers: readonly Cheer[]; color: string; onOpen: (id: string) => void }) {
  const { colors, motionScale } = useTheme();
  const reduced = useReducedMotion();
  const latest = cheers.at(-1)?.id ?? "";
  const [joined, setJoined] = useState("");
  const [hopping, setHopping] = useState("");
  if (latest !== joined) {
    setJoined(latest);
    setHopping(latest);
  }
  useEffect(() => {
    if (!hopping) return;
    const timer = setTimeout(() => setHopping(""), HOP_MS);
    return () => clearTimeout(timer);
  }, [hopping]);
  const single = cheers.length === 1 ? cheers[0] : undefined;
  const text = { color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote } as const;
  const kinds = [...new Set(cheers.map((cheer) => cheer.merged))];
  const lead =
    hopping && !reduced ? (
      <Mascot size={22} color={color} mood="happy" live />
    ) : (
      <View style={{ flexDirection: "row" }}>
        {kinds.map((merged, index) => (
          <FoldChip key={String(merged)} overlap={index > 0}>
            <Mark merged={merged} />
          </FoldChip>
        ))}
      </View>
    );
  return (
    <Animated.View
      entering={reduced ? undefined : FadeIn.duration(Math.round(duration.slow * motionScale))}
      style={{ paddingTop: space.md, paddingHorizontal: space.xxs }}
    >
      {single ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={cheerLabel(cheers)}
          onPress={() => onOpen(single.id)}
          style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 32 }, pressStyle({ pressed, kind: "row" })]}
        >
          {lead}
          <Text numberOfLines={1} style={[text, { flexShrink: 1, fontWeight: "600" }]}>
            {cheerLabel(cheers)}
          </Text>
        </Pressable>
      ) : (
        <Fold lead={lead} label={cheerLabel(cheers)}>
          {cheers.map((cheer) => (
            <Pressable
              key={cheer.id}
              accessibilityRole="button"
              accessibilityLabel={cheerLabel([cheer])}
              onPress={() => onOpen(cheer.id)}
              style={({ pressed }) => [
                { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 32, paddingLeft: space.xs },
                pressStyle({ pressed, kind: "row" }),
              ]}
            >
              <Mark merged={cheer.merged} />
              <Text numberOfLines={1} style={[text, { flexShrink: 1 }]}>
                {cheerLabel([cheer])}
              </Text>
            </Pressable>
          ))}
        </Fold>
      )}
    </Animated.View>
  );
}
