import { useEffect, useRef, type ReactNode } from "react";
import { Pressable, Text, View, type LayoutRectangle, type ScrollViewInstance, type ViewStyle } from "react-native";
import { lineHeight, radius, space, type } from "./design-tokens";
import { tap } from "./primitives/tap";
import { useTheme } from "./theme";
import { PageScroll } from "./ui";

export type SuggestionItem = { key: string; title: string; subtitle?: string; leading?: ReactNode; onPress: () => void };

/** One row of the `/` and `@` menus: the name, then its description on the same line, the selected row filled. */
function SuggestionRow({
  item,
  selected,
  onLayout,
  onHover,
}: {
  item: SuggestionItem;
  selected: boolean;
  onLayout: (frame: LayoutRectangle) => void;
  onHover?: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={item.subtitle ? `${item.title}. ${item.subtitle}` : item.title}
      accessibilityState={{ selected }}
      onLayout={(event) => onLayout(event.nativeEvent.layout)}
      onHoverIn={onHover}
      onPress={() => {
        tap();
        item.onPress();
      }}
      style={({ pressed }) => ({
        minHeight: 52,
        flexDirection: "row",
        alignItems: "center",
        gap: space.md,
        paddingHorizontal: space.md,
        borderRadius: radius.control,
        borderCurve: "continuous",
        backgroundColor: selected ? colors.hover2 : pressed ? colors.hover : "transparent",
      })}
    >
      {item.leading}
      <Text
        numberOfLines={1}
        style={{ flexShrink: 0, maxWidth: "60%", color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}
      >
        {item.title}
      </Text>
      {item.subtitle ? (
        <Text
          numberOfLines={1}
          style={{ flex: 1, color: selected ? colors.ink2 : colors.ink3, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}
        >
          {item.subtitle}
        </Text>
      ) : (
        <View style={{ flex: 1 }} />
      )}
    </Pressable>
  );
}

/**
 * The menu above the composer while a `/` or `@` token is under the caret. The first row is selected as soon as it
 * opens, so a hardware keyboard's Return or Tab picks it; the arrows and the pointer move the selection, and every new
 * `menuKey` (a new token or query) scrolls back to the top.
 */
export function SuggestionList({
  label,
  items,
  selected,
  menuKey,
  onSelect,
  style,
  children,
}: {
  label: string;
  items: readonly SuggestionItem[];
  selected: number;
  menuKey: string;
  onSelect?: (index: number) => void;
  style: ViewStyle;
  children?: ReactNode;
}) {
  const scroll = useRef<ScrollViewInstance>(null);
  const frames = useRef(new Map<string, LayoutRectangle>());
  const view = useRef({ offset: 0, height: 0 });
  const selectedKey = items[selected]?.key;
  const reveal = (frame: LayoutRectangle) => {
    const { offset, height } = view.current;
    if (frame.y < offset) scroll.current?.scrollTo({ y: Math.max(0, frame.y - 4), animated: true });
    else if (frame.y + frame.height > offset + height) scroll.current?.scrollTo({ y: frame.y + frame.height + 4 - height, animated: true });
  };
  useEffect(() => {
    if (selected <= 0) {
      scroll.current?.scrollTo({ y: 0, animated: false });
      return;
    }
    const frame = selectedKey ? frames.current.get(selectedKey) : undefined;
    if (frame) reveal(frame);
  }, [selected, selectedKey, menuKey]);
  return (
    <PageScroll
      ref={scroll}
      accessibilityLabel={label}
      style={style}
      contentContainerStyle={{ padding: 4, gap: 0 }}
      keyboardShouldPersistTaps="always"
      scrollEventThrottle={32}
      onLayout={(event) => {
        view.current.height = event.nativeEvent.layout.height;
      }}
      onScroll={(event) => {
        view.current.offset = event.nativeEvent.contentOffset.y;
      }}
    >
      {items.map((item, index) => (
        <SuggestionRow
          key={item.key}
          item={item}
          selected={index === selected}
          onLayout={(frame) => {
            frames.current.set(item.key, frame);
            if (index === selected && selected > 0) reveal(frame);
          }}
          onHover={onSelect && (() => onSelect(index))}
        />
      ))}
      {children}
    </PageScroll>
  );
}
