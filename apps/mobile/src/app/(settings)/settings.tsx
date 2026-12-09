import { useFleetSetting } from "../../fleet-setting";
import React, { useMemo, useState } from "react";
import { Alert, Linking, Platform, Pressable, Text, View } from "react-native";
import { Stack, router } from "expo-router";
import {
  Archive02Icon,
  ArrowRight01Icon,
  BookOpen01Icon,
  BubbleChatIcon,
  BrowserIcon,
  Cancel01Icon,
  ComputerIcon,
  Download04Icon,
  ChurchIcon,
  FolderTreeIcon,
  AiBrain01Icon,
  ChartColumnIcon,
  LaptopIcon,
  Mic01Icon,
  SmartphoneIcon,
  HelpCircleIcon,
  Notification01Icon,
  PaintBoardIcon,
  Plug01Icon,
  RepeatIcon,
  SecurityCheckIcon,
  UserCircleIcon,
  KeyboardIcon,
  Key01Icon,
  SwatchIcon,
} from "../../icon-data";
import { chatListLabel } from "@milagre/shared/chat-display";
import { PRIVACY_URL, SUPPORT_URL } from "@milagre/shared/site-links";
import { usePush } from "../../push";
import { updatePending, useAppUpdates } from "../../update-sheet";
import { Icon, type IconData } from "../../icons";
import { useSession } from "../../session";
import { ProjectIcon } from "../../project-icon";
import { useInternalBrowser } from "../../browser-setting";
import { useChatList } from "../../chat-display-setting";
import { useArchivedCount } from "../../all-computers";
import { useComputerStatus } from "../../use-computer-status";
import { useRoutines, useRoutinesAvailable } from "../../use-routines";
import { appVersionLine } from "../../app-version";
import { Group, Row } from "../../settings-list";
import { searchTrail } from "@milagre/shared/settings-search";
import { SETTINGS_PAGES, searchPhoneSettings, type SettingsRoute } from "../../settings-index";
import { useTheme } from "../../theme";
import { HeaderButton, PageScroll, pressStyle, useStyles } from "../../ui";
import { lineHeight, radius, space, type } from "../../design-tokens";

type SettingsPage = SettingsRoute;

const MODE_LABEL = { system: "System", light: "Light", dark: "Dark" } as const;

export default function SettingsScreen() {
  const [query, setQuery] = useState("");
  const open = (page: SettingsPage, find?: string) => {
    if (page === "routines") router.back();
    if (find) router.push({ pathname: `/${page}`, params: { find, findAt: String(Date.now()) } });
    else router.push(`/${page}`);
  };
  return (
    <>
      <Stack.Screen options={{ title: "Settings" }} />
      <Stack.Toolbar placement="right">
        {Platform.OS === "ios" ? (
          <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Close Settings" onPress={() => router.back()} />
        ) : (
          <Stack.Toolbar.View>
            <HeaderButton label="Close Settings" icon={Cancel01Icon} onPress={() => router.back()} />
          </Stack.Toolbar.View>
        )}
      </Stack.Toolbar>
      <Stack.SearchBar
        placeholder="Search settings"
        placement="stacked"
        autoCapitalize="none"
        hideWhenScrolling={false}
        obscureBackground={false}
        onChangeText={(event) => setQuery(event.nativeEvent.text)}
        onCancelButtonPress={() => setQuery("")}
      />
      <PageScroll>{query.trim() ? <SettingsResults query={query} onOpen={open} /> : <SettingsView onOpen={(page) => open(page)} />}</PageScroll>
    </>
  );
}

function Marked({ text, ranges, color }: { text: string; ranges: [number, number][]; color: string }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <Text key={start} style={{ fontWeight: "600", color }}>
        {text.slice(start, end)}
      </Text>,
    );
    at = end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

/**
 * What Settings search found: pages first when their name matches, then rows, each with the page and card it sits in.
 * A page of the connected computer's settings shows only with one connected, and Keybindings only on an iPad, as on the list.
 */
