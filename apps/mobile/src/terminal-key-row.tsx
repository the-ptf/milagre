import type { ReactNode } from "react";
import { Add01Icon, ArrowDown01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { TrailingFade } from "./bottom-fade";
import { useTheme } from "./theme";
import { CircleButton, IconButton, PageScroll, SheetHeader } from "./ui";

/** The Terminal's header: full screen, round buttons; docked under the Chat, one compact row with the title alone. */
export function TerminalHeader({
  title,
  subtitle,
  docked,
  onClose,
  onAdd,
}: {
  title: string;
  subtitle: string | undefined;
  docked: boolean;
  onClose: () => void;
  onAdd: (() => void) | undefined;
}) {
  return (
    <SheetHeader
      title={title}
      subtitle={subtitle}
      subtitleEllipsis="middle"
      style={docked ? { paddingHorizontal: 12, paddingTop: 0, paddingBottom: 4 } : undefined}
      leading={
        docked ? (
          <IconButton label="Hide Terminal" icon={ArrowDown01Icon} size={36} onPress={onClose} />
        ) : (
          <CircleButton label="Close Terminal" icon={Cancel01Icon} onPress={onClose} />
        )
      }
      trailing={
        docked ? (
          <IconButton label="New Terminal" icon={Add01Icon} size={36} disabled={!onAdd} onPress={() => onAdd?.()} />
        ) : (
          <CircleButton label="New Terminal" icon={Add01Icon} onPress={onAdd} />
        )
      }
    />
  );
}

/** The Terminal's key row, scrolling sideways with its trailing edge faded to say there are more keys. */
export function KeyRow({ bottom, children }: { bottom: number; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <TrailingFade color={colors.surface}>
      <PageScroll
        horizontal
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.surface }}
        contentContainerStyle={{ paddingHorizontal: 8, paddingTop: 6, paddingBottom: bottom, gap: 6 }}
      >
        {children}
      </PageScroll>
    </TrailingFade>
  );
}
