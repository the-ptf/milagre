import { Alert, Linking, Platform, Pressable, Text, View } from "react-native";
import { Stack, router } from "expo-router";
import {
  Archive02Icon,
  Bug01Icon,
  BookOpen01Icon,
  BubbleChatIcon,
  BrowserIcon,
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
} from "../../../icon-data";
import { chatListLabel } from "@milagre/shared/chat-display";
import { PRIVACY_URL, SUPPORT_URL } from "@milagre/shared/site-links";
import { REPORT_BUG_PROMPT } from "@milagre/shared/bug-report";
import { UI_COPY } from "@milagre/shared/model-copy";
import { openHomeChat } from "../../../home-chat";
import type { Client } from "../../../client";
import { usePush } from "../../../push";
import { updatePending, useAppUpdates } from "../../../update-sheet";
import { Icon, type IconData } from "../../../icons";
import { useSession } from "../../../session";
import { ProjectIcon } from "../../../project-icon";
import { useInternalBrowser } from "../../../browser-setting";
import { useChatList } from "../../../chat-display-setting";
import { useArchivedCount } from "../../../all-computers";
import { useComputerStatus } from "../../../use-computer-status";
import { useRoutines, useRoutinesAvailable } from "../../../use-routines";
import { appVersionLine } from "../../../app-version";
import { Group, Row } from "../../../settings-list";
import { type SettingsRoute } from "../../../settings-index";
import { useTheme } from "../../../theme";
import { PageScroll, pressStyle, useStyles } from "../../../ui";
import { lineHeight, radius, type } from "../../../design-tokens";

type SettingsPage = SettingsRoute;

const MODE_LABEL = { system: "System", light: "Light", dark: "Dark" } as const;

export default function SettingsScreen() {
  const open = (page: SettingsPage) => {
    if (page === "routines") router.navigate("/routines");
    else router.push(`/${page}`);
  };
  return (
    <>
      <Stack.Screen options={{ title: "Settings" }} />
      <PageScroll>
        <SettingsView onOpen={open} />
      </PageScroll>
    </>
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

function reportBug(client: Client) {
  openHomeChat(client, REPORT_BUG_PROMPT).catch((cause: unknown) =>
    Alert.alert("Could not start a Chat", cause instanceof Error ? cause.message : String(cause)),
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
        {client ? <Row title={UI_COPY.reportMilagreBug} icon={Bug01Icon} onPress={() => void reportBug(client)} /> : null}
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
