import { HugeiconsIcon } from "@hugeicons/react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { DURATION, EASE_OUT } from "../../lib/ease";
import {
  AndroidIcon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  Cancel01Icon,
  SmartphoneIcon,
  SmartWatch01Icon,
  Tablet01Icon,
  Tv01Icon,
  VrGlassesIcon,
} from "@hugeicons/core-free-icons";
import {
  isCabledIPhone,
  SIMLOCK_DEVICE_PREFIX,
  simulatorKind,
  simulatorQualityFor,
  simulatorRuntimeLabel,
  type SimlockModel,
  type SimulatorApi,
  type SimulatorDevice,
  type SimulatorKind,
  type SimulatorList,
} from "@milagre/shared/simulator";

const modelIcon = (model: SimlockModel) => (model.kind === "tablet" ? Tablet01Icon : model.platform === "android" ? AndroidIcon : SmartphoneIcon);
function DeviceRuntime({ device }: { device: SimulatorDevice }) {
  return (
    <div className="mt-1 flex items-center gap-1 text-11 text-ink-3">
      <Icon icon={KIND_ICONS[simulatorKind(device)]} size={12} className="shrink-0" />
      <span className="truncate">
        {simulatorRuntimeLabel(device)}
        {device.id.startsWith(SIMLOCK_DEVICE_PREFIX) && " · Leased from Simlock"}
      </span>
    </div>
  );
}
const KIND_ICONS: Record<SimulatorKind, typeof SmartphoneIcon> = {
  iPhone: SmartphoneIcon,
  iPad: Tablet01Icon,
  Watch: SmartWatch01Icon,
  TV: Tv01Icon,
  Vision: VrGlassesIcon,
  Android: AndroidIcon,
};
import { ipcErrorMessage } from "@milagre/shared/result";
import {
  createSimulatorBridge,
  createSimulatorReceiverHtml,
  SIMULATOR_CONNECTION_LABELS,
  type SimulatorConnection,
  type SimulatorConnectionState,
} from "@milagre/shared/simulator-receiver";
import { ScrollArea } from "../primitives/ScrollArea";
import { MenuRow, MenuSeparator, Popover } from "../primitives/Popover";
import Tooltip from "../primitives/Tooltip";
import { Icon } from "../primitives/Icon";
import { IconButton } from "../primitives/Button";
import { EmptyState } from "../primitives/EmptyState";
import { InlineError } from "../primitives/InlineError";
import { PillSlot, StatusPill } from "../primitives/StatusPill";
import { useAnchoredPopover } from "./useAnchoredPopover";
import { viewerTheme } from "./viewerTheme";
import { dockLayer, useCloseWhenArtifactExpands, useDockArea, useSidePanelRoom } from "./dock-area";
import { useSidePanel } from "./PanelToggles";
import { simulatorShownDevice, simulatorWasOpen, useRememberSimulatorPanel } from "./simulator-panel-state";
import { ResizableDockSlide } from "./DockSlide";
import { usePanelWidth } from "./panel-width";
import { SimulatorFocusButton, simulatorDockLayout, useSimulatorFocus } from "./simulator-focus";
import { onAnyAgentEvent, useBridge } from "../../lib/computer-bridge";
import { isTurnEnd } from "@milagre/shared/agent-runs";
import { thisComputer } from "../../lib/shortcut-hints";
import type { SimulatorArea } from "@milagre/shared/simulator-comments";
import {
  SimulatorCommentControls,
  SimulatorCommentOverlay,
  useSimulatorComments,
  type ScreenRect,
  type SendSimulatorComments,
  type SimulatorCapture,
  type SimulatorComments,
} from "./SimulatorComments";

