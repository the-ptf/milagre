import { createContext, useContext, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { ArrowLeft01Icon, ArrowRight01Icon, Cancel01Icon, CommentAdd01Icon, MoreHorizontalIcon, Refresh01Icon } from "@hugeicons/core-free-icons";
import { addressText, addressToUrl } from "@milagre/shared/browser";
import { Icon, type IconData } from "./icons";
import { lineHeight, radius, space, type } from "./design-tokens";
import { CircleButton, GlassIconButton, pressStyle } from "./ui";
import { useTheme } from "./theme";

export const ADDRESS_PLACEHOLDER = "Address or search";

/** Closes the panel the browser is docked in, where its toolbar is the panel's top row (docked-browser.tsx). */
export const PanelHideContext = createContext<(() => void) | null>(null);

/** An address as the bar shows it at rest, as Safari does: without its scheme and trailing slash. Focused, it shows whole. */
const restingAddress = (text: string) => text.replace(/^https?:\/\//i, "").replace(/\/$/, "");

/** A control drawn inside the address field (reload, back, forward), dimmed while it can't act. */
function FieldGlyph({ label, icon, onPress }: { label: string; icon: IconData; onPress?: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !onPress }}
      disabled={!onPress}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [{ padding: 8 }, pressStyle({ pressed, disabled: !onPress })]}
    >
      <Icon icon={icon} size={16} tone="ink2" />
    </Pressable>
  );
}

/**
 * The browser's address bar, as the computer's: it shows the page's address, and loads what is typed into it on Go.
 * `start` draws controls inside it before the address (back and forward, where the panel is narrow).
 */
export function AddressBar({ url, onOpen, onReload, start }: { url: string; onOpen: (url: string) => void; onReload?: () => void; start?: ReactNode }) {
  const { colors } = useTheme();
  const [text, setText] = useState<string | null>(null);
  return (
    <View
      style={{
        flex: 1,
        minWidth: 0,
        height: 40,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingLeft: start ? 2 : 12,
        paddingRight: 4,
        borderRadius: radius.control,
        borderCurve: "continuous",
        backgroundColor: colors.field,
      }}
    >
      {text === null && start}
      <TextInput
        accessibilityLabel="Address"
        value={text ?? restingAddress(addressText(url))}
        placeholder={ADDRESS_PLACEHOLDER}
        placeholderTextColor={colors.ink3}
        onFocus={() => setText(addressText(url))}
        onBlur={() => setText(null)}
        onChangeText={setText}
        onSubmitEditing={() => {
          if (text?.trim()) onOpen(addressToUrl(text));
          setText(null);
        }}
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="go"
        selectTextOnFocus
        style={{ flex: 1, minWidth: 0, padding: 0, color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}
      />
      {onReload && text === null && <FieldGlyph label="Reload page" icon={Refresh01Icon} onPress={onReload} />}
    </View>
  );
}

type Controls = { back(): void; forward(): void; reload(): void } | null;
type History = { page: string; stack: string[]; at: number; going: -1 | 0 | 1 };

/**
 * What the page's back and forward can reach, followed from the addresses it reports: the WebView keeps its history to
 * itself, so a step this toolbar asked for moves along the list and any other new address starts a new branch.
 */
const sameAddress = (url: string) => {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
};

function useHistory(page: string, address: string) {
  const url = sameAddress(address);
  const [history, setHistory] = useState<History>({ page, stack: url ? [url] : [], at: url ? 0 : -1, going: 0 });
  let next = history.page === page ? history : { page, stack: url ? [url] : [], at: url ? 0 : -1, going: 0 as const };
  if (url && next.stack[next.at] !== url)
    next =
      next.going && next.stack[next.at + next.going] === url
        ? { ...next, at: next.at + next.going, going: 0 }
        : { ...next, stack: [...next.stack.slice(0, next.at + 1), url], at: next.at + 1, going: 0 };
  if (next !== history) setHistory(next);
  return {
    canBack: next.at > 0,
    canForward: next.at >= 0 && next.at < next.stack.length - 1,
    going: (step: -1 | 1) => setHistory((current) => ({ ...current, going: step })),
  };
}

/** The docked browser's one-row toolbar on an iPad: back and forward (dimmed until a page shows), the address bar, the page's actions. */
export function DockedToolbar({
  page,
  url,
  controls,
  onOpen,
  leading,
  children,
}: {
  /** The page shown; its back and forward start over when it changes. */
  page: string;
  url: string;
  controls: Controls;
  onOpen: (url: string) => void;
  leading: ReactNode;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const history = useHistory(page, url);
  const onHide = useContext(PanelHideContext);
  const step = (direction: -1 | 1) => {
    history.going(direction);
    if (direction < 0) controls?.back();
    else controls?.forward();
  };
  const back = controls && history.canBack ? () => step(-1) : undefined;
  const forward = controls && history.canForward ? () => step(1) : undefined;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: space.md,
        paddingTop: 12,
        paddingBottom: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.line,
      }}
    >
      {!onHide && <CircleButton label="Back" icon={ArrowLeft01Icon} onPress={back} />}
      {!onHide && <CircleButton label="Forward" icon={ArrowRight01Icon} onPress={forward} />}
      {leading}
      <AddressBar
        url={url}
        onOpen={onOpen}
        onReload={controls ? () => controls.reload() : undefined}
        start={
          onHide && (
            <>
              <FieldGlyph label="Back" icon={ArrowLeft01Icon} onPress={back} />
              <FieldGlyph label="Forward" icon={ArrowRight01Icon} onPress={forward} />
              <View style={{ width: StyleSheet.hairlineWidth, height: 20, marginLeft: 2, marginRight: 6, backgroundColor: colors.lineStrong }} />
            </>
          )
        }
      />
      {controls ? (
        children
      ) : (
        <>
          <CircleButton label="Comment on the page" icon={CommentAdd01Icon} />
          <CircleButton label="Page actions" icon={MoreHorizontalIcon} />
        </>
      )}
      {onHide && <GlassIconButton label="Close the panel" systemImage="xmark" icon={Cancel01Icon} onPress={onHide} />}
    </View>
  );
}
