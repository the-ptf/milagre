import { DoneRetention } from "./mac-settings-sections";
import { SnoozeSection } from "./snooze-settings-section";
import { DeviceNotesSetting } from "./device-notes-setting";
import { useContextSettings } from "./context-settings";
import { FOLLOW_UP_OPTIONS, type FollowUps } from "@milagre/shared/queued-messages";
import { Text, View } from "react-native";
import { CHAT_LIST_TITLE, type ChatList, type ToolCallDisplay } from "@milagre/shared/chat-display";
import { CHAT_ROW_FIELDS } from "@milagre/shared/chat-row";
import { useChatList, useTitleFirst, useExpandReasoning, useToolCallDisplay } from "./chat-display-setting";
import { saveChatRowShow, useChatRowShow } from "./chat-row-store";
import {
  ByProjectPreview,
  ChoiceCards,
  CompactToolsPreview,
  ExpandedReasoningPreview,
  FoldedReasoningPreview,
  FullToolsPreview,
  OneListPreview,
  SampleChatRow,
  TreePreview,
} from "./chat-display-choices";
import { PullDown, Toggle, useStyles } from "./ui";
import { Findable } from "./settings-find";
import { space } from "./design-tokens";

const ROW_FIELDS = CHAT_ROW_FIELDS.filter((field) => field.id !== "computer");

export function ChatDisplaySection() {
  const styles = useStyles();
  const [expandReasoning, setExpandReasoning] = useExpandReasoning();
  const [toolCallDisplay, setToolCallDisplay] = useToolCallDisplay();
  const [chatList, setChatList] = useChatList();
  const [titleFirst, setTitleFirst] = useTitleFirst();
  const rowShow = useChatRowShow();
  return (
    <View style={{ gap: space.md }}>
      <FollowUpSetting />
      <DeviceNotesSetting />
      <Text style={styles.section}>{CHAT_LIST_TITLE}</Text>
      <ChoiceCards<ChatList>
        label={CHAT_LIST_TITLE}
        value={chatList}
        onChange={setChatList}
        options={[
          { value: "list", title: "One list", description: "Newest first, Project on each row.", preview: <OneListPreview /> },
          { value: "grouped", title: "By Project", description: "A group per Project that folds.", preview: <ByProjectPreview /> },
          {
            value: "tree",
            title: "Tree",
            description: "Each Project with its Worktrees, each Link with its Projects.",
            preview: <TreePreview />,
          },
        ]}
      />
      {chatList === "list" && <Toggle title="Title first" selected={titleFirst} onPress={() => setTitleFirst(!titleFirst)} />}
      <Text style={[styles.section, { marginTop: space.xl }]}>Rows show</Text>
      <View style={[styles.card, { gap: 4 }]}>
        <SampleChatRow show={rowShow} />
        <View style={[styles.separator, { marginVertical: 8 }]} />
        {ROW_FIELDS.map((field) => (
          <Toggle
            key={field.id}
            title={field.label}
            selected={rowShow[field.id]}
            onPress={() => saveChatRowShow({ ...rowShow, [field.id]: !rowShow[field.id] })}
          />
        ))}
      </View>
      <Text style={[styles.section, { marginTop: space.xl }]}>Reasoning</Text>
      <ChoiceCards<"folded" | "expanded">
        label="Reasoning"
        value={expandReasoning ? "expanded" : "folded"}
        onChange={(value) => setExpandReasoning(value === "expanded")}
        options={[
          { value: "folded", title: "Folded", description: "Thinking stays in its row until you open it.", preview: <FoldedReasoningPreview /> },
          { value: "expanded", title: "Expanded", description: "Thinking shows open above each answer.", preview: <ExpandedReasoningPreview /> },
        ]}
      />
      <Text style={[styles.section, { marginTop: space.xl }]}>Tool calls</Text>
      <ChoiceCards<ToolCallDisplay>
        label="Tool calls"
        value={toolCallDisplay}
        onChange={setToolCallDisplay}
        options={[
          { value: "compact", title: "Compact", description: "One line per reply.", preview: <CompactToolsPreview /> },
          { value: "full", title: "Full detail", description: "Each call on its own row.", preview: <FullToolsPreview /> },
        ]}
      />
      <SnoozeSection />
      <DoneRetention />
    </View>
  );
}

function FollowUpSetting() {
  const styles = useStyles();
  const host = useContextSettings();
  const current = FOLLOW_UP_OPTIONS.find((option) => option.value === host.settings.followUps) ?? FOLLOW_UP_OPTIONS[0];
  const disabled = !host.ready || host.saving;
  return (
    <>
      <Text style={styles.section}>Messages during a turn</Text>
      <Findable title="While the agent works">
        <View style={[styles.card, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
          <Text style={[styles.text, { flex: 1 }]}>While the agent works</Text>
          <PullDown
            label="Messages during a turn"
            title="Messages during a turn"
            sections={[{ items: FOLLOW_UP_OPTIONS.map((option) => ({ id: option.value, title: option.label, checked: option.value === current.value })) }]}
            nativeTrigger={{ title: current.label, systemImage: "chevron.up.chevron.down", showIcon: false, maxWidth: 180, disabled }}
            onSelect={(value) => {
              if (value !== current.value && FOLLOW_UP_OPTIONS.some((option) => option.value === value)) void host.save({ followUps: value as FollowUps });
            }}
          >
            <Text style={styles.text}>{current.label}</Text>
          </PullDown>
        </View>
      </Findable>
      <Text style={styles.muted}>{current.description}</Text>
      {host.error ? (
        <Text accessibilityRole="alert" style={styles.muted}>
          {host.error}
        </Text>
      ) : null}
    </>
  );
}