export function SimulatorTrack({ chatId, onSendComments }: { chatId: string; onSendComments?: SendSimulatorComments }) {
  const bridge = useBridge();
  const [api] = useState(() => bridge?.simulators);
  const [simlock] = useState(() => bridge?.simlock);
  const [pool, setPool] = useState<{ models: SimlockModel[]; error?: string } | null>(null);
  const [leasing, setLeasing] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const revision = useRef(0);
  const [list, setList] = useState<SimulatorList>({ devices: [], supported: true });
  const [opened, setOpened] = useState(() => simulatorWasOpen(chatId));
  const [selected, setSelected] = useState<SimulatorDevice | null>(() => simulatorShownDevice(chatId));
  useRememberSimulatorPanel(chatId, opened, selected);
  const [connection, setConnection] = useState<SimulatorConnection | null>(null);
  const connectionState = connection?.deviceId === selected?.id && connection ? connection.state : "connecting";
  const docked = !!selected;
  const [loading, setLoading] = useState(true);
  const [attaching, setAttaching] = useState(false),
    [busy, setBusy] = useState(false);
  const comments = useSimulatorComments(onSendComments);
  const { setCommenting } = comments;
  const close = useCallback(() => {
    setOpened(false);
    setSelected(null);
    setAttaching(false);
    setCommenting(false);
  }, [setCommenting]);
  // Docked, the viewer is a side panel: pressing the chat or focusing the iframe must not dismiss it.
  const dock = useDockArea();
  const reduced = useReducedMotion();
  useCloseWhenArtifactExpands(close);
  // Docked, its width plus the 12px gap to the chat. The chat panes reserve it through --simulator-dock.
  const resize = usePanelWidth("simulator");
  const focus = useSimulatorFocus(opened && docked, chatId, close);
  useSidePanelRoom("simulator", opened && docked && !focus.focused, resize.width + 12, close);
  const bounds = useAnchoredPopover({
    opened: opened && !docked,
    setOpened: (value) => {
      if (!value) close();
    },
    trigger,
    panel,
    width: 390,
    height: 650,
  });
  const refreshList = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    if (!api) return;
    let disposed = false,
      busy = false;
    const refresh = async () => {
      if (document.hidden || busy) return;
      busy = true;
      const started = revision.current;
      try {
        const result = await api.list({ chatId, attachedOnly: true });
        if (result.chatId !== chatId) throw new Error(`Update Milagre on ${thisComputer} to attach simulators to Chats.`);
        if (!disposed && started === revision.current) {
          setList(result);
          if (!result.attached?.length) close();
          setSelected((current) => (current && result.devices.find((d) => d.id === current.id)) || null);
        }
      } catch (error) {
        if (!disposed && started === revision.current)
          setList((current) => ({ ...current, error: error instanceof Error ? error.message : "Could not list simulators." }));
      } finally {
        busy = false;
        if (!disposed) setLoading(false);
      }
    };
    const visibility = () => {
      if (!document.hidden) void refresh();
    };
    refreshList.current = refresh;
    void refresh();
    document.addEventListener("visibilitychange", visibility);
    // With nothing attached nothing is polled (the pill shows nothing then): a simulator joins the Chat when its agent
    const focused = () => void refresh();
    window.addEventListener("focus", focused);
    const simulatorSteps = new Set<string>();
    const offAgent = onAnyAgentEvent(({ chatId: from, event }) => {
      if (from !== chatId) return;
      if (event.type === "step-started" && /simulator/i.test(event.step.title ?? "")) simulatorSteps.add(event.step.id);
      else if ((event.type === "step-completed" && simulatorSteps.delete(event.id)) || isTurnEnd(event)) void refresh();
    });
    return () => {
      disposed = true;
      refreshList.current = async () => {};
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", focused);
      offAgent();
    };
  }, [api, close, chatId]);
  const mutate = async (method: "attach" | "detach", device: SimulatorDevice) => {
    if (!api || busy) return;
    setBusy(true);
    revision.current++;
    try {
      const result = await api[method]({ chatId, deviceId: device.id });
      setList(result);
      setAttaching(false);
      setSelected(method === "attach" ? device : null);
      if (!result.attached?.length) close();
    } catch (error) {
      setList((current) => ({ ...current, error: error instanceof Error ? error.message : "Could not update attachment." }));
    } finally {
      revision.current++;
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!attaching || !simlock) return;
    let live = true;
    void (async () => {
      try {
        if (!(await simlock.readSettings()).enabled) return live && setPool(null);
        const { models } = await simlock.models();
        if (live) setPool({ models });
      } catch (error) {
        if (live) setPool({ models: [], error: ipcErrorMessage(error) });
      }
    })();
    return () => {
      live = false;
    };
  }, [attaching, simlock]);
  const lease = async (model: SimlockModel) => {
    if (!simlock || busy) return;
    setBusy(true);
    setLeasing(`${model.platform}:${model.model}`);
    revision.current++;
    try {
      const leased = await simlock.lease({ chatId, platform: model.platform, model: model.model });
      setAttaching(false);
      await refreshList.current();
      setSelected({ id: leased.deviceId, name: `${leased.name} (Simlock)`, platform: leased.platform, version: leased.version });
    } catch (error) {
      setPool((current) => ({ models: current?.models ?? [], error: ipcErrorMessage(error) }));
    } finally {
      revision.current++;
      setLeasing(null);
      setBusy(false);
    }
  };
  const release = async (device: SimulatorDevice) => {
    if (!simlock || busy) return;
    setBusy(true);
    revision.current++;
    try {
      await simlock.release({ deviceId: device.id });
    } catch {
    } finally {
      revision.current++;
      setBusy(false);
    }
    await mutate("detach", device);
  };
  const attachedCount = list.attached?.length ?? 0;
  const polling = Boolean(api && (attachedCount > 0 || opened));
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => void refreshList.current(), 5000);
    return () => clearInterval(timer);
  }, [polling]);
  const sole = list.devices.length === 1 ? list.devices[0] : null;
  const open = useCallback(() => {
    if (opened) return close();
    setSelected(sole ?? null);
    setOpened(true);
  }, [opened, close, sole]);
  // The window's top-right corner offers the simulator too, while this Chat has one attached.
  useSidePanel("simulator", api && list.supported && attachedCount ? { open: opened, toggle: open } : null);
  if (!api || !list.supported || !attachedCount) return <AnimatePresence initial={false} />;
  const renderDevice = (device: SimulatorDevice) => (
    <DeviceRow
      key={device.id}
      device={device}
      running={attaching || list.devices.some((d) => d.id === device.id)}
      busy={busy}
      attaching={attaching}
      onPick={() => (attaching ? void mutate("attach", device) : setSelected(device))}
      onRelease={() => void release(device)}
      onDetach={() => void mutate("detach", device)}
    />
  );
  const panelContent = (
    <>
      {attaching && !selected && (
        <header className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
          <Tooltip label="Back to devices">
            <IconButton label="Back to devices" icon={ArrowLeft01Icon} size={24} onClick={() => setAttaching(false)} />
          </Tooltip>
          <div className="min-w-0 flex-1">
            <div className="truncate text-13">Attach simulator</div>
            <div className="text-11 text-ink-3">Other devices on {thisComputer}</div>
          </div>
          <Tooltip label="Close simulator">
            <IconButton label="Close simulator" icon={Cancel01Icon} size={24} onClick={close} />
          </Tooltip>
        </header>
      )}
      {selected ? (
        <>
          <DeviceHeader
            {...{ selected, list, focus, comments }}
            connection={connectionState}
            onPick={setSelected}
            onList={(attach) => {
              setSelected(null);
              setAttaching(attach);
            }}
            onClose={close}
          />
          <SimulatorFrame key={selected.id} {...{ api, chatId, comments }} device={selected} onClose={focus.closeFrame} onConnection={setConnection} />
        </>
      ) : (
        <ScrollArea className="p-1">
          {loading && <EmptyState size="compact" title="Finding running simulators…" />}
          <InlineError size={12} className="p-3">
            {list.error}
          </InlineError>
          {!loading && !list.error && !(attaching ? list.available : list.attached)?.length && (
            <EmptyState size="compact" title={attaching ? `No other devices are running on ${thisComputer}` : "No simulators attached to this Chat"} />
          )}
          {(attaching ? (list.available ?? []).filter((device) => !isCabledIPhone(device)) : (list.attached ?? [])).map(renderDevice)}
          {attaching && <CabledIPhones devices={list.available} render={renderDevice} />}
          {!attaching && (
            <button
              type="button"
              onClick={() => setAttaching(true)}
              className="flex h-8 w-full items-center rounded-control px-3 text-left text-13 text-ink-2 transition-colors hover:bg-hover-2 hover:text-ink active:bg-hover-2"
            >
              Attach simulator
            </button>
          )}
          {attaching && pool && (
            <section aria-label="Lease from Simlock" data-slot="simlock-models" className="mt-1 border-t border-line pt-1">
              <div className="px-3 pb-1 pt-2 text-11 text-ink-3">Lease from Simlock: a fresh device of its own, returned wiped</div>
              {pool.error && (
                <p role="alert" className="px-3 py-2 text-13 text-red-ink">
                  {pool.error}
                </p>
              )}
              {leasing && (
                <p role="status" className="px-3 py-2 text-13 text-ink-2">
                  Leasing... Simlock boots the device and may queue behind other agents.
                </p>
              )}
              {pool.models.map((model) => (
                <button
                  key={`${model.platform}:${model.model}`}
                  type="button"
                  disabled={busy}
                  data-simlock-model={model.model}
                  onClick={() => void lease(model)}
                  className="flex w-full items-center gap-2 rounded-control px-3 py-2 text-left hover:bg-hover disabled:opacity-50"
                >
                  <HugeiconsIcon icon={modelIcon(model)} size={16} aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-13">{model.model}</span>
                  <span className="text-11 text-ink-3">
                    {model.platform === "android" ? "Android" : "iOS"} {model.version}
                  </span>
                </button>
              ))}
            </section>
          )}
        </ScrollArea>
      )}
    </>
  );
  return (
    <AnimatePresence initial={false}>
      <PillSlot key="simulator-track" slot="simulator-track">
        <Tooltip label="Simulators attached to this Chat" align="end">
          <StatusPill
            ref={trigger}
            aria-haspopup="dialog"
            aria-expanded={opened}
            aria-controls={opened ? panelId : undefined}
            aria-label={`Simulators, ${attachedCount} attached to this Chat`}
            onClick={open}
            icon={SmartphoneIcon}
            label="Simulators"
            count={attachedCount}
          />
        </Tooltip>
        {createPortal(
          <AnimatePresence>
            {opened &&
              (docked ? (
                <ResizableDockSlide
                  key="simulator-dock"
                  // changes panel; the chat makes room through --simulator-dock. A drag on its edge doesn't render the
                  panel="simulator"
                  label="Resize simulator"
                  {...simulatorDockLayout(focus.focused, dock, resize.width)}
                  reserve="--simulator-dock"
                  id={panelId}
                  role="dialog"
                  aria-label="Simulator"
                  aria-modal="false"
                  tabIndex={-1}
                  data-slot="simulator-popover"
                  data-connection={connectionState}
                  data-docked
                  panelClassName="overflow-hidden rounded-card bg-surface text-ink shadow-raised"
                >
                  {panelContent}
                </ResizableDockSlide>
              ) : (
                <motion.div
                  key="simulator"
                  initial={reduced ? false : { opacity: 0, y: 6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: 6, scale: 0.98 }}
                  transition={{ duration: DURATION.base, ease: EASE_OUT }}
                  ref={panel}
                  id={panelId}
                  role="dialog"
                  aria-label="Simulator"
                  aria-modal="false"
                  tabIndex={-1}
                  data-slot="simulator-popover"
                  style={{ ...bounds, height: selected ? 650 : undefined }}
                  className="fixed z-50 flex flex-col overflow-hidden rounded-card bg-surface text-ink shadow-raised focus:outline-none"
                >
                  {panelContent}
                </motion.div>
              ))}
          </AnimatePresence>,
          dockLayer(),
        )}
      </PillSlot>
    </AnimatePresence>
  );
}

