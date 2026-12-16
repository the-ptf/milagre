import { useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { todayActionKey, type TodayAction, type TodayDone, type TodayItem } from "@milagre/shared/orchestrator-today";
import type { Client } from "./client";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Clock01Icon, GitMergeIcon, Tick02Icon } from "./icon-data";
import { GithubLogo, Icon, LinearLogo, SpinnerRing } from "./icons";
import { ProjectIcon } from "./project-icon";
import { PillButton, pressStyle } from "./ui";
import { useTheme } from "./theme";

const TILE = 24;

function Neutral({ item }: { item: TodayItem }) {
  const { colors } = useTheme();
  return (
    <View style={{ width: TILE, height: TILE, borderRadius: radius.chip + 2, alignItems: "center", justifyContent: "center", backgroundColor: colors.hover }}>
      {item.source === "linear" ? (
        <LinearLogo size={14} tone="ink2" />
      ) : item.source === "github" ? (
        <GithubLogo size={14} tone="ink2" />
      ) : (
        <Icon icon={Clock01Icon} tone="ink2" size={16} />
      )}
    </View>
  );
}

function projectName(item: TodayItem | TodayDone, names: ReadonlyMap<string, string>) {
  return (
    item.projectName ||
    (item.projectPath && (names.get(item.projectPath) || item.projectPath.split(/[\\/]/).pop())) ||
    ("idle" in item && item.idle ? "Angelo" : "No Project")
  );
}

function RowIcon({ item, client, names }: { item: TodayItem; client: Client | null; names: ReadonlyMap<string, string> }) {
  return item.projectPath ? <ProjectIcon client={client} path={item.projectPath} name={projectName(item, names)} size={TILE} /> : <Neutral item={item} />;
}

function ActionButton({ action, primary, perform }: { action: TodayAction; primary: boolean; perform: (action: TodayAction) => Promise<void> }) {
  const [state, setState] = useState<"idle" | "confirm" | "busy">("idle");
  const merging = action.kind === "merge";
  return (
    <PillButton
      title={state === "confirm" ? "Confirm" : action.label}
      icon={merging ? GitMergeIcon : undefined}
      size="small"
      variant={primary || state === "confirm" ? "primary" : "secondary"}
      loading={state === "busy"}
      accessibilityLabel={merging && state === "confirm" ? `Confirm merging pull request #${action.number}` : action.label}
      onPress={() => {
        if (state === "busy") return;
        if (merging && state === "idle") return setState("confirm");
        setState("busy");
        perform(action).then(
          () => setState("idle"),
          (error: Error) => {
            setState("idle");
            Alert.alert(
              merging ? `Couldn't merge #${action.number}` : `Couldn't ${action.label.charAt(0).toLowerCase()}${action.label.slice(1)}`,
              error.message,
            );
          },
        );
      }}
    />
  );
}

export function TodayRow({
  item,
  client,
  names,
  role,
  primary,
  onOpen,
  perform,
}: {
  item: TodayItem;
  client: Client | null;
  names: ReadonlyMap<string, string>;
  role: "needs" | "queue" | "working";
  primary: boolean;
  onOpen: (item: TodayItem) => void;
  perform: (action: TodayAction) => Promise<void>;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 60, paddingVertical: space.md, paddingHorizontal: space.lg, gap: space.lg }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[item.title, projectName(item, names), item.meta, item.tag].filter(Boolean).join(", ")}
        onPress={() => onOpen(item)}
        style={({ pressed }) => [{ flex: 1, flexDirection: "row", alignItems: "center", gap: space.lg }, pressStyle({ pressed })]}
      >
        <RowIcon item={item} client={client} names={names} />
        <View style={{ flex: 1 }}>
          <Text
            numberOfLines={item.action?.kind === "allow" ? undefined : 2}
            style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}
          >
            {item.title}
          </Text>
          <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
            <Text style={{ color: colors.ink2 }}>{projectName(item, names)}</Text> · {item.meta}
            {item.tag ? <Text style={{ color: colors.redInk }}>{` · ${item.tag}`}</Text> : null}
          </Text>
        </View>
      </Pressable>
      {role === "working" ? (
        item.idle ? (
          <Icon icon={Clock01Icon} tone="ink3" size={16} />
        ) : (
          <SpinnerRing size={16} />
        )
      ) : item.action ? (
        <ActionButton key={todayActionKey(item.action)} action={item.action} primary={primary} perform={perform} />
      ) : null}
    </View>
  );
}

export function DoneRow({
  item,
  onOpen,
  client,
  names,
}: {
  item: TodayDone;
  client: Client | null;
  names: ReadonlyMap<string, string>;
  onOpen: (item: TodayDone) => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.title}, ${projectName(item, names)}, done`}
      onPress={() => onOpen(item)}
      style={({ pressed }) => [
        { flexDirection: "row", alignItems: "center", minHeight: 44, paddingHorizontal: space.lg, gap: space.lg },
        pressStyle({ pressed }),
      ]}
    >
      {item.projectPath && <ProjectIcon client={client} path={item.projectPath} name={projectName(item, names)} size={TILE} />}
      <View style={{ flex: 1, paddingVertical: space.md }}>
        <Text numberOfLines={2} style={{ color: colors.ink2, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
          {item.title}
        </Text>
        <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
          {projectName(item, names)}
        </Text>
      </View>
      <Icon icon={Tick02Icon} color={colors.greenInk} size={18} />
    </Pressable>
  );
}
