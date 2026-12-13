import { useRef, useState, type ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, type ViewInstance } from "react-native";
import { Settings01Icon } from "./icon-data";
import { Icon } from "./icons";
import { hitSlopFor, radius, type } from "./design-tokens";
import { useTheme } from "./theme";
import { CheckRow, pressStyle } from "./ui";

type AccountChoice = { id: string; title: string; checked: boolean; disabled: boolean };

export function ModelAccountMenu({
  label,
  choices,
  children,
  onSelect,
  onManage,
}: {
  label: string;
  choices: AccountChoice[];
  children: ReactNode;
  onSelect: (id: string) => void;
  onManage: () => void;
}) {
  const { colors } = useTheme();
  const trigger = useRef<ViewInstance>(null);
  const overlay = useRef<ViewInstance>(null);
  const [open, setOpen] = useState(false);
  const [frame, setFrame] = useState<{ left: number; bottom: number; width: number; maxHeight: number } | null>(null);
  const close = () => {
    setOpen(false);
    setFrame(null);
  };
  const position = () => {
    overlay.current?.measureInWindow((ox, oy, width, height) => {
      trigger.current?.measureInWindow((x, y) => {
        const menuWidth = Math.min(300, width - 32);
        const top = y - oy;
        setFrame({
          left: Math.max(16, Math.min(x - ox, width - menuWidth - 16)),
          bottom: height - top + 6,
          width: menuWidth,
          maxHeight: Math.max(44, top - 52),
        });
      });
    });
  };
  return (
    <>
      <Pressable
        ref={trigger}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        hitSlop={hitSlopFor(32)}
        onPress={() => setOpen(true)}
      >
        {children}
      </Pressable>
      <Modal visible={open} transparent animationType="none" onRequestClose={close} onShow={position}>
        <View ref={overlay} collapsable={false} onLayout={position} accessibilityViewIsModal onAccessibilityEscape={close} style={{ flex: 1 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Dismiss account menu" style={StyleSheet.absoluteFill} onPress={close} />
          {frame && (
            <View
              style={[
                frame,
                {
                  position: "absolute",
                  backgroundColor: colors.surface,
                  borderColor: colors.lineStrong,
                  borderWidth: 1,
                  borderRadius: radius.card,
                  borderCurve: "continuous",
                  paddingHorizontal: 12,
                  paddingVertical: 4,
                },
              ]}
            >
              <ScrollView bounces={false} keyboardShouldPersistTaps="handled">
                {choices.map((item) => (
                  <CheckRow
                    key={item.id}
                    title={item.title}
                    titleLines={1}
                    checked={item.checked}
                    disabled={item.disabled}
                    compact
                    onPress={() => {
                      close();
                      onSelect(item.id);
                    }}
                  />
                ))}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    close();
                    onManage();
                  }}
                  style={({ pressed }) => [
                    {
                      flexDirection: "row",
                      gap: 8,
                      minHeight: 44,
                      alignItems: "center",
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: colors.line,
                    },
                    pressStyle({ pressed }),
                  ]}
                >
                  <Icon icon={Settings01Icon} size={16} tone="ink2" />
                  <Text numberOfLines={1} style={{ color: colors.ink, fontSize: type.subheadline }}>
                    Manage accounts
                  </Text>
                </Pressable>
              </ScrollView>
            </View>
          )}
        </View>
      </Modal>
    </>
  );
}
