import { useEffect, useRef, useState } from "react";
import { FlatList, Platform, RefreshControl, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Stack, router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { GitBranchIcon, Search01Icon } from "../icon-data";
import { EdgeFade } from "../bottom-fade";
import { currentChoice, type ChoiceItem } from "../choice-store";
import { Icon } from "../icons";
import { CheckRow, Chip, EmptyState, Field, InlineError, SectionLabel, SheetHeader, useStyles } from "../ui";
import { useTheme } from "../theme";

const SHEET_HEADER_HEIGHT = 76;
const NATIVE_SEARCH = Platform.OS === "ios";

function ChoiceSeparator() {
  const { colors } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: 32 }} />;
}

/** Long choice lists use a native sheet with the system search toolbar. */
export default function ChoiceSheet() {
  const { colors } = useTheme();
  const styles = useStyles();
  const [entry] = useState(currentChoice);
  const [query, setQuery] = useState("");
  const [allItems, setAllItems] = useState(() => entry?.items ?? []);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const [tab, setTab] = useState(() => entry?.tab);
  const [switching, setSwitching] = useState(false);
  const chosen = useRef<string | null>(null);
  const closing = useRef(false);
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const remote = entry?.search;
  const [found, setFound] = useState<{ query: string; items: ChoiceItem[] } | null>(null);
  useEffect(() => {
    const text = query.trim();
    if (!remote || !text) return;
    let live = true;
    const timer = setTimeout(() => {
      remote(text).then(
        (list) => {
          if (!live) return;
          setFound({ query: text, items: list });
          setRefreshError("");
        },
        (error: unknown) => {
          if (!live) return;
          setFound({ query: text, items: [] });
          setRefreshError(error instanceof Error ? error.message : String(error));
        },
      );
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [remote, query]);
  useEffect(() => {
    if (!entry) {
      router.back();
      return;
    }
    return () => entry.choose(chosen.current);
  }, [entry]);
  if (!entry) return null;
  const compact = entry.presentation === "compact";
  const search = query.trim().toLowerCase();
  const load = entry.load;
  const remoteSearch = remote && search ? query.trim() : "";
  const searching = !!remoteSearch && found?.query !== remoteSearch;
  const items = switching
    ? []
    : remoteSearch
      ? found?.query === remoteSearch
        ? found.items
        : []
      : allItems.filter((item) => `${item.title}\n${item.keywords ?? ""}`.toLowerCase().includes(search));
  const tabs = entry.tabs && entry.tabs.length > 1 ? entry.tabs : null;
  async function reload(next: string | undefined, fresh: boolean) {
    if (!load) return;
    if (fresh) setRefreshing(true);
    else setSwitching(true);
    try {
      const loaded = await load(next, fresh);
      setAllItems(loaded);
      setRefreshError("");
    } catch (error) {
      setRefreshError(error instanceof Error ? error.message : String(error));
      if (!fresh) setAllItems([]);
    } finally {
      setRefreshing(false);
      setSwitching(false);
    }
  }
  function chooseTab(next: string) {
    if (next === tab) return;
    setTab(next);
    void reload(next, false);
  }
  const close = (id: string | null) => {
    if (closing.current) return;
    closing.current = true;
    chosen.current = id;
    router.back();
  };
  return (
    <>
      {!NATIVE_SEARCH && (
        <View style={{ paddingHorizontal: 16, paddingBottom: 4 }}>
          <SheetHeader title={entry.title} style={{ paddingHorizontal: 0, paddingTop: 4 }} />
          <Field
            label={entry.placeholder}
            hideLabel
            placeholder={entry.placeholder}
            value={query}
            onChangeText={setQuery}
            leading={<Icon icon={Search01Icon} size={18} />}
            returnKeyType="search"
          />
        </View>
      )}
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        style={
          NATIVE_SEARCH
            ? styles.screen
            : [styles.screen, { flex: undefined, flexGrow: 0, maxHeight: window.height * 0.85 - insets.top - SHEET_HEADER_HEIGHT * 2 }]
        }
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={load ? <RefreshControl refreshing={refreshing} onRefresh={() => void reload(tab, true)} tintColor={colors.ink3} /> : undefined}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16) }}
        ListHeaderComponent={
          !compact || tabs || load || remote || refreshError ? (
            <View style={{ paddingTop: 16, paddingBottom: 12, gap: 12 }}>
              {tabs && (
                <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {tabs.map((item) => (
                    <Chip key={item.id} label={item.label} selected={item.id === tab} onPress={() => chooseTab(item.id)} />
                  ))}
                </View>
              )}
              {switching || searching || load ? (
                <Text style={styles.caption}>
                  {switching ? "Loading…" : searching ? "Searching…" : `${items.length} ${items.length === 1 ? "result" : "results"}`}
                  {load ? " · Pull to refresh" : ""}
                </Text>
              ) : null}
              <InlineError message={refreshError} />
            </View>
          ) : undefined
        }
        ItemSeparatorComponent={ChoiceSeparator}
        ListEmptyComponent={switching || searching ? undefined : <EmptyState title={entry.emptyLabel} />}
        renderItem={({ item, index }) => {
          const row = (
            <CheckRow
              title={item.title}
              titleLines={0}
              subtitle={item.subtitle}
              subtitleLines={1}
              checked={!!item.checked}
              disabled={item.disabled}
              onPress={() => close(item.id)}
              leading={item.leading ?? entry.leading ?? <Icon icon={entry.icon ?? GitBranchIcon} tone="ink3" size={20} />}
            />
          );
          if (!item.section || item.section === items[index - 1]?.section) return row;
          return (
            <View>
              <SectionLabel flush style={{ paddingTop: index ? 16 : 0, paddingBottom: 4 }}>
                {item.section}
              </SectionLabel>
              {row}
            </View>
          );
        }}
      />
      {/* Rows blur and fade under the transparent title bar, as in the Chat: the sheet doesn't get iOS's soft scroll edge. */}
      {NATIVE_SEARCH && !compact && <EdgeFade edge="top" height={SHEET_HEADER_HEIGHT} />}
      {NATIVE_SEARCH && <Stack.Title>{entry.title}</Stack.Title>}
      {NATIVE_SEARCH && (
        <Stack.SearchBar
          placeholder={entry.placeholder}
          placement={compact ? "stacked" : "integrated"}
          allowToolbarIntegration={!compact}
          autoCapitalize="none"
          hideWhenScrolling={false}
          hideNavigationBar={false}
          obscureBackground={false}
          onChangeText={(event) => setQuery(event.nativeEvent.text)}
          onCancelButtonPress={() => setQuery("")}
        />
      )}
      {NATIVE_SEARCH && !compact && (
        <Stack.Toolbar placement="bottom">
          <Stack.Toolbar.SearchBarSlot />
        </Stack.Toolbar>
      )}
    </>
  );
}
