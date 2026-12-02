import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Cancel01Icon, MessageSquareQuoteIcon } from "@hugeicons/core-free-icons";
import { quoteLabel, type ComposerQuote } from "@milagre/shared/prompt-parts";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Icon } from "./icons";
import { IconButton } from "./primitives/icon-button";
import { PageScroll } from "./primitives/page-scroll";
import { useTheme } from "./theme";

/**
 * The draft's quotes by number, so each `[Quote #N]` in the field shows its passage; removing one drops its token too.
 * Only the quotes the draft still names show: a deleted token keeps its passage for an undo, not as a chip.
 */
export function QuoteChips({
  quotes,
  named,
  onRemove,
  disabled = false,
}: {
  quotes: readonly ComposerQuote[];
  named: ReadonlySet<number>;
  onRemove: (index: number) => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  if (!named.size) return null;
  return (
    <PageScroll horizontal accessibilityLabel="Quotes" contentContainerStyle={{ padding: 4, gap: 8 }}>
      {quotes.map((quote, index) =>
        !named.has(index + 1) ? null : (
          <View
            key={quote.id}
            style={{
              flexDirection: "row",
              alignItems: "center",
              maxWidth: 220,
              paddingLeft: space.md,
              borderRadius: radius.card,
              borderCurve: "continuous",
              backgroundColor: colors.field,
            }}
          >
            <View
              accessible
              accessibilityLabel={`${quoteLabel(index + 1)}${quote.source ? ` from ${quote.source}` : ""}: ${quote.text}`}
              style={{
                flexDirection: "row",
                alignItems: "center",
                flexShrink: 1,
              }}
            >
              <Icon icon={MessageSquareQuoteIcon} tone="ink2" size={18} />
              <Text
                numberOfLines={1}
                style={{ flexShrink: 1, paddingLeft: 6, color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "500" }}
              >
                {`#${index + 1} “${quote.text.replace(/\s+/g, " ").trim()}`}
              </Text>
            </View>
            <IconButton label="Remove quote" icon={Cancel01Icon} size={32} tone="ink3" disabled={disabled} onPress={() => onRemove(index + 1)} />
          </View>
        ),
      )}
    </PageScroll>
  );
}

const LONG_QUOTE = 120;

export function SentQuote({ text, textPx }: { text: string; textPx: number }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const long = text.length > LONG_QUOTE || text.split("\n").length > 3;
  const size = Math.max(type.caption1, textPx - 2);
  const body = (
    <Text numberOfLines={open ? undefined : 3} style={{ color: colors.ink3, fontSize: size, lineHeight: Math.round(size * 1.4) }}>
      {text}
    </Text>
  );
  const style = { borderLeftWidth: 2, borderColor: colors.line, paddingLeft: space.md };
  if (!long) return <View style={style}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Quote: ${text}`}
      accessibilityHint={open ? "Shows less of the quote" : "Shows the whole quote"}
      accessibilityState={{ expanded: open }}
      onPress={() => setOpen((current) => !current)}
      style={style}
    >
      {body}
    </Pressable>
  );
}
