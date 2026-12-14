import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { tabId, type OpenTab } from "@milagre/shared/workspace-tabs";
import { peekChatPage } from "./chat-pages";
import { lineHeight, minTarget, radius, space, type } from "./design-tokens";
import { BubbleChatIcon, Cancel01Icon, CornerDownRightIcon } from "./icon-data";
import { Icon, ProviderLogo } from "./icons";
import { ChatMarkIcon } from "./status-indicators";
import { useTheme } from "./theme";
import { IconButton, PullDown, tap } from "./ui";
import type { Where, WorkspaceTabs } from "./workspace-tabs-panel";

type Description = ReturnType<WorkspaceTabs["describe"]>;
type Item = { tabs: WorkspaceTabs; tab: OpenTab; index: number; shown: Description; active: boolean };

function TabTarget({ tabs, tab, index, shown, active, children }: Item & { children: ReactNode }) {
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

export function PhoneTabGrid({ tabs, where, changesSelected }: { tabs: WorkspaceTabs; where: Where; changesSelected?: boolean }) {
  const { colors } = useTheme();
  const front = changesSelected && tabs.set.tabs.some((tab) => tab.kind === "diff") ? "diff" : tabs.front;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", marginHorizontal: -space.sm, rowGap: space.xl }}>
      {tabs.set.tabs.map((tab, index) => {
        const shown = tabs.describe(tab);
        const active = tabId(tab) === front;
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
