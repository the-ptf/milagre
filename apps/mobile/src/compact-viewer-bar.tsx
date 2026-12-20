import { useMemo, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { Stack } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { OwnHeader, SheetHeader } from "./primitives/sheet";
import { CircleButton } from "./primitives/circle-button";
import { HeaderAction, HeaderActionGroup } from "./primitives/header-action-group";
import { Cancel01Icon, MoreHorizontalIcon } from "./icon-data";
import { useBarTitleWidth, useChatInsets } from "./chat-header";
import { space } from "./design-tokens";
import { phoneLayout, type WidthClass } from "./split-width";

/** A phone shows a Designs viewer's title row as `CompactViewerBar`; an iPad, an unfolded iPhone Duo and a viewer docked beside the Chat keep the sheet header. */
export function isCompactViewer(docked: boolean, widthClass: WidthClass) {
  return !docked && phoneLayout(widthClass, Platform.OS === "ios" && Platform.isPad);
}

/** Where designs start under a `CompactViewerBar`, so a fitted one clears it: where the screen's bar ends, as in a Chat. */
export function useCompactCanvasTop(compact: boolean) {
  const top = useChatInsets().barBottom + space.xs;
  return compact ? top : 0;
}

/** The ⋯ that opens a Designs viewer's actions: a bar button under `CompactViewerBar`, a circle in the sheet header. */
export function ViewerActionsTrigger({ compact }: { compact: boolean }) {
  if (compact) return <HeaderAction label="Design actions" icon={MoreHorizontalIcon} />;
  return <CircleButton label="Design actions" icon={MoreHorizontalIcon} asTrigger />;
}

/** A Designs viewer's title row: `CompactViewerBar` on a phone, the sheet header under the status bar elsewhere. */
export function ViewerHeader({
  compact,
  title,
  subtitle,
  center,
  close,
  chrome: { leading, trailing },
}: {
  compact: boolean;
  title: string;
  subtitle: string;
  center: ReactNode;
  close: () => void;
  chrome: { leading?: ReactNode; trailing?: ReactNode };
}) {
  const insets = useSafeAreaInsets();
  if (!compact)
    return (
      <View style={{ paddingTop: insets.top }}>
        <SheetHeader title={title} subtitle={subtitle} center={center} leading={leading} trailing={trailing} />
      </View>
    );
  return (
    <CompactViewerBar
      title={title}
      subtitle={subtitle}
      center={center}
      leading={
        <HeaderActionGroup>
          <HeaderAction label="Close artifact" icon={Cancel01Icon} onPress={close} />
        </HeaderActionGroup>
      }
      trailing={trailing ? <HeaderActionGroup>{trailing}</HeaderActionGroup> : null}
    />
  );
}

/**
 * A phone's Designs viewer title row: the screen's own transparent navigation bar, so iOS lays it out as it does the
 * Chat's (beside the clock where the window has a strip for it), with Close, the page title and ⋯ floating over the
 * canvas, which runs up to the top of the screen under it.
 */
function CompactViewerBar({
  title,
  subtitle,
  center,
  leading,
  trailing,
}: {
  title: string;
  subtitle: string;
  center: ReactNode;
  leading: ReactNode;
  trailing: ReactNode;
}) {
  const options = useMemo(() => ({ headerShown: true, headerTransparent: true, headerShadowVisible: false, headerBackVisible: false }), []);
  const width = useBarTitleWidth(1);
  return (
    <OwnHeader value>
      <Stack.Screen options={options} />
      <SheetHeader
        title={title}
        subtitle={subtitle}
        center={<View style={{ alignItems: "center", width: "100%", maxWidth: width }}>{center}</View>}
        leading={leading}
        trailing={trailing}
      />
    </OwnHeader>
  );
}
