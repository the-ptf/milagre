import { useState } from "react";
import { Text, View } from "react-native";
import { insertPlaceholder, placeholderQuery } from "@milagre/shared/routine-prompt";
import { Field, ListRow } from "./ui";
import { lineHeight, minTarget, radius, space, type } from "./design-tokens";
import { useTheme } from "./theme";
import { SuggestionList } from "./prompt-suggestions";

type Selection = { start: number; end: number };

/**
 * A Routine's prompt. Typing `{{` lists the placeholders its trigger fills above the field, the way the composer lists
 * skills; a tap puts `{{name}}` in and the caret after it.
 */
export function PlaceholderField({
  value,
  onChangeText,
  placeholders,
  placeholder = "What the agent should do on each Run",
  popover = false,
}: {
  value: string;
  onChangeText: (value: string) => void;
  placeholders: { name: string; example: string }[];
  placeholder?: string;
  popover?: boolean;
}) {
  const { colors } = useTheme();
  const [selection, setSelection] = useState<Selection>({ start: value.length, end: value.length });
  const [focused, setFocused] = useState(false);
  const [fieldHeight, setFieldHeight] = useState(0);
  const [containerHeight, setContainerHeight] = useState(0);
  // The caret the field is asked to take after an insert; dropped again on the next edit or caret move.
  const [requested, setRequested] = useState<{ value: string; selection: Selection } | null>(null);
  const names = placeholders.map((item) => item.name);
  const query = focused && selection.start === selection.end ? placeholderQuery(value, selection.start, names) : null;
  const suggestions = query ? placeholders.filter((item) => query.matches.includes(item.name)) : [];
  const below = containerHeight - fieldHeight - space.xs;
  const showBelow = below >= minTarget;
  const listHeight = Math.min(suggestions.length * 52 + space.md, 180, showBelow ? below : Math.max(minTarget, fieldHeight - space.xxxl));
  const choose = (name: string) => {
    if (!query) return;
    const next = insertPlaceholder(value, query.start, selection.start, name);
    const caret = { start: next.caret, end: next.caret };
    setRequested({ value: next.text, selection: caret });
    setSelection(caret);
    onChangeText(next.text);
  };
  return (
    <View
      style={{ gap: space.sm, flexGrow: popover ? 1 : undefined }}
      onLayout={popover ? (event) => setContainerHeight(event.nativeEvent.layout.height) : undefined}
    >
      {!popover && suggestions.length ? (
        <View
          accessibilityLabel="Placeholders"
          style={{
            backgroundColor: colors.surface,
            borderRadius: radius.card,
            borderCurve: "continuous",
            borderWidth: 1,
            borderColor: colors.line,
            paddingHorizontal: 16,
          }}
        >
          {suggestions.slice(0, 6).map((item) => (
            <ListRow key={item.name} compact title={`{{${item.name}}}`} subtitle={item.example} onPress={() => choose(item.name)} />
          ))}
        </View>
      ) : null}
      <View
        onLayout={popover ? (event) => setFieldHeight(event.nativeEvent.layout.height) : undefined}
        style={{
          backgroundColor: colors.surface,
          borderRadius: radius.sheet,
          borderCurve: "continuous",
          borderWidth: 1,
          borderColor: focused ? colors.accent : colors.line,
          padding: 6,
        }}
      >
        <Field
          bare
          label="Prompt"
          hideLabel
          multiline
          autoCorrect
          spellCheck
          autoCapitalize="sentences"
          placeholder={placeholder}
          value={value}
          selection={requested?.value === value ? requested.selection : undefined}
          onChangeText={(text) => {
            setRequested(null);
            onChangeText(text);
          }}
          onSelectionChange={(event) => {
            setSelection(event.nativeEvent.selection);
            setRequested(null);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={{
            minHeight: 96,
            maxHeight: 220,
            fontSize: type.subheadline,
            lineHeight: lineHeight.subheadline,
            textAlignVertical: "top",
          }}
        />
      </View>
      {!popover && focused && !query && names.length ? (
        <Text style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1, paddingHorizontal: 4 }}>
          Type {"{{"} to add a placeholder.
        </Text>
      ) : null}
      {popover && fieldHeight > 0 && suggestions.length > 0 && (
        <SuggestionList
          label="Placeholders"
          items={suggestions.map((item) => ({ key: item.name, title: `{{${item.name}}}`, subtitle: item.example, onPress: () => choose(item.name) }))}
          menuKey={`${query?.start}:${suggestions.map((item) => item.name).join(",")}`}
          selected={-1}
          style={{
            position: "absolute",
            top: showBelow ? fieldHeight + space.xs : fieldHeight - listHeight,
            left: 0,
            right: 0,
            zIndex: 1,
            height: listHeight,
            backgroundColor: colors.surface,
            borderColor: colors.line,
            borderWidth: 1,
            borderRadius: radius.card,
            borderCurve: "continuous",
            boxShadow: colors.shadowOverlay,
          }}
        />
      )}
    </View>
  );
}
