import { Pressable, Text, View } from "react-native";
import {
  BubbleChatIcon,
  ComputerIcon,
  File01Icon,
  Folder01Icon,
  Globe02Icon,
  Image01Icon,
  KanbanIcon,
  MagicWand01Icon,
  PaintBoardIcon,
  ReactIcon,
} from "@hugeicons/core-free-icons";
import { fileKind, IMAGE_COLOR } from "@milagre/shared/file-kinds";
import { imageLabel, projectMentionLabel, skillLabel } from "@milagre/shared/prompt-parts";
import { withAlpha } from "@milagre/shared/themes";
import { Icon, type IconData } from "./icons";
import { lineHeight, radius, type } from "./design-tokens";
import { useTheme } from "./theme";

const chipBox = (px: number) => ({
  height: Math.round(px * 1.2),
  paddingHorizontal: 6,
  borderRadius: radius.chip,
  borderCurve: "continuous" as const,
  borderWidth: 1,
});
const chipShift = (px: number) => Math.round(px * 0.22);
const chipLabel = (px: number) => ({ fontSize: Math.round(px * 0.875), lineHeight: Math.round(px * 1.05) });
const chipIcon = (px: number) => Math.round(px * 0.85);

function Box({
  px,
  color,
  fill,
  children,
  onPress,
  label,
}: {
  px: number;
  color: string;
  fill: string;
  children: React.ReactNode;
  onPress?: () => void;
  label?: string;
}) {
  const style = {
    ...chipBox(px),
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 4,
    borderColor: color,
    backgroundColor: fill,
    transform: [{ translateY: chipShift(px) }],
    maxWidth: px * 16,
  };
  if (onPress)
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={style}>
        {children}
      </Pressable>
    );
  return <View style={style}>{children}</View>;
}

export function SkillChip({ name }: { name: string }) {
  const { colors, textPx } = useTheme();
  return (
    <Box px={textPx} color={withAlpha(colors.accent, 0.4)} fill={colors.accentTint}>
      <Icon icon={MagicWand01Icon} size={chipIcon(textPx)} color={colors.accentInk} />
      <Text numberOfLines={1} style={{ color: colors.accentInk, ...chipLabel(textPx) }}>
        {skillLabel(name)}
      </Text>
    </Box>
  );
}

function KindIcon({ path, size, badge = true }: { path: string; size: number; badge?: boolean }) {
  const kind = fileKind(path);
  if (kind.badge && badge)
    return (
      <View style={{ borderRadius: radius.chip, borderCurve: "continuous", paddingHorizontal: 4, backgroundColor: withAlpha(kind.color, 0.16) }}>
        <Text style={{ color: kind.color, fontSize: type.caption2, lineHeight: lineHeight.caption2, fontWeight: "600" }}>{kind.badge}</Text>
      </View>
    );
  const icon = kind.icon === "react" ? ReactIcon : kind.icon === "image" ? Image01Icon : kind.icon === "folder" ? Folder01Icon : File01Icon;
  return <Icon icon={icon} color={kind.color} size={Math.round(size * 0.95)} />;
}

export function FileMentionChip({ path, onOpen }: { path: string; onOpen?: () => void }) {
  const { colors, textPx } = useTheme();
  const name = path.split("/").findLast(Boolean) ?? path;
  return (
    <Box px={textPx} color={colors.lineStrong} fill={colors.hover} onPress={onOpen} label={`Preview ${name}`}>
      <KindIcon path={path} size={Math.round(textPx * 0.9)} />
      <Text numberOfLines={1} style={{ color: colors.ink, ...chipLabel(textPx), flexShrink: 1 }}>
        {name}
      </Text>
    </Box>
  );
}

export function ImageMentionChip({ index, onOpen }: { index: number; onOpen?: () => void }) {
  const { colors, textPx } = useTheme();
  const label = imageLabel(index);
  return (
    <Box px={textPx} color={colors.lineStrong} fill={colors.hover} onPress={onOpen} label={`Preview ${label}`}>
      <Icon icon={Image01Icon} color={IMAGE_COLOR} size={chipIcon(textPx)} />
      <Text numberOfLines={1} style={{ color: colors.ink, ...chipLabel(textPx), flexShrink: 1 }}>
        {label}
      </Text>
    </Box>
  );
}

export function ChatMentionChip({ title, onOpen }: { title: string; onOpen?: () => void }) {
  const { colors, textPx } = useTheme();
  return (
    <Box px={textPx} color={colors.lineStrong} fill={colors.hover} onPress={onOpen} label={`Open ${title}`}>
      <Icon icon={BubbleChatIcon} size={chipIcon(textPx)} color={colors.ink2} />
      <Text numberOfLines={1} style={{ color: colors.ink, ...chipLabel(textPx), flexShrink: 1 }}>
        {title}
      </Text>
    </Box>
  );
}

export function ComputerMentionChip({ name }: { name: string }) {
  const { colors, textPx } = useTheme();
  return (
    <Box px={textPx} color={colors.lineStrong} fill={colors.hover} label={`computer ${name}`}>
      <Icon icon={ComputerIcon} size={chipIcon(textPx)} color={colors.ink2} />
      <Text numberOfLines={1} style={{ color: colors.ink, ...chipLabel(textPx), flexShrink: 1 }}>
        {name}
      </Text>
    </Box>
  );
}

export function ProjectMentionChip({ name }: { name: string }) {
  const { colors, textPx } = useTheme();
  return (
    <Box px={textPx} color={colors.lineStrong} fill={colors.hover} label={`Project ${projectMentionLabel(name)}`}>
      <Icon icon={Folder01Icon} size={chipIcon(textPx)} color={colors.ink2} />
      <Text numberOfLines={1} style={{ color: colors.ink, ...chipLabel(textPx), flexShrink: 1 }}>
        {projectMentionLabel(name)}
      </Text>
    </Box>
  );
}

const MENTION_ICONS: Record<"chat" | "computer" | "project" | "orchestrator" | "paradise" | "browser", IconData> = {
  chat: BubbleChatIcon,
  computer: ComputerIcon,
  project: Folder01Icon,
  orchestrator: KanbanIcon,
  paradise: PaintBoardIcon,
  browser: Globe02Icon,
};

/** What an @ menu row names, at a glance: the file's kind, a Chat, a computer, a Project or a part of Milagre. */
export function MentionIcon({ kind, path }: { kind?: keyof typeof MENTION_ICONS; path?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ width: 20, alignItems: "center" }}>
      {path ? <KindIcon path={path} size={20} badge={false} /> : kind ? <Icon icon={MENTION_ICONS[kind]} size={18} color={colors.ink3} /> : null}
    </View>
  );
}
