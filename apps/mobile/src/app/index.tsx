import { useOutbox } from "../outbox";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, RefreshControl, View } from "react-native";
import { Stack, router, useFocusEffect } from "expo-router";
import { openChat } from "../tab-navigation";
import { Add01Icon, ComputerIcon, LaptopIcon, Settings01Icon } from "../icon-data";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSession, type HostLink } from "../session";
import { usePush } from "../push";
import { lanRoutes } from "../routes-native";
import type { SavedHost } from "../hosts-store";
import { forgetComputer, isDesktopComputer, pingComputer, renameComputer, type Reachability } from "../computer-actions";
import { Icon } from "../icons";
import { EmptyState, ErrorNotice, Group, HeaderButton, IconButton, ListRow, PageScroll, showActions, useStyles } from "../ui";
import { useTheme } from "../theme";
import { radius } from "../design-tokens";
import { presenceTone } from "@milagre/shared/chat-scopes";
import { UpdateSettingsBadge, updatePending, useAppUpdates } from "../update-sheet";
import type { FleetEmpty } from "../fleet-choices";
import { useFleetEmpty } from "../fleet-native";
import { OnboardingIntro } from "../onboarding-intro";
import { useFirstLaunchIntro } from "../onboarding-intro-seen";
import { PairWalkthrough } from "../pair-walkthrough";

const DEMO = process.env.EXPO_PUBLIC_DEMO === "1";

const FLEET_HIDDEN = { title: "No computers to show", body: "Computers your Fleet shares with this device appear here." };
const FLEET_EMPTY: Record<FleetEmpty, { title: string; body: string }> = {
  "not-sharing": {
    title: "No computer shares Projects yet",
    body: "Computers in your Fleet appear here once they share a Project. Update Milagre on them: it shares every Project by default.",
  },
  "no-computers": {
    title: "No computers in your Fleet yet",
    body: "Add a computer to your Fleet from its Settings › Fleet.",
  },
  "out-of-scope": {
    title: "No computers shared with this device",
    body: "Ask a Fleet admin to give this device access to a computer.",
  },
};