function DeviceHeader({
  selected,
  list,
  focus,
  comments,
  connection,
  onPick,
  onList,
  onClose,
}: {
  selected: SimulatorDevice;
  list: SimulatorList;
  focus: ReturnType<typeof useSimulatorFocus>;
  comments: SimulatorComments;
  connection: SimulatorConnectionState;
  onPick(device: SimulatorDevice): void;
  onList(attach: boolean): void;
  onClose(): void;
}) {
  return (
    <header className="flex shrink-0 items-center justify-between gap-3 px-4 pb-1 pt-4">
      <div className="min-w-0 flex-1">
        <DevicePicker selected={selected} list={list} onPick={onPick} onList={onList} />
        <DeviceRuntime device={selected} />
      </div>
      <SimulatorCommentControls comments={comments} connection={connection} />
      <SimulatorFocusButton focus={focus} />
      <Tooltip label="Close simulator">
        <IconButton label="Close simulator" icon={Cancel01Icon} size={32} onClick={onClose} />
      </Tooltip>
    </header>
  );
}

function DevicePicker({
  selected,
  list,
  onPick,
  onList,
}: {
  selected: SimulatorDevice;
  list: SimulatorList;
  onPick(device: SimulatorDevice): void;
  onList(attach: boolean): void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${selected.name}, choose simulator`}
        onClick={() => setOpen((value) => !value)}
        className="-ml-1 flex max-w-full items-center gap-1 rounded-chip px-1 text-13 font-medium transition-colors duration-fast hover:bg-hover aria-expanded:bg-hover"
      >
        <span className="truncate">{selected.name}</span>
        <Icon icon={ArrowDown01Icon} size={14} className="shrink-0 text-ink-3" />
      </button>
      {open && (
        <Popover anchor={trigger} align="start" width={260} label="Choose simulator" onClose={() => setOpen(false)} data-simulator-picker>
          {(list.attached ?? []).map((device) => {
            const live = list.devices.some((d) => d.id === device.id);
            return (
              <MenuRow
                key={device.id}
                data-simulator-device={device.id}
                role="menuitemradio"
                checked={device.id === selected.id}
                disabled={!live}
                icon={KIND_ICONS[simulatorKind(device)]}
                title={device.name}
                trailing={live ? simulatorRuntimeLabel(device) : "Stopped"}
                onClick={() => {
                  setOpen(false);
                  if (device.id !== selected.id) onPick(device);
                }}
              />
            );
          })}
          <MenuSeparator />
          <MenuRow
            title="All simulators"
            onClick={() => {
              setOpen(false);
              onList(false);
            }}
          />
          <MenuRow
            title="Attach simulator"
            onClick={() => {
              setOpen(false);
              onList(true);
            }}
          />
        </Popover>
      )}
    </>
  );
}

function CabledIPhones({ devices, render }: { devices?: SimulatorDevice[]; render(device: SimulatorDevice): ReactNode }) {
  const phones = devices?.filter(isCabledIPhone) ?? [];
  if (!phones.length) return null;
  return (
    <section aria-label="iPhones on a cable" data-slot="cabled-iphones" className="mt-1 border-t border-line pt-1">
      <div className="px-3 pb-1 pt-2 text-11 text-ink-3">iPhones on a cable, through Baguette</div>
      {phones.map(render)}
    </section>
  );
}

function DeviceRow({
  device,
  running,
  busy,
  attaching,
  onPick,
  onRelease,
  onDetach,
}: {
  device: SimulatorDevice;
  running: boolean;
  busy: boolean;
  attaching: boolean;
  onPick(): void;
  onRelease(): void;
  onDetach(): void;
}) {
  return (
    <div className="flex items-center">
      <button
        type="button"
        disabled={busy || !running}
        data-simulator-device={device.id}
        onClick={onPick}
        className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-control px-3 text-left transition-colors hover:bg-hover-2 active:bg-hover-2 disabled:opacity-60"
      >
        <Icon icon={KIND_ICONS[simulatorKind(device)]} size={16} />
        <span className="min-w-0 flex-1 truncate text-13">{device.name}</span>
        <span className="text-11 text-ink-3">{running ? simulatorRuntimeLabel(device) : "Stopped"}</span>
      </button>
      {!attaching &&
        (device.id.startsWith(SIMLOCK_DEVICE_PREFIX) ? (
          <Tooltip label="Return to the Simlock pool">
            <button
              type="button"
              disabled={busy}
              aria-label={`Return ${device.name} to the Simlock pool`}
              onClick={onRelease}
              className="rounded-control p-2 text-ink-3 hover:bg-hover"
            >
              <HugeiconsIcon icon={Cancel01Icon} size={14} aria-hidden />
            </button>
          </Tooltip>
        ) : (
          <Tooltip label="Detach from Chat">
            <button
              type="button"
              disabled={busy}
              aria-label={`Detach ${device.name} from Chat`}
              onClick={onDetach}
              className="rounded-control p-2 text-ink-3 hover:bg-hover"
            >
              <HugeiconsIcon icon={Cancel01Icon} size={14} aria-hidden />
            </button>
          </Tooltip>
        ))}
    </div>
  );
}

function SimulatorFrame({
  api,
  device,
  chatId,
  comments,
  onClose,
  onConnection,
}: {
  api: SimulatorApi;
  device: SimulatorDevice;
  chatId: string;
  comments: SimulatorComments;
  onClose(): void;
  onConnection(connection: SimulatorConnection): void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [screen, setScreen] = useState<ScreenRect | null>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const captures = useRef(new Map<string, { resolve(value: SimulatorCapture): void; reject(error: Error): void }>());
  const capture = useCallback(
    (area: SimulatorArea, drawnOn: ScreenRect) =>
      new Promise<SimulatorCapture>((resolve, reject) => {
        const id = crypto.randomUUID();
        captures.current.set(id, { resolve, reject });
        const screen = { width: drawnOn.width, height: drawnOn.height };
        frame.current?.contentWindow?.postMessage({ channel: "milagre-simulator-capture", id, area, screen }, "*");
      }),
    [],
  );
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setRoom({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    const pending = captures.current;
    return () => {
      observer.disconnect();
      for (const waiting of pending.values()) waiting.reject(new Error("The simulator closed."));
      pending.clear();
    };
  }, []);
  const deviceId = device.id;
  const [html] = useState(() => createSimulatorReceiverHtml({ deviceId, device, theme: viewerTheme(), quality: simulatorQualityFor(chatId) }));
  const syncTheme = useCallback(() => frame.current?.contentWindow?.postMessage({ channel: "milagre-simulator-theme", theme: viewerTheme() }, "*"), []);
  useEffect(() => {
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    return () => observer.disconnect();
  }, [syncTheme]);
  useEffect(() => {
    const bridge = createSimulatorBridge(
      (method, args) => (api[method] as (request: unknown) => Promise<unknown>)(method === "open" ? { ...(args as object), chatId } : args),
      (reply) => frame.current?.contentWindow?.postMessage(reply, "*"),
    );
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      if (event.data?.channel === "milagre-simulator" && event.data.event === "state" && Object.hasOwn(SIMULATOR_CONNECTION_LABELS, event.data.state)) {
        onConnection({ deviceId, state: event.data.state as SimulatorConnectionState });
        return;
      }
      if (event.data?.channel === "milagre-simulator" && event.data.event === "screen") {
        setScreen(event.data.rect && event.data.rect.width > 0 ? event.data.rect : null);
        return;
      }
      if (event.data?.channel === "milagre-simulator" && event.data.event === "capture") {
        const waiting = captures.current.get(event.data.id);
        captures.current.delete(event.data.id);
        if (typeof event.data.image === "string" && event.data.image.startsWith("data:image/png;base64,"))
          waiting?.resolve({ image: event.data.image, width: event.data.width, height: event.data.height });
        else waiting?.reject(new Error(typeof event.data.error === "string" ? event.data.error : "Could not capture the screen."));
        return;
      }
      if (event.data?.channel === "milagre-simulator" && event.data.event === "close") {
        onClose();
        return;
      }
      if (event.data?.channel === "milagre-simulator" && event.data.event === "clipboard") {
        if (event.data.action === "write" && typeof event.data.text === "string") void navigator.clipboard.writeText(event.data.text).catch(() => {});
        else if (event.data.action === "read")
          void navigator.clipboard
            .readText()
            .catch(() => null)
            .then((text) => frame.current?.contentWindow?.postMessage({ channel: "milagre-simulator-clipboard", text }, "*"));
        return;
      }
      void bridge.receive(event.data);
    };
    window.addEventListener("message", receive);
    return () => {
      window.removeEventListener("message", receive);
      bridge.dispose();
    };
  }, [api, deviceId, chatId, onClose, onConnection]);
  return (
    <div className="relative min-h-0 w-full flex-1">
      <iframe
        ref={frame}
        onLoad={syncTheme}
        title="Live simulator"
        data-slot="simulator-frame"
        srcDoc={html}
        // oxlint-disable-next-line react/iframe-missing-sandbox -- flagged for review, see PR body
        sandbox="allow-scripts allow-same-origin"
        allow="autoplay"
        className="absolute inset-0 size-full border-0 bg-surface"
      />
      {screen && <SimulatorCommentOverlay comments={comments} device={device} screen={screen} room={room} capture={capture} />}
    </div>
  );
}
