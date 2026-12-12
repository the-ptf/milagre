import { useCallback, useRef } from "react";
import { View, type TextInputInstance } from "react-native";
import { useFocusEffect } from "expo-router";
import { Search01Icon } from "./icon-data";
import { space } from "./design-tokens";
import { Icon } from "./icons";
import { Field } from "./ui";

/** The Search tab's field on Android, in place of the toolbar's SearchView: the app's own rounded field, focused whenever the tab opens. */
export function AndroidSearchField({ query, onChange }: { query: string; onChange: (text: string) => void }) {
  const input = useRef<TextInputInstance>(null);
  useFocusEffect(
    useCallback(() => {
      const frame = requestAnimationFrame(() => input.current?.focus());
      return () => cancelAnimationFrame(frame);
    }, []),
  );
  return (
    <View style={{ paddingTop: space.md, paddingHorizontal: space.gutter, paddingBottom: space.sm }}>
      <Field
        ref={input}
        label="Search"
        hideLabel
        placeholder="Search"
        value={query}
        onChangeText={onChange}
        returnKeyType="search"
        leading={<Icon icon={Search01Icon} size={18} />}
      />
    </View>
  );
}
