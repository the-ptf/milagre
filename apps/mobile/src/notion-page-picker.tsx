import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useNotionPages, type NotionPage } from "@milagre/shared/use-notion-pages";
import type { Client } from "./client";
import { useTheme } from "./theme";

export function NotionPagePicker({
  client,
  scope,
  chat,
  provider,
  pick,
}: {
  client: Client;
  scope: string;
  chat?: number;
  provider: string;
  pick: (page: NotionPage) => void;
}) {
  const { colors } = useTheme();
  const menu = useNotionPages((query) => client.call<NotionPage[]>("notion:pages", [scope, chat ?? null, provider, query]));
  const label = { color: colors.ink2 };
  return (
    <View style={{ gap: 4 }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: menu.open }} onPress={menu.toggle}>
        <Text style={label}>Link Notion page</Text>
      </Pressable>
      {menu.open && (
        <>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <TextInput
              autoFocus
              accessibilityLabel="Notion page title"
              placeholder="Page title"
              placeholderTextColor={colors.ink3}
              style={{ flex: 1, color: colors.ink }}
              maxLength={256}
              value={menu.query}
              onChangeText={menu.change}
              onSubmitEditing={menu.submit}
              returnKeyType="search"
            />
            <Pressable accessibilityRole="button" disabled={!menu.query.trim()} onPress={menu.submit}>
              <Text style={label}>Search</Text>
            </Pressable>
          </View>
          {!!menu.status && (
            <Text accessibilityLiveRegion="polite" style={label}>
              {menu.status}
            </Text>
          )}
          <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 160 }}>
            {menu.pages.map((page) => (
              <Pressable
                accessibilityRole="button"
                key={page.url}
                onPress={() => {
                  pick(page);
                  menu.toggle();
                }}
              >
                <Text style={label}>{page.title}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </>
      )}
    </View>
  );
}
