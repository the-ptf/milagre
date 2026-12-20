import { useEffect, useState, type ReactNode } from "react";
import { Pressable, Text, View, type StyleProp, type TextStyle } from "react-native";
import { AlertCircleIcon, Attachment01Icon, Cancel01Icon, Clock01Icon, Image01Icon, LaptopIcon } from "./icon-data";
import type { AgentSession } from "@milagre/shared/model";
import { canCancelOutbox, taskRecoveryTarget, type RecoveryTarget, type OutboxItem } from "@milagre/shared/outbox";
import { outbox, useOutbox } from "./outbox";
import { useTheme } from "./theme";
import { Icon } from "./icons";
import { IconButton } from "./primitives/icon-button";
import { tap } from "./primitives/tap";
import { composerLedge, lineHeight, radius, space, type } from "./design-tokens";
import { pressStyle } from "./primitives/press-style";

const ledgeOverlap = space.xl;

export type OfflineTrayTarget = {
  chat?: AgentSession | null;
  computerId: string;
  owner: string;
  sessionId: number | null;
  computerName: string;
  /** "checking" until its computer first answers a restored Chat: messages still queue, but it isn't known to be offline. */
  offline: boolean | "checking";
};

const outboxChat = (item: OutboxItem) => item.sessionId ?? item.request.sessionId ?? null;
const ofChat = (item: OutboxItem, target: OfflineTrayTarget) =>
  item.computerId === target.computerId && item.owner === target.owner && outboxChat(item) === target.sessionId;

function useTray(target: OfflineTrayTarget) {
  const snapshot = useOutbox();
  const items = snapshot.items.flatMap((item) => {
    const recovery = taskRecoveryTarget(item, target.computerId, target.owner, target.chat);
    return recovery || (ofChat(item, target) && item.status !== "sent") ? [{ item, recovery }] : [];
  });
  return { snapshot, items, shown: target.offline || items.length > 0 || Boolean(snapshot.error) };
}

export function ComposerTray({
  start,
  target,
  queued,
  ledge,
  suggestions,
  children,
}: {
  start: boolean;
  target: OfflineTrayTarget;
  queued: boolean;
  ledge: ReactNode;
  suggestions?: ReactNode;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const shown = useTray(target).shown || queued;
  const overlap = start || suggestions ? ledgeOverlap : 0;
  const ledgeStyle =
    start || shown
      ? {
          ...composerLedge,
          backgroundColor: colors.inset,
          borderColor: colors.line,
          paddingHorizontal: space.xs,
          paddingTop: start ? space.xs : space.xxs,
          paddingBottom: overlap + space.xs,
        }
      : { paddingBottom: overlap };
  return (
    <View>
      <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
        <View style={{ width: "100%" }}>
          <View style={ledgeStyle}>{ledge}</View>
        </View>
        {suggestions && <View style={{ width: "100%", marginStart: "-100%" }}>{suggestions}</View>}
      </View>
      <View style={{ marginTop: -overlap }}>{children}</View>
    </View>
  );
}

export function OfflineTray({ target, chip }: { target: OfflineTrayTarget; chip: boolean }) {
  const { colors } = useTheme();
  const { snapshot, items } = useTray(target);
  const [error, setError] = useState("");
  const act = (work: Promise<unknown>) => {
    setError("");
    void work.catch((failure: Error) => setError(failure.message));
  };
  const delivered = snapshot.items.filter((item) => ofChat(item, target) && item.status === "sent").map((item) => item.id);
  useEffect(() => {
    for (const id of delivered) void outbox.remove(id).catch(() => {});
  }, [delivered.join()]);
  const message = snapshot.error || error;
  const checking = target.offline === "checking";
  return (
    <View accessibilityLabel={`Waiting for ${target.computerName}`}>
      {!!message && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: space.md, paddingTop: 6 }}>
          <Text accessibilityRole="alert" style={{ flex: 1, color: colors.orangeInk, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
            {message}
          </Text>
          {!!snapshot.error && snapshot.loaded && <TextAction label="Retry saving" onPress={() => act(outbox.retryStorage())} />}
        </View>
      )}
      {items.map(({ item, recovery }) => (
        <Row key={item.id} item={item} recovery={recovery} onAct={act} />
      ))}
      {target.offline && chip && (
        <View style={{ flexDirection: "row", paddingHorizontal: space.sm, paddingTop: space.md, paddingBottom: space.sm }}>
          <View
            accessible
            accessibilityLabel={checking ? `Connecting to ${target.computerName}` : `${target.computerName} is offline`}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              height: 28,
              maxWidth: "100%",
              paddingHorizontal: space.md,
              borderRadius: radius.control,
              borderCurve: "continuous",
              backgroundColor: colors.field,
            }}
          >
            <Icon icon={LaptopIcon} tone="ink2" size={12} />
            <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.ink, fontSize: type.subheadline, fontWeight: "500" }}>
              {target.computerName}
            </Text>
            <View style={{ width: 6, height: 6, borderRadius: radius.full, backgroundColor: checking ? colors.orange : colors.ink4 }} />
            <Text style={{ color: colors.ink3, fontSize: type.subheadline }}>{checking ? "connecting…" : "offline"}</Text>
          </View>
        </View>
      )}
    </View>
  );
}