export default function ComputersScreen() {
  const updates = useAppUpdates();
  const updateAvailable = updatePending(updates.state);
  const { colors } = useTheme();
  const styles = useStyles();
  const session = useSession();
  const fleetEmpty = useFleetEmpty();
  const { loadHosts } = session;
  const push = usePush();
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState<Record<string, Reachability>>({});
  const outboxItems = useOutbox().items;
  const waitingFor = (hostId: string) => outboxItems.filter((item) => item.computerId === hostId && item.status !== "sent").length;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [, setRouteTick] = useState(0);
  const autoOpened = useRef(false);
  const checked = useRef(false);
  const { booted, hosts, lastLocation } = session;
  const autoHost = hosts.find((host) => host.id === lastLocation?.hostId) ?? (hosts.length === 1 ? hosts[0] : null);
  const check = useCallback(async (savedHosts: SavedHost[]) => {
    setStatus(Object.fromEntries(savedHosts.map((host) => [host.id, "checking"])));
    await Promise.all(
      savedHosts.map(async (host) => {
        const next = await pingComputer(host);
        setStatus((current) => ({ ...current, [host.id]: next }));
      }),
    );
  }, []);
  const load = useCallback(async () => {
    try {
      const saved = await loadHosts();
      setError("");
      void check(saved);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [loadHosts, check]);
  async function open(host: HostLink, resume = false) {
    setBusy(host.address);
    setError("");
    try {
      if ("id" in host && !DEMO) {
        await session.restoreHost(host as SavedHost, resume ? session.lastLocation : null, (chat) =>
          chat
            ? openChat({ pathname: "/chat", params: { id: String(chat.chatId), projectPath: chat.projectPath, hostId: chat.hostId } })
            : router.replace("/projects"),
        );
      } else if (await session.connect(host, !DEMO)) router.replace("/projects");
    } catch (e) {
      setError((e as Error).message);
      if (resume) {
        checked.current = true;
        void check(hosts);
      }
    } finally {
      setBusy("");
    }
  }
  useFocusEffect(
    useCallback(() => {
      if (!booted) return;
      const first = !checked.current;
      checked.current = true;
      if (first && (autoHost || DEMO)) return;
      void check(hosts);
    }, [booted, autoHost, hosts, check]),
  );
  useEffect(() => {
    const unsubscribe = session.hosts.map((host) => lanRoutes.subscribe(host.id, () => setRouteTick((tick) => tick + 1)));
    return () => unsubscribe.forEach((stop) => stop());
  }, [session.hosts]);
  useEffect(() => {
    if (autoOpened.current || !session.booted) return;
    const target =
      DEMO && process.env.EXPO_PUBLIC_DAEMON_URL && process.env.EXPO_PUBLIC_DAEMON_TOKEN
        ? { address: process.env.EXPO_PUBLIC_DAEMON_URL, token: process.env.EXPO_PUBLIC_DAEMON_TOKEN, name: "Demo host" }
        : !session.client
          ? autoHost
          : null;
    if (!target || !session.claimAutoOpen()) return;
    autoOpened.current = true;
    const version = session.navigationVersion();
    void Promise.resolve().then(() => (session.navigationVersion() === version ? open(target, true) : undefined));
  }, [autoHost, booted]); // eslint-disable-line react-hooks/exhaustive-deps -- only boot or its saved target can trigger the claimed launch
  function manage(host: SavedHost, action: string) {
    if (action === "rename") renameComputer(host, { onRenamed: load, onError: setError });
    if (action === "forget") forgetComputer(host, { session, push, onForgotten: load, onError: setError });
  }
  const dot = (state?: Reachability) => colors[presenceTone(state)];
  const label = (state?: Reachability) => (state === "online" ? "Online" : state === "offline" ? "Offline" : "Checking…");
  const unpaired = session.booted && session.hosts.length === 0 && session.fleet === "none" && !DEMO;
  const intro = useFirstLaunchIntro(unpaired);
  const fleetOnly = !unpaired && session.hosts.length === 0 && session.fleet === "member";
  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: unpaired ? "" : "Computers", headerShown: !intro.show, headerTransparent: unpaired }} />
      {!intro.show && (
        <>
          <Stack.Toolbar placement="right">
            {Platform.OS === "ios" ? (
              <Stack.Toolbar.Button
                icon="gearshape"
                accessibilityLabel={updateAvailable ? "Settings, update available" : "Settings"}
                onPress={() => router.push("/settings")}
              >
                {updateAvailable && <Stack.Toolbar.Badge style={{ backgroundColor: colors.green }} />}
              </Stack.Toolbar.Button>
            ) : (
              <Stack.Toolbar.View>
                <View>
                  <HeaderButton label="Settings" icon={Settings01Icon} onPress={() => router.push("/settings")} />
                  <UpdateSettingsBadge />
                </View>
              </Stack.Toolbar.View>
            )}
          </Stack.Toolbar>
          {Platform.OS === "ios" && !unpaired && (
            <Stack.Toolbar placement="bottom">
              <Stack.Toolbar.Spacer />
              <Stack.Toolbar.Button icon="plus" accessibilityLabel="Add computer" onPress={() => router.push("/add-computer")} />
            </Stack.Toolbar>
          )}
        </>
      )}
      {unpaired ? (
        <PairWalkthrough topInset={insets.top + 44}>{error ? <ErrorNotice message={error} /> : null}</PairWalkthrough>
      ) : fleetOnly ? (
        <View style={{ flex: 1, justifyContent: "center", padding: 16 }}>
          <EmptyState
            title={(fleetEmpty ? FLEET_EMPTY[fleetEmpty] : FLEET_HIDDEN).title}
            preview={{ icons: [ComputerIcon, LaptopIcon, ComputerIcon], tone: "ink3" }}
            action={{ title: "Open Fleet", icon: ComputerIcon, variant: "primary", onPress: () => router.push("/fleet") }}
          >
            {(fleetEmpty ? FLEET_EMPTY[fleetEmpty] : FLEET_HIDDEN).body}
          </EmptyState>
          {error ? <ErrorNotice message={error} /> : null}
        </View>
      ) : (
        <PageScroll
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void load().finally(() => setRefreshing(false));
              }}
            />
          }
        >
          {session.hosts.length > 0 ? (
            <Group inset={0}>
              {session.hosts.map((host) => (
                <ListRow
                  key={host.id}
                  onLongPress={() =>
                    showActions({
                      title: host.name,
                      actions: [
                        { id: "rename", title: "Rename" },
                        { id: "forget", title: "Forget", destructive: true },
                      ],
                      onSelect: (action) => manage(host, action),
                    })
                  }
                  title={host.name}
                  subtitle={`${label(status[host.id])} · ${
                    status[host.id] === "online" && lanRoutes.kind(host.id) === "lan"
                      ? "Local network"
                      : host.relay
                        ? host.relay.url.replace(/^wss:\/\//, "")
                        : host.address.replace(/^https?:\/\//, "")
                  }${waitingFor(host.id) ? ` · ${waitingFor(host.id)} waiting` : ""}`}
                  disabled={!!busy}
                  onPress={() => void open(host)}
                  leading={
                    <View
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: radius.control,
                        borderCurve: "continuous",
                        backgroundColor: colors.field,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Icon icon={isDesktopComputer(host.name) ? ComputerIcon : LaptopIcon} tone="ink" size={20} />
                      <View
                        style={{
                          position: "absolute",
                          right: -2,
                          bottom: -2,
                          width: 12,
                          height: 12,
                          borderRadius: radius.full,
                          backgroundColor: dot(status[host.id]),
                          borderWidth: 2,
                          borderColor: colors.surface,
                        }}
                      />
                    </View>
                  }
                />
              ))}
            </Group>
          ) : session.fleet === "checking" ? (
            <EmptyState icon={ComputerIcon} title="Finding your Fleet computers…" />
          ) : (
            <EmptyState icon={LaptopIcon} title="Pair your computer">
              Open Settings › Phone & sharing in Milagre on your computer, then scan its pairing code. Your Projects and Chats will appear here.
            </EmptyState>
          )}
          {error ? <ErrorNotice message={error} /> : null}
        </PageScroll>
      )}
      {Platform.OS !== "ios" && !unpaired && (
        <View style={{ alignItems: "flex-end", paddingHorizontal: 16, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 16) }}>
          <IconButton label="Add computer" icon={Add01Icon} filled size={48} onPress={() => router.push("/add-computer")} />
        </View>
      )}
      {intro.show && <OnboardingIntro onDone={intro.done} />}
    </View>
  );
}
