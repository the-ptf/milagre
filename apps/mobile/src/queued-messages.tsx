import { Pressable, Text, View } from "react-native";
import { Cancel01Icon } from "./icon-data";
import type { QueuedMessage } from "@milagre/shared/model";
import { queueStatus } from "@milagre/shared/queued-messages";
import { hitSlopFor, lineHeight, space, type } from "./design-tokens";
import { useTheme } from "./theme";
import { IconButton, pressStyle, tap, useStyles } from "./ui";
import { PageScroll } from "./primitives/page-scroll";

const ROW = 44;
const SHOWN_ROWS = 3;
const PEEK = 22;

export function QueuedMessages({
  items,
  held,
  running,
  canSteer = false,
  disabled,
  onSendNow,
  onRemove,
}: {
  items: QueuedMessage[];
  held: boolean;
  running: boolean;
  canSteer?: boolean;
  disabled: boolean;
  onSendNow: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  if (!items.length) return null;
  const rows = items.map((item) => (
    <View key={item.id} style={{ flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: ROW, paddingLeft: space.md }}>
      <Text numberOfLines={1} style={{ flex: 1, color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
        {item.body.trim() || "Attachments"}
        {attachmentNote(item) ? <Text style={{ color: colors.ink3 }}> · {attachmentNote(item)}</Text> : null}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={running && !canSteer ? "Stop and send" : "Send now"}
        accessibilityState={{ disabled }}
        disabled={disabled}
        hitSlop={hitSlopFor(32)}
        onPress={() => {
          tap();
          onSendNow(item.id);
        }}
        style={({ pressed }) => [{ paddingHorizontal: space.md, paddingVertical: space.sm }, pressStyle({ pressed, disabled })]}
      >
        <Text style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>
          {running && !canSteer ? "Stop and send" : "Send now"}
        </Text>
      </Pressable>
      <IconButton label="Remove from queue" icon={Cancel01Icon} size={32} disabled={disabled} onPress={() => onRemove(item.id)} />
    </View>
  ));
  return (
    <View accessibilityLabel="Queued messages" style={{ paddingTop: space.md }}>
      <Text style={[styles.caption, { paddingHorizontal: space.md, paddingBottom: space.xs }]}>
        <Text style={{ color: colors.ink2, fontWeight: "600" }}>Queued</Text> · {queueStatus({ count: items.length, held, running })}
      </Text>
      {items.length > SHOWN_ROWS ? (
        <PageScroll fadeEdges nestedScrollEnabled style={{ height: ROW * SHOWN_ROWS + PEEK }} contentContainerStyle={{ padding: 0, gap: 0, paddingBottom: 0 }}>
          {rows}
        </PageScroll>
      ) : (
        rows
      )}
    </View>
  );
}

function attachmentNote(item: QueuedMessage) {
  const images = item.images?.length ?? 0;
  const files = item.files?.length ?? 0;
  return [images ? `${images} image${images === 1 ? "" : "s"}` : "", files ? `${files} file${files === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");
}