function Row({ item, recovery, onAct }: { item: OutboxItem; recovery?: RecoveryTarget; onAct: (work: Promise<unknown>) => void }) {
  const { colors } = useTheme();
  const failed = item.status === "failed";
  const images = item.attachments.filter((file) => file.imageId);
  const files = item.attachments.filter((file) => !file.imageId);
  const attachment = images.length
    ? `${images.length} image${images.length === 1 ? "" : "s"}${files.length ? ` + ${files.length} file${files.length === 1 ? "" : "s"}` : ""}`
    : files.length
      ? files.length === 1
        ? files[0]!.name
        : `${files.length} files`
      : "";
  const status = recovery ? "Unsent in the previous task Chat" : failed ? item.error : item.status === "sending" ? "Sending…" : "";
  const retry = failed && item.phase !== "creating" ? (item.phase === "dispatching" ? "Check delivery" : "Retry") : null;
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, paddingLeft: space.md, paddingTop: 8, paddingBottom: 6 }}>
      <View style={{ height: 20, justifyContent: "center" }}>
        <Icon icon={failed ? AlertCircleIcon : Clock01Icon} tone="orangeInk" size={16} strokeWidth={2} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text numberOfLines={2} style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
          {item.request.body.trim() || "Attachments"}
        </Text>
        {!!(attachment || status) && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            {!!attachment && <Icon icon={images.length ? Image01Icon : Attachment01Icon} tone="ink3" size={12} />}
            <Text
              numberOfLines={2}
              style={{ flexShrink: 1, color: failed ? colors.orangeInk : colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}
            >
              {[attachment, status].filter(Boolean).join(" · ")}
            </Text>
          </View>
        )}
        {(retry || recovery) && (
          <View style={{ flexDirection: "row", paddingTop: 2 }}>
            {recovery ? (
              <TextAction label="Send to this Chat" onPress={() => onAct(outbox.recover(item.id, recovery))} />
            ) : (
              <TextAction label={retry!} onPress={() => onAct(outbox.retry(item.id))} />
            )}
          </View>
        )}
      </View>
      {canCancelOutbox(item) ? (
        <View style={{ height: 20, justifyContent: "center" }}>
          <IconButton label="Cancel message" icon={Cancel01Icon} tone="ink3" size={36} onPress={() => onAct(outbox.remove(item.id))} />
        </View>
      ) : (
        <View style={{ width: 36 }} />
      )}
    </View>
  );
}

function TextAction({ label, onPress }: { label: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => ({
        minHeight: 32,
        justifyContent: "center",
        paddingHorizontal: 12,
        borderRadius: radius.full,
        backgroundColor: colors.field,
        ...pressStyle({ pressed }),
      })}
    >
      <Text style={{ color: colors.ink, fontSize: type.subheadline, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

export function WaitingLabel({ computerId, owner, sessionId, style }: { computerId: string; owner: string; sessionId: number; style: StyleProp<TextStyle> }) {
  const { colors } = useTheme();
  const count = useOutbox().items.filter(
    (item) => item.computerId === computerId && item.owner === owner && outboxChat(item) === sessionId && item.status !== "sent",
  ).length;
  if (!count) return null;
  return (
    <Text numberOfLines={1} style={[style, { flexShrink: 0, color: colors.orangeInk }]}>
      {count} waiting
    </Text>
  );
}
