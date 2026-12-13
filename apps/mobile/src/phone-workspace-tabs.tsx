import { useEffect, useRef, type ReactNode } from "react";
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, Text, View } from "react-native";
import { tabId, type OpenTab } from "@milagre/shared/workspace-tabs";
import { peekChatPage } from "./chat-pages";
import { lineHeight, minTarget, radius, space, type } from "./design-tokens";
import { BubbleChatIcon, Cancel01Icon, CornerDownRightIcon } from "./icon-data";
import { Icon, ProviderLogo } from "./icons";
import { GlassSurface } from "./primitives/glass-surface";
import { useFrame } from "./safe-frame";
import { ChatMarkIcon } from "./status-indicators";
import { useTheme } from "./theme";
import { IconButton, PullDown, pressStyle, tap } from "./ui";
import { tabStripGeometry } from "./workspace-tabs-kinds";
import type { Where, WorkspaceTabs } from "./workspace-tabs-panel";

type Description = ReturnType<WorkspaceTabs["describe"]>;
type Item = { tabs: WorkspaceTabs; tab: OpenTab; index: number; shown: Description; active: boolean };

function TabTarget({ tabs, tab, index, shown, active, strip = false, children }: Item & { children: ReactNode; strip?: boolean }) {
  const label = [shown.title, shown.detail, active ? "Selected" : shown.unread ? "Unread" : null].filter(Boolean).join(", ");
  return (
    <PullDown
      label={label}
      sections={tabs.menu(tab, index)}
      onSelect={(choice) => tabs.choose(tab, choice)}
      onPress={() => {
        tap();
        tabs.open(tab);
      }}
      fill={strip}
      style={strip ? { flex: 1 } : undefined}
    >
      {children}
    </PullDown>
  );
}

function TabCaption({ shown, active }: { shown: Description; active: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm }}>
      {shown.subchat && <Icon icon={CornerDownRightIcon} size={12} />}
      {shown.icon ? (
        <Icon icon={shown.icon} size={16} />
      ) : shown.mark !== "idle" && shown.mark !== "unread" ? (
        <ChatMarkIcon mark={shown.mark} />
      ) : shown.chat?.provider ? (
        <ProviderLogo provider={shown.chat.provider} />
      ) : (
        <Icon icon={BubbleChatIcon} size={16} />
      )}
      <Text numberOfLines={1} ellipsizeMode="middle" style={[styles.title, { color: active ? colors.ink : colors.ink2, fontWeight: active ? "600" : "500" }]}>
        {shown.title}
      </Text>
      {shown.unread && !active && <View style={{ width: 6, height: 6, borderRadius: radius.full, backgroundColor: colors.accent }} />}
    </View>
  );
}

