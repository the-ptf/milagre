import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View, type ViewProps } from "react-native";
import RNCMaskedView from "@react-native-masked-view/masked-view";
import { LinearGradient } from "expo-linear-gradient";
import { fileKind } from "@milagre/shared/file-kinds";
import { withAlpha } from "@milagre/shared/themes";
import type { PullRequestDetail, PullRequestFile } from "@milagre/shared/pull-request-review";
import { ArrowRight01Icon, BubbleChatIcon, File01Icon, Folder01Icon, Image01Icon, ReactIcon, Tag01Icon } from "./icon-data";
import type { Client } from "./client";
import { Icon } from "./icons";
import { PrMarkdown } from "./pr-markdown";
import { LabelPill } from "./pr-state-mark";
import { fileName, openThreadsOf } from "./pr-review";
import { Chip } from "./primitives/chip";
import { lineHeight, radius, space, type } from "./design-tokens";
import { fonts, useTheme } from "./theme";
import { pressStyle, tap, useStyles } from "./ui";

const COLLAPSED = 180;
const FADE = 64;

// The library still extends NativeMethods, which RN 0.88 removed; its native view props are unchanged.
const MaskedView = RNCMaskedView as unknown as React.ComponentType<ViewProps & { maskElement: React.ReactElement }>;
const FILES_SHOWN = 10;

function SectionHeading({ title, children }: { title: string; children?: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "baseline", gap: space.md }}>
      <Text accessibilityRole="header" style={{ flex: 1, color: colors.ink, fontSize: type.body, lineHeight: lineHeight.body, fontWeight: "600" }}>
        {title}
      </Text>
      {children}
    </View>
  );
}

export function Counts({ additions, deletions }: { additions: number; deletions: number }) {
  const { colors } = useTheme();
  return (
    <Text style={{ fontSize: type.footnote, lineHeight: lineHeight.footnote, fontVariant: ["tabular-nums"], fontWeight: "500" }}>
      <Text style={{ color: colors.greenInk }}>+{additions.toLocaleString()}</Text> <Text style={{ color: colors.redInk }}>−{deletions.toLocaleString()}</Text>
    </Text>
  );
}

/** The PR's labels as pills, and a ghost pill that edits them while the PR is open. */
export function LabelsRow({ pr, onEdit }: { pr: PullRequestDetail; onEdit?: () => void }) {
  if (!pr.labels.length && !onEdit) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm }}>
      {pr.labels.map((label) => (
        <LabelPill key={label.name} name={label.name} color={label.color} />
      ))}
      {onEdit ? (
        <Chip
          label={pr.labels.length ? "Edit" : "Add labels"}
          accessibilityLabel={pr.labels.length ? "Edit labels" : "Add labels"}
          leading={<Icon icon={Tag01Icon} tone="ink3" size={12} />}
          onPress={onEdit}
        />
      ) : null}
    </View>
  );
}

