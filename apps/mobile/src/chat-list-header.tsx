import { useEffect, useRef, type Ref } from "react";
import { Linking, Text, TextInput, View, type TextInputInstance } from "react-native";
import { insertDictation, NOTICE_SECONDS } from "@milagre/shared/voice-dictation";
import { ArrowDown01Icon, FilterIcon, MoreHorizontalIcon, PencilEdit02Icon, Search01Icon, Settings01Icon } from "./icon-data";
import { Icon } from "./icons";
import { lineHeight, radius, space, type } from "./design-tokens";
import { HeaderAction, HeaderActionGroup } from "./primitives/header-action-group";
import type { MenuSection } from "./primitives/menu";
import { useTheme } from "./theme";
import { GlassIconButton, PillButton, PullDown } from "./ui";
import { UpdateSettingsBadge } from "./update-sheet";
import { useVoiceDictation } from "./voice-dictation-hook";
import { DictationCapsule, MIC_SIZE, VoiceMicButton } from "./voice-mic-button";
import { DictationNotice } from "./dictation-notice";

const FIELD_HEIGHT = 44;

/** The Chats list's title: a pull-down with what the list shows, what its rows show, and adding or linking Projects. */
export function ChatListTitle({
  title,
  sections,
  onSelect,
  size = "title2",
}: {
  title: string;
  sections: MenuSection[];
  onSelect: (id: string) => void;
  size?: "title2" | "body";
}) {
  const { colors } = useTheme();
  return (
    <PullDown label={`${title}, filters and more`} title={title} sections={sections} onSelect={onSelect}>
      <View accessibilityRole="header" style={{ flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: FIELD_HEIGHT }}>
        <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.ink, fontSize: type[size], lineHeight: lineHeight[size], fontWeight: "600" }}>
          {title}
        </Text>
        <Icon icon={ArrowDown01Icon} tone="ink2" size={size === "body" ? 16 : 20} />
      </View>
    </PullDown>
  );
}

export function SearchButton({ onPress }: { onPress: () => void }) {
  return <GlassIconButton label="Search" systemImage="magnifyingglass" icon={Search01Icon} onPress={onPress} />;
}

/** The search field Search opens under the header: it filters the list as you type, and Cancel clears and closes it. */
export function ChatListSearchField({
  query,
  onQuery,
  onCancel,
  inputRef,
  visible = true,
}: {
  query: string;
  onQuery: (query: string) => void;
  onCancel: () => void;
  inputRef?: Ref<TextInputInstance>;
  visible?: boolean;
}) {
  const { colors } = useTheme();
  const caret = useRef<{ start: number; end: number } | null>(null);
  const latest = useRef(query);
  useEffect(() => {
    latest.current = query;
  });
  const dictation = useVoiceDictation((text, anchor) => {
    const edit = insertDictation(latest.current, anchor.selection, text);
    if (edit) onQuery(edit.value);
  });
  const { cancel, dismiss, error: dictationError } = dictation;
  useEffect(() => {
    if (!visible) cancel();
  }, [visible, cancel]);
  useEffect(() => {
    if (!dictationError || dictationError.kind === "permission") return;
    const timer = setTimeout(dismiss, NOTICE_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [dictationError, dismiss]);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
      <View
        style={{
          flex: 1,
          minHeight: FIELD_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          gap: space.md,
          paddingLeft: space.lg,
          borderRadius: radius.full,
          borderCurve: "continuous",
          backgroundColor: colors.field,
        }}
      >
        <Icon icon={Search01Icon} tone="ink3" size={18} />
        <TextInput
          ref={inputRef}
          autoFocus
          accessibilityLabel="Search Chats, messages and Projects"
          placeholder="Search"
          placeholderTextColor={colors.ink3}
          selectionColor={colors.accent}
          value={query}
          onChangeText={onQuery}
          onSelectionChange={(event) => {
            caret.current = event.nativeEvent.selection;
          }}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="while-editing"
          style={{ flex: 1, color: colors.ink, fontSize: type.body, paddingVertical: 0, height: FIELD_HEIGHT }}
        />
        {dictation.available ? (
          <View>
            {dictation.partial.text || dictation.phase === "preparing" ? (
              <View
                style={{
                  position: "absolute",
                  right: 0,
                  top: MIC_SIZE + 8,
                  width: 260,
                  padding: 12,
                  borderRadius: radius.card,
                  borderCurve: "continuous",
                  backgroundColor: colors.surface,
                  boxShadow: colors.shadowRaised,
                }}
              >
                <Text
                  accessibilityLabel={dictation.phase === "preparing" ? "Preparing the microphone" : `Dictation preview: ${dictation.partial.text}`}
                  numberOfLines={3}
                  style={{ color: colors.ink2, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}
                >
                  {dictation.partial.text || "Preparing the microphone…"}
                </Text>
              </View>
            ) : null}
            {dictationError ? (
              <DictationNotice
                error={dictationError}
                micSize={MIC_SIZE}
                onDismiss={dismiss}
                onOpenSettings={() => {
                  dismiss();
                  void Linking.openSettings();
                }}
              />
            ) : null}
            {dictation.phase === "idle" ? (
              <VoiceMicButton
                onPress={() => {
                  const end = query.length;
                  void dictation.start({ draft: query, selection: caret.current ?? { start: end, end } });
                }}
              />
            ) : (
              <DictationCapsule
                phase={dictation.phase}
                level={dictation.level}
                download={dictation.download}
                onDiscard={() => void dictation.cancel()}
                onStop={() => void dictation.stop()}
              />
            )}
          </View>
        ) : null}
      </View>
      <PillButton title="Cancel" variant="plain" muted onPress={onCancel} />
    </View>
  );
}

function RailMenu({ label, icon, sections, onSelect }: { label: string; icon: typeof FilterIcon; sections: MenuSection[]; onSelect: (id: string) => void }) {
  return (
    <PullDown label={label} title={label} sections={sections} onSelect={onSelect}>
      <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
        <Icon icon={icon} tone="ink" size={20} />
      </View>
    </PullDown>
  );
}

/** The Chats list's actions down an iPhone Duo's side rail, which has no room for the bar at the list's bottom. */
export function ChatListRail({
  onSearch,
  onNewChat,
  filters,
  onSettings,
  more,
}: {
  onSearch: () => void;
  onNewChat: () => void;
  filters: { sections: MenuSection[]; onSelect: (id: string) => void; active: boolean };
  onSettings: () => void;
  more: { sections: MenuSection[]; onSelect: (id: string) => void };
}) {
  return (
    <>
      <HeaderActionGroup>
        <HeaderAction label="Search" icon={Search01Icon} onPress={onSearch} />
        <HeaderAction label="New Chat" icon={PencilEdit02Icon} onPress={onNewChat} />
      </HeaderActionGroup>
      <HeaderActionGroup>
        <RailMenu label={filters.active ? "Filters, on" : "Filters"} icon={FilterIcon} sections={filters.sections} onSelect={filters.onSelect} />
        <View>
          <HeaderAction label="Settings" icon={Settings01Icon} onPress={onSettings} />
          <UpdateSettingsBadge />
        </View>
        <RailMenu label="More" icon={MoreHorizontalIcon} sections={more.sections} onSelect={more.onSelect} />
      </HeaderActionGroup>
    </>
  );
}
