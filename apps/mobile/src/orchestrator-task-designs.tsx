import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { ArtifactSummary } from "@milagre/shared/artifact";
import type { DesignOption, OrchestratorTask } from "@milagre/shared/orchestrator";
import { over } from "@milagre/shared/themes";
import { lineHeight, radius, space, type } from "./design-tokens";
import { ArrowRight01Icon, PaintBoardIcon } from "./icon-data";
import { Icon } from "./icons";
import { taskChatKey, taskClient } from "./orchestrator-actions";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { useOrchestratorClient } from "./use-orchestrator-client";

const NONE: ArtifactSummary[] = [];
const NO_OPTIONS: readonly DesignOption[] = [];

/** The designs a task's Chat saved, in its canvas's order; none while they load or when its computer can't be reached. */
function useTaskDesigns(task: OrchestratorTask): ArtifactSummary[] {
  const session = useSession();
  const home = useOrchestratorClient();
  const chatId = taskChatKey(task);
  const [read, setRead] = useState<{ chatId: string; designs: ArtifactSummary[] } | null>(null);
  useEffect(() => {
    if (!chatId) return;
    let client;
    try {
      client = taskClient(task, session, home);
    } catch {
      return;
    }
    let live = true;
    client
      .call<ArtifactSummary[]>("artifact:list", [{ chatId }])
      .then((list) => live && setRead({ chatId, designs: list.filter((item) => item.format === "design") }))
      .catch(() => live && setRead({ chatId, designs: NONE }));
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- reads once per task Chat, computer and reconnect, not on each session render.
  }, [chatId, session.client, home.client, session.reconnects]);
  return read && read.chatId === chatId ? read.designs : NONE;
}

/** The designs to show: the offered options when two or more of them are found, else every design the Chat saved. */
function shownDesigns(designs: ArtifactSummary[], offered: readonly DesignOption[]) {
  const ids = new Set(offered.map((option) => option.id));
  const options = designs.filter((design) => ids.has(design.id));
  return options.length > 1 ? options : designs;
}

/** A task waiting on a design pick: its options as chips in one row, each opening its Chat on that design. */
function DesignChips({ designs, onOpen }: { designs: ArtifactSummary[]; onOpen: (design: ArtifactSummary) => void }) {
  const { colors } = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
      {designs.map((design) => (
        <Pressable
          key={design.id}
          accessibilityRole="button"
          accessibilityLabel={`Open ${design.title}, version ${design.version}`}
          onPress={() => onOpen(design)}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: space.sm,
            height: 36,
            paddingHorizontal: space.md,
            borderRadius: radius.full,
            borderWidth: 1,
            borderColor: colors.line,
            backgroundColor: pressed ? over(colors.hover, colors.surface) : colors.surface,
          })}
        >
          <Icon icon={PaintBoardIcon} tone="ink2" size={16} />
          <Text
            numberOfLines={1}
            style={{ maxWidth: 180, color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}
          >
            {design.title}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/**
 * A waiting task's designs, each opening its Chat with that design on screen, so the owner can review without hunting
 * for it. `offered` names the options it waits for the owner to pick from; `chips` lays them out in one row.
 */
export function TaskDesigns({
  task,
  offered = NO_OPTIONS,
  chips = false,
  onOpen,
}: {
  task: OrchestratorTask;
  offered?: readonly DesignOption[];
  chips?: boolean;
  onOpen: (design: ArtifactSummary) => void;
}) {
  const { colors } = useTheme();
  const designs = shownDesigns(useTaskDesigns(task), offered);
  if (!designs.length) return null;
  if (chips) return <DesignChips designs={designs} onOpen={onOpen} />;
  return (
    <View style={{ gap: space.sm }}>
      <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
        {offered.length ? "Open one to compare and choose" : designs.length === 1 ? "1 design to review" : `${designs.length} designs to review`}
      </Text>
      {designs.map((design) => (
        <Pressable
          key={design.id}
          accessibilityRole="button"
          accessibilityLabel={`Open ${design.title}, version ${design.version}`}
          onPress={() => onOpen(design)}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: space.lg,
            padding: space.md,
            borderRadius: radius.card,
            borderCurve: "continuous",
            borderWidth: 1,
            borderColor: colors.line,
            backgroundColor: pressed ? over(colors.hover, colors.surface) : colors.surface,
          })}
        >
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: radius.control,
              borderCurve: "continuous",
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: colors.canvas,
            }}
          >
            <Icon icon={PaintBoardIcon} tone="ink2" size={16} />
          </View>
          <View style={{ flex: 1, gap: space.xxs }}>
            <Text numberOfLines={1} style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}>
              {design.title}
            </Text>
            <Text style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>Design · version {design.version}</Text>
          </View>
          <Icon icon={ArrowRight01Icon} tone="ink3" size={16} />
        </Pressable>
      ))}
    </View>
  );
}