/** The PR's description, folded to a few lines under a fade until Show more; tapping the fade unfolds it too. */
export function Description({ text, client, cwd }: { text: string; client: Client; cwd: string }) {
  const { colors } = useTheme();
  const [height, setHeight] = useState(0);
  const [open, setOpen] = useState(false);
  const long = height > COLLAPSED + 40;
  const folded = long && !open;
  const toggle = () => {
    tap();
    setOpen((value) => !value);
  };
  return (
    <View style={{ gap: space.md }}>
      <SectionHeading title="Description" />
      <View>
        <MaskedView
          style={{ maxHeight: folded ? COLLAPSED : undefined, overflow: "hidden" }}
          maskElement={
            <LinearGradient
              // oxlint-disable-next-line milagre-design/no-raw-color -- mask colours: only the alpha channel of a MaskedView mask counts, black is opaque in every theme
              colors={folded ? ["black", "black", "transparent"] : ["black", "black"]}
              locations={folded ? [0, 1 - FADE / COLLAPSED, 1] : [0, 1]}
              style={{ flex: 1 }}
            />
          }
        >
          <View onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
            <PrMarkdown text={text} client={client} cwd={cwd} />
          </View>
        </MaskedView>
        {folded ? (
          <Pressable
            testID="pr-description-fade"
            accessibilityRole="button"
            accessibilityLabel="Show more of the description"
            onPress={toggle}
            style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: FADE }}
          />
        ) : null}
      </View>
      {long ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={toggle}
          style={({ pressed }) => [{ minHeight: 32, justifyContent: "center", alignSelf: "flex-start" }, pressStyle({ pressed })]}
        >
          <Text style={{ color: colors.accentInk, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>
            {open ? "Show less" : "Show more"}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function KindBadge({ path }: { path: string }) {
  const kind = fileKind(path);
  const box = {
    width: 32,
    height: 32,
    borderRadius: radius.control,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: withAlpha(kind.color, 0.14),
  } as const;
  if (kind.badge)
    return (
      <View style={box}>
        <Text style={{ color: kind.color, fontSize: type.caption2, lineHeight: lineHeight.caption2, fontWeight: "600" }}>{kind.badge}</Text>
      </View>
    );
  const icon = kind.icon === "react" ? ReactIcon : kind.icon === "image" ? Image01Icon : kind.icon === "folder" ? Folder01Icon : File01Icon;
  return (
    <View style={box}>
      <Icon icon={icon} color={kind.color} size={16} />
    </View>
  );
}

function FileRow({ file, threads, first, onOpen }: { file: PullRequestFile; threads: number; first: boolean; onOpen: () => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const folder = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "";
  return (
    <View>
      {first ? null : <View style={[styles.separator, { marginLeft: space.xl + 32 + space.lg }]} />}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${fileName(file.path)}${folder ? ` in ${folder}` : ""}, ${file.additions} added, ${file.deletions} removed`}
        onPress={() => {
          tap();
          onOpen();
        }}
        style={({ pressed }) => [
          { minHeight: 56, flexDirection: "row", alignItems: "center", gap: space.lg, paddingHorizontal: space.xl, paddingVertical: space.md },
          pressStyle({ pressed, kind: "row" }),
        ]}
      >
        <KindBadge path={file.path} />
        <View style={{ flex: 1, gap: space.xxs }}>
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}
          >
            {fileName(file.path)}
          </Text>
          {folder ? (
            <Text
              numberOfLines={1}
              ellipsizeMode="head"
              style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1, fontFamily: fonts.mono }}
            >
              {folder}
            </Text>
          ) : null}
        </View>
        {threads ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
            <Icon icon={BubbleChatIcon} tone="orange" size={12} />
            <Text style={{ color: colors.orangeInk, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>{threads}</Text>
          </View>
        ) : null}
        <Counts additions={file.additions} deletions={file.deletions} />
        <Icon icon={ArrowRight01Icon} tone="ink4" size={16} />
      </Pressable>
    </View>
  );
}

/** Changed files in one card: a type badge, the name over its folder, the line counts; a row opens the file's diff. */
export function ChangedFiles({ pr, onOpenFile }: { pr: PullRequestDetail; onOpenFile: (path: string) => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [all, setAll] = useState(false);
  const threads = new Map<string, number>();
  for (const thread of openThreadsOf(pr)) threads.set(thread.path, (threads.get(thread.path) ?? 0) + 1);
  const files = all ? pr.files : pr.files.slice(0, FILES_SHOWN);
  const count = pr.changedFiles || pr.files.length;
  return (
    <View style={{ gap: space.md }}>
      <SectionHeading title="Changed files">
        <Counts additions={pr.additions} deletions={pr.deletions} />
      </SectionHeading>
      <Text style={styles.footnote}>
        {count.toLocaleString()} {count === 1 ? "file" : "files"}
      </Text>
      {files.length ? (
        <View
          style={{
            borderRadius: radius.card,
            borderCurve: "continuous",
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.line,
            backgroundColor: colors.surface,
            overflow: "hidden",
          }}
        >
          {files.map((file, index) => (
            <FileRow key={file.path} file={file} threads={threads.get(file.path) ?? 0} first={index === 0} onOpen={() => onOpenFile(file.path)} />
          ))}
        </View>
      ) : null}
      {pr.files.length > FILES_SHOWN ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            tap();
            setAll((value) => !value);
          }}
          style={({ pressed }) => [{ minHeight: 32, justifyContent: "center", alignSelf: "flex-start" }, pressStyle({ pressed })]}
        >
          <Text style={{ color: colors.accentInk, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>
            {all ? "Show fewer" : `Show all ${pr.files.length.toLocaleString()} files`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