export function SettingsResults({ query, onOpen }: { query: string; onOpen: (page: SettingsPage, find?: string) => void }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const connected = Boolean(useSession().client);
  const [fleet] = useFleetSetting();
  const hits = useMemo(() => searchPhoneSettings(query, { fleet, connected, ipad: Platform.OS === "ios" && Platform.isPad }), [query, connected, fleet]);
  if (!hits.length) {
    return (
      <Text style={{ color: colors.ink2, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, textAlign: "center", marginTop: space.xxxl }}>
        No settings match “{query.trim()}”.
      </Text>
    );
  }
  return (
    <View style={[styles.card, { paddingVertical: 0, paddingHorizontal: 16, gap: 0 }]}>
      {hits.map(({ entry, ranges }, index) => {
        const trail = searchTrail(entry, SETTINGS_PAGES[entry.page].title);
        return (
          <View key={`${entry.row ? "row" : "page"}:${entry.page}:${entry.group ?? ""}:${entry.title}`}>
            {index > 0 && <View style={styles.separator} />}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={trail === entry.title ? entry.title : `${entry.title}. ${trail}`}
              onPress={() => onOpen(entry.page, entry.row ? entry.title : undefined)}
              style={({ pressed }) => [
                { flexDirection: "row", alignItems: "center", gap: space.lg, minHeight: 52, paddingVertical: space.md },
                pressStyle({ pressed, kind: "row" }),
              ]}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text numberOfLines={1} style={{ color: colors.ink2, fontSize: type.body, lineHeight: lineHeight.body }}>
                  <Marked text={entry.title} ranges={ranges} color={colors.ink} />
                </Text>
                {trail !== entry.title ? (
                  <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
                    {trail}
                  </Text>
                ) : null}
              </View>
              <Icon icon={ArrowRight01Icon} tone="ink3" size={16} />
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

function Tile({
  title,
  icon,
  value,
  dot,
  disabled = false,
  selected = false,
  onPress,
}: {
  title: string;
  icon: IconData;
  value?: string;
  dot?: string;
  disabled?: boolean;
  /** The page it opened shows beside it (the iPad sheet's sidebar). */
  selected?: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ? `${title}. ${value}` : title}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        { flex: 1, minHeight: 101, gap: 6, padding: 16 },
        selected && { backgroundColor: colors.hover2 },
        pressStyle({ pressed, disabled }),
      ]}
    >
      <Icon icon={icon} tone="ink" size={20} />
      <Text numberOfLines={1} style={{ color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "600" }}>
        {title}
      </Text>
      {value ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {dot ? <View style={{ width: 8, height: 8, borderRadius: radius.full, backgroundColor: dot }} /> : null}
          <Text numberOfLines={1} style={[styles.footnote, { flex: 1 }]}>
            {value}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function openSite(url: string) {
  void Linking.openURL(url).catch(() => Alert.alert("Could not open this page", `Visit ${url} in your browser.`));
}

const openProjectSettings = (path: string, name: string) => router.push({ pathname: "/project-settings", params: { path, name } });

export function SettingsView({
  onOpen,
  onOpenProject = openProjectSettings,
  selected,
}: {
  onOpen: (page: SettingsPage) => void;
  onOpenProject?: (path: string, name: string) => void;
  /** Beside the page it opened (the iPad sheet's sidebar): that page's row, or `project:<path>`, shows selected. */
  selected?: string;
}) {
  const { colors, settings: theme } = useTheme();
  const styles = useStyles();
  const push = usePush();
  const updates = useAppUpdates();
  const session = useSession();
  const [fleet] = useFleetSetting();
  const [internalBrowser] = useInternalBrowser();
  const [chatList] = useChatList();
  const archived = useArchivedCount();
  const client = session.client;
  const host = client ? session.hosts.find((saved) => saved.id === client.url) : undefined;
  const macName = host?.name || session.hostName || "Your computer";
  const projects = session.recent.filter((project) => !project.link);
  const updateOnTop = updatePending(updates.state) || updates.state.status === "restarting";
  const updateRow = <AppUpdateRow />;
  const reachability = useComputerStatus(session.hosts);
  const states = Object.values(reachability);
  const online = states.filter((state) => state === "online").length;
  const offline = states.filter((state) => state === "offline").length;
  const computersValue = !states.length
    ? "None paired"
    : online + offline === 0
      ? "Checking…"
      : online === 0
        ? "Offline"
        : offline === 0
          ? `${online} online`
          : `${online} online · ${offline} offline`;
  const routinesAvailable = useRoutinesAvailable(client);
  const routines = useRoutines(routinesAvailable ? client : null);
  const routinesOn = routines.routines.filter((routine) => routine.enabled).length;
  const routinesValue = !client ? "No computer connected" : !routinesAvailable ? "Update your computer" : routines.loading ? undefined : `${routinesOn} on`;
  return (
    <View style={{ gap: 24 }}>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Tile
          title="Computers"
          icon={ComputerIcon}
          value={computersValue}
          dot={online > 0 ? colors.green : colors.ink4}
          selected={selected === "computers"}
          onPress={() => onOpen("computers")}
        />
        <Tile title="Routines" icon={RepeatIcon} value={routinesValue} disabled={!routinesAvailable} onPress={() => onOpen("routines")} />
      </View>
      {fleet && (
        <Group>
          <Row title="Fleet" icon={ComputerIcon} selected={selected === "fleet"} onPress={() => onOpen("fleet")} />
        </Group>
      )}
      {updateOnTop ? <Group>{updateRow}</Group> : null}
      <Group title={Platform.OS === "ios" && Platform.isPad ? "On this iPad" : Platform.OS === "ios" ? "On this iPhone" : "On this device"}>
        <Row
          title="Appearance"
          icon={PaintBoardIcon}
          value={MODE_LABEL[theme.mode]}
          selected={selected === "appearance"}
          onPress={() => onOpen("appearance")}
        />
        <Row title="Chat" icon={BubbleChatIcon} value={chatListLabel(chatList)} selected={selected === "chat-display"} onPress={() => onOpen("chat-display")} />
        <Row title="Voice" icon={Mic01Icon} selected={selected === "voice"} onPress={() => onOpen("voice")} />
        <Row
          title="Notifications"
          icon={Notification01Icon}
          value={push.state ? (push.state.enabled ? "On" : "Off") : undefined}
          selected={selected === "notifications"}
          onPress={() => onOpen("notifications")}
        />
        <Row
          title="Browser"
          icon={BrowserIcon}
          value={internalBrowser ? "Milagre" : "Default browser"}
          selected={selected === "browser-settings"}
          onPress={() => onOpen("browser-settings")}
        />
        <Row
          title="Archived Chats"
          icon={Archive02Icon}
          value={archived === null ? undefined : String(archived)}
          selected={selected === "archived"}
          onPress={() => onOpen("archived")}
        />
        {/* The Mac's keybindings.json, which an iPad's hardware keyboard runs too. */}
        {client && Platform.OS === "ios" && Platform.isPad ? (
          <Row title="Keybindings" icon={KeyboardIcon} selected={selected === "keybindings"} onPress={() => onOpen("keybindings")} />
        ) : null}
      </Group>
      {client ? (
        <>
          <Group title={`Agents on ${macName}`}>
            <Row title="Models" icon={AiBrain01Icon} selected={selected === "models"} onPress={() => onOpen("models")} />
            <Row title="Accounts" icon={UserCircleIcon} selected={selected === "accounts"} onPress={() => onOpen("accounts")} />
            <Row title="Usage" icon={ChartColumnIcon} selected={selected === "usage"} onPress={() => onOpen("usage")} />
            <Row title="Skills" icon={BookOpen01Icon} selected={selected === "skills"} onPress={() => onOpen("skills")} />
            <Row title="Connectors" icon={Plug01Icon} selected={selected === "mcp"} onPress={() => onOpen("mcp")} />
            <Row title="Secrets" icon={Key01Icon} selected={selected === "secrets"} onPress={() => onOpen("secrets")} />
          </Group>
          <Group title={`Code on ${macName}`}>
            <Row title="Worktrees" icon={FolderTreeIcon} selected={selected === "worktrees"} onPress={() => onOpen("worktrees")} />
          </Group>
          <Group title={macName}>
            <Row title="Phone & sharing" icon={SmartphoneIcon} selected={selected === "phone-sharing"} onPress={() => onOpen("phone-sharing")} />
            <Row title="This computer" icon={LaptopIcon} selected={selected === "this-mac"} onPress={() => onOpen("this-mac")} />
          </Group>
        </>
      ) : null}
      {client && projects.length > 0 ? (
        <Group title="Projects">
          {projects.map((project) => (
            <Row
              key={project.path}
              title={project.name || project.path.split("/").findLast(Boolean) || project.path}
              leading={<ProjectIcon client={client} path={project.path} size={20} />}
              selected={selected === `project:${project.path}`}
              onPress={() => onOpenProject(project.path, project.name ?? "")}
            />
          ))}
        </Group>
      ) : null}
      <Group>
        <Row title="Church" icon={ChurchIcon} selected={selected === "experimental"} onPress={() => onOpen("experimental")} />
        <Row title="Design system" icon={SwatchIcon} selected={selected === "design-system"} onPress={() => onOpen("design-system")} />
        <Row title="Privacy policy" icon={SecurityCheckIcon} onPress={() => openSite(PRIVACY_URL)} />
        <Row title="Support" icon={HelpCircleIcon} onPress={() => openSite(SUPPORT_URL)} />
        {updateOnTop ? null : updateRow}
      </Group>
      <Text selectable style={[styles.footnote, { textAlign: "center", marginTop: -8 }]}>
        {appVersionLine()}
      </Text>
    </View>
  );
}

function AppUpdateRow() {
  const updates = useAppUpdates();
  const { colors } = useTheme();
  const status = updates.state.status;
  const update =
    status === "disabled"
      ? "Not available"
      : status === "checking"
        ? "Checking…"
        : status === "downloading"
          ? "Downloading…"
          : status === "ready"
            ? "Install & restart"
            : status === "up-to-date"
              ? "Up to date"
              : status === "restarting"
                ? "Restarting…"
                : status === "error" || status === "check-error"
                  ? "Could not check"
                  : "Check now";
  // Ready installs on the tap; anything else checks in place, the row saying how it went.
  return (
    <Row
      title="App update"
      icon={Download04Icon}
      subtitle={updates.state.error || undefined}
      subtitleLines={2}
      subtitleTone="redInk"
      value={update}
      badge={updatePending(updates.state) ? { label: "Update available", color: colors.green } : undefined}
      chevron={false}
      disabled={status === "disabled" || status === "restarting"}
      onPress={() => void (status === "ready" ? updates.install() : updates.checkHere())}
    />
  );
}
