import { useState, type ReactNode } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import { ideaLabel, type IdeaAction, type OrchestratorIdea } from "@milagre/shared/orchestrator-ideas";
import type { Client } from "./client";
import { lineHeight, space, type } from "./design-tokens";
import { MoreHorizontalIcon } from "./icon-data";
import { Icon } from "./icons";
import { projectName } from "./orchestrator-board";
import type { Projects } from "./orchestrator-cards";
import { PromptDisclosure } from "./orchestrator-prompt-disclosure";
import { ANGELO_COLUMN, ReplySwipe } from "./orchestrator-reply";
import { Badged } from "./orchestrator-reactions";
import { bubbleRadius } from "./orchestrator-thread";
import { PillButton } from "./primitives/pill-button";
import { ProjectIcon } from "./project-icon";
import { DISABLED_OPACITY, PullDown } from "./ui";
import { useTheme } from "./theme";

const SETTLED: Record<OrchestratorIdea["status"], string> = {
  open: "",
  accepted: "Doing it",
  dismissed: "Not now",
  later: "I'll ask again tomorrow",
  never: "Won't suggest this again",
};

function MoreMenu({ busy, run }: { busy: boolean; run: (action: IdeaAction) => void }) {
  return (
    <PullDown
      label="More options for this idea"
      style={{ width: 32, height: 32, marginTop: -space.xs, marginRight: -space.sm }}
      nativeTrigger={{ systemImage: "ellipsis", disabled: busy, iconSize: 18 }}
      sections={[
        {
          items: [
            { id: "later", title: "Ask me tomorrow", systemImage: "clock", disabled: busy },
            { id: "never", title: "Don't suggest like this", systemImage: "hand.raised", disabled: busy },
          ],
        },
      ]}
      onSelect={(id) => {
        if (id === "later" || id === "never") run(id);
      }}
    >
      <View
        testID="idea-more"
        accessible
        accessibilityRole="button"
        accessibilityLabel="More options for this idea"
        accessibilityState={{ disabled: busy }}
        style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}
      >
        <Icon icon={MoreHorizontalIcon} size={18} tone="ink3" />
      </View>
    </PullDown>
  );
}

/**
 * An idea as one of Angelo's messages: what it came after and ⋯ on top, then the Project's icon beside the work, the
 * problem in one line, where it is and the brief its task would get, with Do it and Not now under it, or what the owner
 * said and Undo.
 */
export function IdeaMessage({
  message,
  idea,
  client,
  projects,
  resolve,
  onReply,
  onPress,
  badge,
}: {
  message: OrchestratorMessage;
  idea: OrchestratorIdea;
  client: Client | null;
  projects: Projects;
  resolve: (action: IdeaAction) => Promise<unknown>;
  onReply?: () => void;
  /** A tap on the idea shows its React and Reply actions. */
  onPress?: () => void;
  /** The message's emoji, worn on the card's top corner. */
  badge?: ReactNode;
}) {
  const { colors, textPx } = useTheme();
  const [busy, setBusy] = useState(false);
  const run = (action: IdeaAction) => {
    setBusy(true);
    resolve(action)
      .catch((error: Error) => Alert.alert("Couldn't do that", error.message || "Try again."))
      .finally(() => setBusy(false));
  };
  const open = idea.status === "open";
  const faded = !open && idea.status !== "accepted";
  const project = idea.projectPath ? projectName(idea.projectPath, projects) : "";
  const body = { fontSize: textPx + 1, lineHeight: Math.round((textPx + 1) * 1.375) };
  const footnote = { color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote };
  const where = [project, idea.detail].filter(Boolean).join(" · ");
  const bubble = (
    <Badged end={false} badge={badge} style={{ alignSelf: "flex-start", maxWidth: ANGELO_COLUMN }}>
      <Pressable
        testID="idea-message"
        accessible={false}
        onPress={onPress}
        style={{
          backgroundColor: colors.surface,
          borderRadius: bubbleRadius,
          borderCurve: "continuous",
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
          gap: space.sm,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 24 }}>
          <Text numberOfLines={1} style={[footnote, { flex: 1 }]}>
            {ideaLabel(idea)}
          </Text>
          {open ? <MoreMenu busy={busy} run={run} /> : null}
        </View>
        <View
          accessible
          accessibilityLabel={[idea.title, message.text, where]
            .filter(Boolean)
            .map((part) => part.replace(/[.\s]+$/, ""))
            .join(". ")}
          accessibilityActions={onReply ? [{ name: "reply", label: "Reply" }, ...(onPress ? [{ name: "react", label: "React" }] : [])] : undefined}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === "reply") onReply?.();
            else if (event.nativeEvent.actionName === "react") onPress?.();
          }}
          style={{ flexDirection: "row", alignItems: "flex-start", gap: space.md }}
        >
          {idea.projectPath ? (
            <View style={{ marginTop: Math.max(0, (body.lineHeight - 20) / 2) }}>
              <ProjectIcon client={client} path={idea.projectPath} name={project} size={20} />
            </View>
          ) : null}
          <View style={{ flexShrink: 1 }}>
            <Text selectable style={[body, { color: faded ? colors.ink3 : colors.ink, fontWeight: "600" }]}>
              {idea.title}
            </Text>
            <Text selectable style={[body, { color: faded ? colors.ink3 : colors.ink2 }]}>
              {message.text}
            </Text>
            {where ? (
              <Text numberOfLines={1} style={[footnote, { marginTop: 2 }]}>
                {where}
              </Text>
            ) : null}
          </View>
        </View>
        <View style={{ marginTop: -space.sm, paddingLeft: idea.projectPath ? 20 + space.md : 0 }}>
          <PromptDisclosure name="brief" text={idea.brief} />
        </View>
      </Pressable>
    </Badged>
  );
  return (
    <>
      {onReply ? <ReplySwipe onReply={onReply}>{bubble}</ReplySwipe> : bubble}
      {open ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          <View testID="idea-accept">
            <PillButton title="Do it" size="small" disabled={busy} accessibilityLabel="Do it" onPress={() => run("accept")} />
          </View>
          <View testID="idea-dismiss">
            <PillButton title="Not now" size="small" secondary disabled={busy} accessibilityLabel="Not now" onPress={() => run("dismiss")} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
          <Text style={footnote}>{SETTLED[idea.status]}</Text>
          <Pressable
            testID="idea-undo"
            accessibilityRole="button"
            accessibilityLabel="Undo"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            hitSlop={12}
            onPress={() => run("undo")}
            style={{ opacity: busy ? DISABLED_OPACITY.control : 1 }}
          >
            <Text style={{ color: colors.ink, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>Undo</Text>
          </Pressable>
        </View>
      )}
    </>
  );
}