export function PhoneTabStrip({ tabs, top }: { tabs: WorkspaceTabs; top: number }) {
  const { colors } = useTheme();
  const scroll = useRef<ScrollViewInstance>(null);
  const items = tabs.set.tabs;
  const front = items.findIndex((tab) => tabId(tab) === tabs.front);
  const room = useFrame().width - 2 * (space.gutter + space.xs);
  const { width, offset } = tabStripGeometry(room, items.length, front);
  useEffect(() => {
    scroll.current?.scrollTo({ x: offset, animated: false });
  }, [offset]);
  return (
    <View style={{ position: "absolute", top, left: space.gutter, right: space.gutter, height: minTarget }}>
      <GlassSurface />
      <ScrollView
        ref={scroll}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: space.xs, alignItems: "center" }}
        style={styles.clip}
      >
        {items.map((tab, index) => {
          const shown = tabs.describe(tab);
          const active = index === front;
          return (
            <View key={tabId(tab)} style={{ width, height: minTarget, flexDirection: "row", alignItems: "center" }}>
              {active ? (
                <>
                  <View style={[styles.selection, { backgroundColor: colors.ink }]} />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Close ${shown.title}`}
                    onPress={() => {
                      tap();
                      void tabs.close(tabId(tab));
                    }}
                    style={({ pressed }) => [styles.close, pressStyle({ pressed })]}
                  >
                    <View style={{ backgroundColor: colors.onInk, padding: space.xxs, borderRadius: radius.full, borderCurve: "continuous" }}>
                      <Icon icon={Cancel01Icon} size={12} tone="ink" strokeWidth={2.4} />
                    </View>
                  </Pressable>
                </>
              ) : index > 0 && index - 1 !== front ? (
                <View style={{ position: "absolute", height: 20, width: StyleSheet.hairlineWidth, backgroundColor: colors.lineStrong }} />
              ) : null}
              <TabTarget strip tabs={tabs} tab={tab} index={index} shown={shown} active={active}>
                <View style={{ height: minTarget, justifyContent: "center", paddingRight: space.lg, paddingLeft: active ? 0 : space.lg }}>
                  {active ? (
                    <Text numberOfLines={1} ellipsizeMode="middle" style={[styles.title, { color: colors.onInk, fontWeight: "600" }]}>
                      {shown.title}
                    </Text>
                  ) : (
                    <TabCaption shown={shown} active={false} />
                  )}
                </View>
              </TabTarget>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

function TabPreview({ where, shown }: { where: Where; shown: Description }) {
  const { colors } = useTheme();
  const { chat, detail, icon } = shown;
  const messages = chat && peekChatPage(`${where.hostId}|${where.projectPath}#${chat.id}`)?.messages;
  const prompt = messages?.findLast((message) => message.role === "user") ?? null;
  const reply = messages?.findLast((message) => message.role === "assistant" && message.id > (prompt?.id ?? 0))?.body;
  const question = prompt?.body || chat?.summary?.titleLine;
  if (!question)
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: space.md }}>
        <Icon icon={icon ?? BubbleChatIcon} size={24} tone="ink3" />
        <Text numberOfLines={3} style={[styles.title, { color: colors.ink2, textAlign: "center" }]}>
          {detail ?? shown.title}
        </Text>
      </View>
    );
  return (
    <>
      <View
        style={{
          alignSelf: "flex-end",
          marginLeft: space.lg,
          backgroundColor: colors.canvas,
          padding: space.md,
          borderRadius: radius.control,
          borderCurve: "continuous",
        }}
      >
        <Text numberOfLines={reply ? 4 : 6} style={[styles.preview, { color: colors.ink }]}>
          {question.slice(0, 320)}
        </Text>
      </View>
      {!!reply && (
        <Text numberOfLines={4} style={[styles.preview, { color: colors.ink2 }]}>
          {reply.slice(0, 240)}
        </Text>
      )}
    </>
  );
}

export function PhoneTabGrid({ tabs, where }: { tabs: WorkspaceTabs; where: Where }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", marginHorizontal: -space.sm, rowGap: space.xl }}>
      {tabs.set.tabs.map((tab, index) => {
        const shown = tabs.describe(tab);
        const active = tabId(tab) === tabs.front;
        return (
          <View key={tabId(tab)} style={{ width: "50%", paddingHorizontal: space.sm }}>
            <TabTarget tabs={tabs} tab={tab} index={index} shown={shown} active={active}>
              <View
                style={[
                  styles.previewCard,
                  { backgroundColor: colors.surface, borderColor: active ? colors.ink : colors.line, borderWidth: active ? 2 : StyleSheet.hairlineWidth },
                ]}
              >
                <TabPreview where={where} shown={shown} />
              </View>
              <View style={{ marginTop: space.sm }}>
                <TabCaption shown={shown} active={active} />
              </View>
            </TabTarget>
            <View style={[styles.close, { position: "absolute", right: space.sm, top: 0 }]}>
              <IconButton label={`Close ${shown.title}`} icon={Cancel01Icon} size={32} filled onPress={() => void tabs.close(tabId(tab))} />
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  close: { height: minTarget, width: minTarget, alignItems: "center", justifyContent: "center" },
  clip: { borderRadius: radius.full, borderCurve: "continuous", overflow: "hidden" },
  selection: { position: "absolute", left: 0, right: 0, top: space.xs, bottom: space.xs, borderRadius: radius.full, borderCurve: "continuous" },
  title: { flexShrink: 1, fontSize: type.footnote, lineHeight: lineHeight.footnote },
  preview: { fontSize: type.footnote, lineHeight: lineHeight.footnote, flexShrink: 1 },
  previewCard: {
    aspectRatio: 0.82,
    minHeight: 192,
    overflow: "hidden",
    borderRadius: radius.card,
    borderCurve: "continuous",
    padding: space.lg,
    paddingTop: minTarget,
    gap: space.md,
  },
});
