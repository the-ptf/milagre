import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState, Pressable, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets, type EdgeInsets } from "react-native-safe-area-context";
import { DomWebView, type DomWebViewRef } from "@expo/dom-webview";
import * as Clipboard from "expo-clipboard";
import { File, Paths } from "expo-file-system";
import {
  AndroidIcon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  Cancel01Icon,
  MaximizeScreenIcon,
  SmartphoneIcon,
  SmartWatch01Icon,
  Tablet01Icon,
  Tv01Icon,
  VrGlassesIcon,
} from "./icon-data";
import {
  isCabledIPhone,
  SIMLOCK_DEVICE_PREFIX,
  simulatorKind,
  simulatorRuntimeLabel,
  type SimlockLease,
  type SimlockModel,
  type SimulatorDevice,
  type SimulatorFrame,
  type SimulatorKind,
  type SimulatorList,
} from "@milagre/shared/simulator";
import {
  createSimulatorBridge,
  createSimulatorReceiverHtml,
  SIMULATOR_CONNECTION_LABELS,
  type SimulatorConnection,
  type SimulatorConnectionState,
} from "@milagre/shared/simulator-receiver";
import type { Client } from "./client";
import { useSession } from "./session";
import { lineHeight, radius, type } from "./design-tokens";
import { DISABLED_OPACITY } from "./primitives/press-style";
import { Icon } from "./icons";
import { useTheme } from "./theme";
import { StatusPill } from "./status-pill";
import { CircleButton, ErrorNotice, PageScroll, PillButton, pressStyle, SheetHeader, useStyles } from "./ui";
import { usePanelTabs } from "./panel-tabs";
import { HandheldControls, HandheldStage, useHandheldMode } from "./simulator-handheld";
import { RailNavButton, useRailItems } from "./side-rail";
import { RAIL_NAVIGATION } from "./rail-store";
import { HeaderAction, HeaderActionGroup } from "./primitives/header-action-group";

const KIND_ICONS: Record<SimulatorKind, typeof SmartphoneIcon> = {
  iPhone: SmartphoneIcon,
  iPad: Tablet01Icon,
  Watch: SmartWatch01Icon,
  TV: Tv01Icon,
  Vision: VrGlassesIcon,
  Android: AndroidIcon,
};

function useSimulators(client: Client | null, chatId?: string, attachedOnly = false) {
  const [list, setList] = useState<SimulatorList | null>(null);
  const revision = useRef(0);
  const updateList: typeof setList = useCallback((value) => {
    revision.current++;
    setList(value);
  }, []);
  useFocusEffect(
    useCallback(() => {
      if (!client || !chatId) return;
      let disposed = false,
        busy = false;
      setList(null);
      const refresh = async () => {
        if (AppState.currentState !== "active" || disposed || busy) return;
        busy = true;
        const started = revision.current;
        try {
          const value = await client.call<SimulatorList>("simulator:list", [{ chatId, attachedOnly }]);
          if (value.chatId !== chatId) throw new Error("Update Milagre on this computer to attach simulators to Chats.");
          if (!disposed && started === revision.current) setList(value);
        } catch (error) {
          if (!disposed && started === revision.current)
            setList({ devices: [], supported: true, error: error instanceof Error ? error.message : "Could not list simulators." });
        } finally {
          busy = false;
        }
      };

      void refresh();
      const timer = setInterval(refresh, 5000);
      const subscription = AppState.addEventListener("change", () => {
        void refresh();
      });
      return () => {
        disposed = true;
        clearInterval(timer);
        subscription.remove();
      };
    }, [client, chatId, attachedOnly]),
  );
  return { list, setList: updateList };
}

export function SimulatorChip({ chatId }: { chatId: string }) {
  const { client } = useSession();
  const { list } = useSimulators(client, chatId, true);
  const openTab = usePanelTabs();
  const attachedCount = list?.attached?.length ?? 0;
  if (!client || !chatId || list?.supported === false || !attachedCount) return null;
  return (
    <StatusPill
      label="Simulators"
      count={attachedCount}
      icon={SmartphoneIcon}
      accessibilityLabel={`Simulators, ${attachedCount} attached to this Chat`}
      // On an iPad the viewer docks beside the Chat; on a phone it is a page of its own.
      onPress={() =>
        openTab
          ? openTab({ kind: "simulator", target: { hostId: client.url, chatId } })
          : router.push({ pathname: "/simulator-sheet", params: { hostId: client.url, chatId } })
      }
    />
  );
}

