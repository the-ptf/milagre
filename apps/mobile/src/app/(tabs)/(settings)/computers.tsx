import { useFleetSetting } from "../../../fleet-setting";
import { useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { Stack, router } from "expo-router";
import { Add01Icon, ArrowRight01Icon, ComputerIcon, LaptopIcon, SmartPhone01Icon } from "../../../icon-data";
import { presenceTone } from "@milagre/shared/chat-scopes";
import { useSession } from "../../../session";
import { savedHosts } from "../../../hosts-native";
import { phoneName } from "../../../phone-name-native";
import { statusLine, isDesktopComputer } from "../../../computer-actions";
import { useComputerStatus, useRouteChanges } from "../../../use-computer-status";
import { Icon } from "../../../icons";
import { EmptyState, ErrorNotice, Group, ListRow, PageScroll, RowCheckbox, Segmented, pressStyle, useStyles } from "../../../ui";
import { useComputersView } from "../../../computer-map";
import { lineHeight, radius, type } from "../../../design-tokens";
import { useTheme } from "../../../theme";
import { FleetComputers, PairedMap } from "../../../fleet-computers";
import { ToolbarAction } from "../../../toolbar-action";

const add = () => router.push("/add-computer");

export default function ComputersScreen() {
  const [fleet] = useFleetSetting();
  return fleet ? <FleetComputers /> : <PairedComputers />;
}

function PairedComputers() {
  const styles = useStyles();
  const { colors } = useTheme();
  const session = useSession();
  const { hosts, loadHosts } = session;
  const reachability = useComputerStatus(hosts);
  useRouteChanges(hosts);
  const [error, setError] = useState("");
  const [view, setView] = useComputersView();
  const here = Platform.OS === "ios" ? (Platform.isPad ? "This iPad" : "This iPhone") : "This phone";
  return (
    <>
      <Stack.Screen options={{ title: "Computers" }} />
      <ToolbarAction label="Add computer" symbol="plus" icon={Add01Icon} onPress={add} />
      <PageScroll>
        {hosts.length > 0 && (
          <Segmented
            label="Show computers as"
            value={view}
            options={[
              { value: "map", title: "Map" },
              { value: "list", title: "List" },
            ]}
            onChange={(next) => setView(next === "list" ? "list" : "map")}
          />
        )}
        {hosts.length > 0 && view === "map" ? (
          <PairedMap hosts={hosts} hub={here} />
        ) : hosts.length > 0 ? (
          <View style={[styles.card, { paddingVertical: 0, paddingHorizontal: 0, gap: 0 }]}>
            {hosts.map((host, index) => {
              const state = reachability[host.id] ?? "checking";
              const shown = !host.hidden;
              return (
                <View key={host.id}>
                  {index > 0 && <View style={styles.separator} />}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${host.name}. ${statusLine(host, state)}`}
                    onPress={() => router.push({ pathname: "/computer", params: { id: host.id } })}
                    style={({ pressed }) => [
                      { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight: 56 },
                      pressStyle({ pressed, kind: "row" }),
                    ]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <View style={{ width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors[presenceTone(state)] }} />
                        <Icon icon={isDesktopComputer(host.name) ? ComputerIcon : LaptopIcon} tone="ink2" size={16} />
                        <Text
                          numberOfLines={1}
                          style={{ flexShrink: 1, color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "600" }}
                        >
                          {host.name}
                        </Text>
                      </View>
                      <Text numberOfLines={1} style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
                        {statusLine(host, state)}
                      </Text>
                    </View>
                    <RowCheckbox
                      label={`Show ${host.name} Chats`}
                      selected={shown}
                      onPress={() =>
                        void savedHosts
                          .setHidden(host.id, shown)
                          .then(() => loadHosts())
                          .then(
                            () => setError(""),
                            (e: Error) => setError(e.message),
                          )
                      }
                    />
                    <Icon icon={ArrowRight01Icon} tone="ink3" size={16} />
                  </Pressable>
                </View>
              );
            })}
          </View>
        ) : (
          <EmptyState icon={ComputerIcon} title="No computers paired">
            Open Settings → Phone & sharing in Milagre on your computer, then scan its pairing code with +.
          </EmptyState>
        )}
        {error ? <ErrorNotice message={error} /> : null}
        <Group title={here}>
          <ListRow title="Name on computers" icon={SmartPhone01Icon} value={phoneName || undefined} chevron={false} />
        </Group>
      </PageScroll>
    </>
  );
}