const goBack = () => router.back();
const noop = () => {};

/** The viewer: a page of its own on a phone, a tab of the right panel on an iPad, which `onClose` closes. */
function connectionStateOf(reachable: boolean, paused: boolean, connection: SimulatorConnection | null, deviceId?: string): SimulatorConnection["state"] {
  if (!reachable) return "error";
  if (paused) return "paused";
  return connection && connection.deviceId === deviceId ? connection.state : "connecting";
}
export function SimulatorSheet({ hostId, chatId, onClose = goBack }: { hostId?: string; chatId?: string; onClose?: () => void }) {
  const { colors } = useTheme();
  // In the iPad's right panel the viewer takes the panel's surface, so it runs on from the tab row with no seam.
  const docked = onClose !== goBack;
  const background = docked ? colors.surface : colors.page;
  const styles = useStyles();
  const { client } = useSession();
  const insets = useSafeAreaInsets();
  const source = client && chatId && (!hostId || hostId === client.url) ? client : null;
  const { list, setList } = useSimulators(source, chatId);
  const [attaching, setAttaching] = useState(false),
    [busy, setBusy] = useState(false);
  const [chosen, setSelected] = useState<SimulatorDevice | null>(null);
  const [connection, setConnection] = useState<SimulatorConnection | null>(null);
  const [choosing, setChoosing] = useState(false);
  const selected = attaching
    ? null
    : ((chosen && list?.devices.find((d) => d.id === chosen.id)) ?? (!choosing && list?.devices.length === 1 ? list.devices[0] : null));
  const [paused, setPaused] = useState(AppState.currentState === "background");
  const connectionState = connectionStateOf(!!source, paused, connection, selected?.id);
  const mode = useHandheldMode(selected?.id, !paused, docked);
  const [revision, setRevision] = useState(0);
  const pausedRef = useRef(paused);
  const pause = useCallback(() => {
    pausedRef.current = true;
    setPaused(true);
  }, []);
  const resume = useCallback(() => {
    if (!pausedRef.current) return;
    pausedRef.current = false;
    setConnection(null);
    setRevision((value) => value + 1);
    setPaused(false);
  }, []);
  useFocusEffect(
    useCallback(() => {
      if (AppState.currentState === "active") resume();
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "background") pause();
        else if (state === "active") resume();
      });
      return () => {
        subscription.remove();
        pause();
      };
    }, [pause, resume]),
  );
  const [pool, setPool] = useState<{ models: SimlockModel[]; error?: string } | null>(null);
  const [leasing, setLeasing] = useState(false);
  useEffect(() => {
    if (!attaching || !source) return;
    let live = true;
    void (async () => {
      let settings: { enabled: boolean } | null;
      try {
        settings = await source.call<{ enabled: boolean }>("simlock:settings:read", []);
      } catch {
        settings = null;
      }
      if (!settings?.enabled) return live && setPool(null);
      try {
        const { models } = await source.call<{ models: SimlockModel[] }>("simlock:models", []);
        if (live) setPool({ models });
      } catch (error) {
        if (live) setPool({ models: [], error: error instanceof Error ? error.message : "Could not reach the Simlock pool." });
      }
    })();
    return () => {
      live = false;
    };
  }, [attaching, source]);
  const lease = async (model: SimlockModel) => {
    if (!source || !chatId || busy) return;
    setBusy(true);
    setLeasing(true);
    try {
      const leased = await source.call<SimlockLease>("simlock:lease", [{ chatId, platform: model.platform, model: model.model }]);
      setList(await source.call<SimulatorList>("simulator:list", [{ chatId }]));
      setAttaching(false);
      setChoosing(false);
      setSelected({ id: leased.deviceId, name: `${leased.name} (Simlock)`, platform: leased.platform, version: leased.version });
    } catch (error) {
      setPool((current) => ({ models: current?.models ?? [], error: error instanceof Error ? error.message : "Could not lease a device." }));
    } finally {
      setLeasing(false);
      setBusy(false);
    }
  };
  const mutate = async (method: "attach" | "detach", device: SimulatorDevice) => {
    if (!source || !chatId || busy) return;
    setBusy(true);
    setList((current) => current);
    try {
      const result = await source.call<SimulatorList>(`simulator:${method}`, [{ chatId, deviceId: device.id }]);
      setList(result);
      setAttaching(false);
      setChoosing(method === "detach");
      setSelected(method === "attach" ? device : null);
    } catch (error) {
      setList((current) => ({
        ...current,
        devices: current?.devices ?? [],
        supported: true,
        error: error instanceof Error ? error.message : "Could not update attachment.",
      }));
    } finally {
      setBusy(false);
    }
  };
  const renderDevice = (device: SimulatorDevice) =>
    deviceRow({
      device,
      running: attaching || !!list?.devices.some((d) => d.id === device.id),
      busy,
      attaching,
      background: docked ? colors.page : colors.surface,
      styles,
      colors,
      onPick: () => (attaching ? void mutate("attach", device) : setSelected(device)),
      onDetach: () => void mutate("detach", device),
    });
  const header = useSimulatorRail({ device: selected, fullscreen: mode.fullscreen, docked, onHandheld: mode.enter, onClose });
  return (
    <View style={pageStyle(mode.fullscreen, mode.fullscreen ? colors.media : background, insets)}>
      {/* One header view, kept by Fabric, sizes the native sheet. In the panel docked beside the Chat (an iPad), the panel's
      own button closes it. */}
      <View collapsable={false} style={{ flexShrink: 0, display: mode.fullscreen ? "none" : "flex" }}>
        {selected ? (
          deviceHeader({
            colors,
            device: selected,
            state: connectionState,
            onChoose: () => {
              setChoosing(true);
              setSelected(null);
            },
            onHandheld: header.onHandheld,
            onClose: header.onClose,
          })
        ) : (
          <SheetHeader
            title={attaching ? "Attach simulator" : "Simulators"}
            subtitle={attaching ? "Other devices on this computer" : "This Chat"}
            leading={
              attaching ? (
                <CircleButton
                  label="Back to devices"
                  icon={ArrowLeft01Icon}
                  onPress={() => {
                    setChoosing(true);
                    setSelected(null);
                    setAttaching(false);
                  }}
                />
              ) : (
                <View style={{ width: 40, alignItems: "center" }}>
                  <Icon icon={SmartphoneIcon} tone="ink2" size={20} />
                </View>
              )
            }
            trailing={header.onClose && <CircleButton label="Close simulator" icon={Cancel01Icon} onPress={header.onClose} />}
          />
        )}
      </View>
      <View collapsable={false} style={{ flex: 1, minHeight: 0 }}>
        {!source ? (
          <Text style={[styles.muted, { padding: 16 }]}>Reconnect to your computer to open its simulators.</Text>
        ) : paused ? (
          <View style={{ padding: 16, gap: 16 }}>
            <Text style={styles.muted}>Viewer paused while the app was hidden.</Text>
            <PillButton title="Retry" onPress={resume} />
          </View>
        ) : selected ? (
          <HandheldStage docked={docked} handheld={mode.handheld} onExit={mode.exit}>
            <SimulatorWebView
              key={`${selected.id}:${revision}`}
              client={source}
              deviceId={selected.id}
              device={selected}
              chatId={chatId!}
              background={background}
              handheld={mode.handheld}
              onExitHandheld={mode.exit}
              onConnection={setConnection}
            />
          </HandheldStage>
        ) : (
          <PageScroll
            style={{ flex: 1 }}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustContentInsets={false}
            contentContainerStyle={{ padding: 16, gap: 12 }}
          >
            {!list && <Text style={styles.muted}>Finding running simulators…</Text>}
            {!!list?.error && <ErrorNotice message={list.error} />}
            {list?.supported === false && <Text style={styles.muted}>Simulators are unavailable on this computer.</Text>}
            {list?.supported && !list.error && !(attaching ? list.available : list.attached)?.length && (
              <Text style={styles.muted}>{attaching ? "No other devices are running on this computer." : "No simulators attached to this Chat."}</Text>
            )}
            {(attaching ? (list?.available ?? []).filter((device) => !isCabledIPhone(device)) : (list?.attached ?? [])).map(renderDevice)}
            {cabledIPhones(attaching, list?.available, renderDevice, styles)}
            {!attaching && <PillButton title="Attach simulator" onPress={() => setAttaching(true)} />}
            {attaching && pool && (
              <View accessibilityLabel="Lease from Simlock" style={{ gap: 8, paddingTop: 8 }}>
                <Text style={styles.caption}>Lease from Simlock: a fresh device of its own, returned wiped</Text>
                {!!pool.error && (
                  <Text accessibilityRole="alert" style={{ color: colors.redInk }}>
                    {pool.error}
                  </Text>
                )}
                {leasing && <Text style={styles.muted}>Leasing... Simlock boots the device and may queue behind other agents.</Text>}
                {pool.models.map((model) => (
                  <Pressable
                    key={`${model.platform}:${model.model}`}
                    accessibilityRole="button"
                    accessibilityLabel={`Lease ${model.model}`}
                    disabled={busy}
                    onPress={() => void lease(model)}
                    style={({ pressed }) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      padding: 16,
                      gap: 12,
                      borderRadius: radius.card,
                      opacity: busy ? DISABLED_OPACITY.control : 1,
                      backgroundColor: pressed ? colors.hover : docked ? colors.page : colors.surface,
                    })}
                  >
                    <Icon icon={model.kind === "tablet" ? Tablet01Icon : model.platform === "android" ? AndroidIcon : SmartphoneIcon} size={18} tone="ink2" />
                    <Text style={{ flex: 1, color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>{model.model}</Text>
                    <Text style={styles.muted}>
                      {model.platform === "android" ? "Android" : "iOS"} {model.version}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </PageScroll>
        )}
      </View>
    </View>
  );
}

/**
 * The device's Handheld button and the sheet's Close, down the side rail where the window has one; returns the ones its
 * header keeps.
 */
function useSimulatorRail({
  device,
  fullscreen,
  docked,
  onHandheld,
  onClose,
}: {
  device?: SimulatorDevice | null;
  fullscreen: boolean;
  docked: boolean;
  onHandheld: () => void;
  onClose: () => void;
}) {
  const railed = useRailItems(
    device && !fullscreen ? (
      <HeaderActionGroup>
        <HeaderAction label="Handheld" icon={MaximizeScreenIcon} onPress={onHandheld} />
      </HeaderActionGroup>
    ) : null,
  );
  useRailItems(docked ? null : <RailNavButton kind="close" onPress={onClose} />, RAIL_NAVIGATION);
  return railed ? {} : { onHandheld, onClose: docked ? undefined : onClose };
}

const pageStyle = (fullscreen: boolean, backgroundColor: string, insets: EdgeInsets) => ({
  flex: 1,
  backgroundColor,
  paddingTop: fullscreen ? 0 : insets.top,
  paddingBottom: fullscreen ? 0 : insets.bottom,
  paddingLeft: fullscreen ? 0 : insets.left,
  paddingRight: fullscreen ? 0 : insets.right,
});

function deviceHeader({
  colors,
  device,
  state,
  onChoose,
  onHandheld,
  onClose,
}: {
  colors: ReturnType<typeof useTheme>["colors"];
  device: SimulatorDevice;
  state: SimulatorConnectionState;
  onChoose: () => void;
  onHandheld?: () => void;
  onClose?: () => void;
}) {
  const caption = { color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8, gap: 8 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${device.name}, choose simulator`}
          onPress={onChoose}
          hitSlop={12}
          style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: 4 }, pressStyle({ pressed })]}
        >
          <Text
            numberOfLines={1}
            style={{ flexShrink: 1, color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}
          >
            {device.name}
          </Text>
          <Icon icon={ArrowDown01Icon} tone="ink3" size={16} />
        </Pressable>
        <Text style={caption}>{simulatorRuntimeLabel(device)}</Text>
      </View>
      <View accessibilityLabel={SIMULATOR_CONNECTION_LABELS[state]} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: radius.full,
            backgroundColor: state === "live" ? colors.green : state === "error" ? colors.red : colors.ink4,
          }}
        />
        <Text style={caption}>{SIMULATOR_CONNECTION_LABELS[state]}</Text>
      </View>
      {onHandheld && <CircleButton label="Handheld" icon={MaximizeScreenIcon} onPress={onHandheld} />}
      {onClose && <CircleButton label="Close simulator" icon={Cancel01Icon} onPress={onClose} />}
    </View>
  );
}

function cabledIPhones(
  shown: boolean,
  devices: SimulatorDevice[] | undefined,
  render: (device: SimulatorDevice) => ReactNode,
  styles: ReturnType<typeof useStyles>,
) {
  const phones = devices?.filter(isCabledIPhone) ?? [];
  if (!shown || !phones.length) return null;
  return (
    <View accessibilityLabel="iPhones on a cable" style={{ gap: 8, paddingTop: 8 }}>
      <Text style={styles.caption}>iPhones on a cable, through Baguette</Text>
      {phones.map(render)}
    </View>
  );
}

function deviceRow({
  device,
  running,
  busy,
  attaching,
  background,
  styles,
  colors,
  onPick,
  onDetach,
}: {
  device: SimulatorDevice;
  running: boolean;
  busy: boolean;
  attaching: boolean;
  background: string;
  styles: ReturnType<typeof useStyles>;
  colors: ReturnType<typeof useTheme>["colors"];
  onPick(): void;
  onDetach(): void;
}) {
  return (
    <View
      key={device.id}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${attaching ? "Attach " : ""}${device.name}`}
        disabled={busy || !running}
        onPress={onPick}
        style={({ pressed }) => [
          {
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            minHeight: 48,
            padding: 12,
            gap: 12,
            borderRadius: radius.control,
            borderCurve: "continuous",
            backgroundColor: background,
          },
          pressStyle({ pressed, disabled: !running, kind: "row" }),
        ]}
      >
        <Icon icon={KIND_ICONS[simulatorKind(device)]} size={18} tone="ink2" />
        <Text style={{ flex: 1, color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>{device.name}</Text>
        <Text style={styles.muted}>{running ? simulatorRuntimeLabel(device) : "Stopped"}</Text>
      </Pressable>
      {!attaching && (
        <CircleButton
          label={device.id.startsWith(SIMLOCK_DEVICE_PREFIX) ? `Return ${device.name} to the Simlock pool` : `Detach ${device.name} from Chat`}
          icon={Cancel01Icon}
          disabled={busy}
          onPress={onDetach}
        />
      )}
    </View>
  );
}

function SimulatorWebView({
  client,
  deviceId,
  device,
  chatId,
  background,
  handheld = false,
  onExitHandheld = noop,
  onConnection,
}: {
  client: Client;
  deviceId: string;
  device?: SimulatorDevice;
  chatId: string;
  /** The viewer page's background: the sheet's page color, or the iPad panel's surface. */
  background: string;
  handheld?: boolean;
  onExitHandheld?: () => void;
  onConnection?(connection: SimulatorConnection): void;
}) {
  const { colors, scheme } = useTheme();
  const styles = useStyles();
  const theme = useMemo(() => {
    // The page and its bottom safe area use the screen's own background, not the raised surface color.
    return { ...colors, surface: background, scheme };
  }, [colors, background, scheme]);
  const latestTheme = useRef(theme);
  const view = useRef<DomWebViewRef>(null);
  // The native viewer is keyed by device id; polling metadata never restarts its WebView.
  const [receiverConfig] = useState(() => ({ deviceId, device }));
  const [viewerState, setViewerState] = useState<SimulatorConnectionState>("connecting");
  const latestHandheld = useRef(handheld);
  useEffect(() => {
    latestHandheld.current = handheld;
    view.current?.injectJavaScript(`window.simulatorHandheld?.(${handheld});true;`);
  }, [handheld]);
  const syncTheme = useCallback(
    () => view.current?.injectJavaScript(`window.simulatorTheme?.(${JSON.stringify(latestTheme.current).replace(/</g, "\\u003c")});true;`),
    [],
  );
  useEffect(() => {
    latestTheme.current = theme;
    syncTheme();
  }, [theme, syncTheme]);
  const [uri, setUri] = useState<string | null>(null),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0);
  const bridge = useRef<ReturnType<typeof createSimulatorBridge> | null>(null);
  useEffect(() => {
    onConnection?.({ deviceId: receiverConfig.deviceId, state: "connecting" });
    const frameFiles: File[] = [];
    let frameRevision = 0;
    const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const drop = (file: File) => {
      try {
        if (file.exists) file.delete();
      } catch {}
    };
    const currentBridge = createSimulatorBridge(
      (method, args) => client.call(`simulator:${method}`, [method === "open" ? { ...(args as object), chatId } : args]),
      (reply) => {
        view.current?.injectJavaScript(`window.simulatorReply?.(${JSON.stringify(reply).replace(/</g, "\\u003c")});true;`);
      },
      (method, result) => {
        if (method !== "frame" || !result) return result;
        const frame = result as SimulatorFrame;
        if (frame.mimeType === "video/avcc") {
          if (!Number.isSafeInteger(frame.sequence) || frame.sequence < 1 || typeof frame.data !== "string" || frame.data.length > 2796204)
            throw new Error("Invalid simulator frame.");
          return frame;
        }
        if (
          !Number.isSafeInteger(frame.sequence) ||
          frame.sequence < 1 ||
          !["image/jpeg", "image/png"].includes(frame.mimeType) ||
          typeof frame.data !== "string" ||
          frame.data.length > 2796204
        )
          throw new Error("Invalid simulator frame.");
        const file = new File(Paths.cache, `simulator-${token}-${++frameRevision}.${frame.mimeType === "image/png" ? "png" : "jpg"}`);
        frameFiles.push(file);
        file.writeSync(frame.data, { encoding: "base64" });
        while (frameFiles.length > 2) drop(frameFiles.shift()!);
        return { ...frame, data: "", uri: file.uri };
      },
    );
    bridge.current = currentBridge;
    let cancelled = false;
    const file = new File(Paths.cache, `simulator-${Date.now()}-${Math.random().toString(36).slice(2)}.html`);
    void Promise.resolve()
      .then(() => {
        if (cancelled) return;
        file.writeSync(
          createSimulatorReceiverHtml({
            ...receiverConfig,
            theme: latestTheme.current,
            touchControls: true,
            quality: "reduced",
            handheld: latestHandheld.current,
          }),
        );
        setUri(file.uri);
      })
      .catch((failure) => {
        if (!cancelled) {
          setError(failure instanceof Error ? failure.message : "Could not prepare the simulator viewer.");
          onConnection?.({ deviceId: receiverConfig.deviceId, state: "error" });
        }
      });
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") {
        view.current?.injectJavaScript("window.simulatorDispose?.();true;");
        currentBridge.dispose();
      }
    });
    return () => {
      cancelled = true;
      currentBridge.dispose();
      subscription.remove();
      frameFiles.forEach(drop);
      try {
        if (file.exists) file.delete();
      } catch {}
    };
  }, [client, receiverConfig, chatId, revision, onConnection]);
  const failed = () => {
    bridge.current?.dispose();
    onConnection?.({ deviceId, state: "error" });
    setError("The simulator viewer stopped. Retry to reconnect.");
  };
  if (error)
    return (
      <View style={{ padding: 16 }}>
        <ErrorNotice
          message={error}
          retryTitle="Retry"
          retry={() => {
            setError("");
            setUri(null);
            setRevision((value) => value + 1);
          }}
        />
      </View>
    );
  if (!uri) return <Text style={[styles.muted, { padding: 16 }]}>Preparing viewer…</Text>;
  return (
    <View style={{ flex: 1 }}>
      <DomWebView
        key={uri}
        ref={view}
        source={{ uri }}
        style={{ flex: 1 }}
        containerStyle={{ flex: 1 }}
        useExpoModulesBridge={false}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        allowsPictureInPictureMediaPlayback={false}
        allowsAirPlayForMediaPlayback={false}
        scrollEnabled={false}
        bounces={false}
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        onMessage={(event) => {
          try {
            const message = JSON.parse(event.nativeEvent.data);
            if (message.channel === "milagre-simulator" && message.event === "state" && Object.hasOwn(SIMULATOR_CONNECTION_LABELS, message.state)) {
              setViewerState(message.state as SimulatorConnectionState);
              onConnection?.({
                deviceId,
                state: message.state as SimulatorConnectionState,
              });
              return;
            }
            if (message.channel === "milagre-simulator" && message.event === "clipboard") {
              if (message.action === "write" && typeof message.text === "string") void Clipboard.setStringAsync(message.text).catch(() => {});
              else if (message.action === "read")
                void Clipboard.getStringAsync()
                  .catch(() => null)
                  .then((text) => view.current?.injectJavaScript(`window.simulatorClipboard?.(${JSON.stringify(text).replace(/</g, "\\u003c")});true;`));
              return;
            }
            if (message.channel === "milagre-simulator" && message.method === "open") syncTheme();
            void bridge.current?.receive(message);
          } catch {
            /* Only typed simulator RPC messages enter the host. */
          }
        }}
        onContentProcessDidTerminate={failed}
        onRenderProcessGone={failed}
      />
      {handheld && (
        <HandheldControls
          state={viewerState}
          android={device?.platform === "android"}
          capabilities={device?.capabilities}
          onAction={(action) => view.current?.injectJavaScript(`window.simulatorAction?.(${JSON.stringify(action)});true;`)}
          onExit={onExitHandheld}
        />
      )}
    </View>
  );
}
