import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { AppState, Keyboard, Pressable, Text, View, useWindowDimensions } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAvoidingView, KeyboardStickyView, useKeyboardState } from "react-native-keyboard-controller";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { scaledTiming, useMotionScale } from "./motion";
import { DomWebView, type DomWebViewRef } from "@expo/dom-webview";
import { File, Paths } from "expo-file-system";
import { Cancel01Icon, ClipboardPasteIcon, ComputerTerminal01Icon, KeyboardOffIcon } from "./icon-data";
import * as Clipboard from "expo-clipboard";
import type { LinkChatSession } from "@milagre/shared/model";
import type { TerminalInfo, TerminalList } from "@milagre/shared/terminal";
import { followTerminal, type TerminalFollower } from "@milagre/shared/terminal-client";
import type { Client } from "./client";
import { useSession } from "./session";
import { Icon, type IconData } from "./icons";
import { fonts, useTheme } from "./theme";
import { StatusPill } from "./status-pill";
import { EmptyState, ErrorNotice, PageScroll, PillButton, PullDown, showActions, useStyles } from "./ui";
import { confirmSheet } from "./confirm-store";
import { duration, easing, hitSlopFor, lineHeight, radius, space, type } from "./design-tokens";
import { createTerminalHtml, scriptValue, xtermTheme, type TerminalTheme, type TerminalViewMessage } from "./terminal-receiver";
import { KeyRow, TerminalHeader } from "./terminal-key-row";
import { useTerminalRuns, type TerminalRun } from "./terminal-run";
import { OwnHeader } from "./primitives/sheet";
import { useSelectedTerminal } from "./workspace-terminal";
import { useTerminalProfiles } from "./terminal-profiles";

export type TerminalPlace = { path: string; label: string };

export function terminalPlaces(chat: object): TerminalPlace[] | undefined {
  const worktrees = (chat as Partial<LinkChatSession>).worktrees;
  if (!Array.isArray(worktrees)) return undefined;
  return worktrees.map((member) => ({
    path: member.worktreePath,
    label: member.alias ?? member.projectPath.split(/[\\/]/).findLast(Boolean) ?? member.worktreePath,
  }));
}

function useTerminalPicker(
  selectedChatId: string | null | undefined,
  places: TerminalPlace[] | undefined,
  open: (cwd?: string, command?: string, initial?: boolean) => Promise<void>,
  foreground?: object,
) {
  const pending = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    if (!selectedChatId) return;
    return () => {
      pending.current = null;
    };
  }, [selectedChatId]);
  const pick = useCallback(
    (initial = false) => {
      if (!selectedChatId || (initial && foreground)) return;
      const folders = !initial && foreground ? terminalPlaces(foreground) : places;
      if (!folders || folders.length < 2) return void open(folders?.[0]?.path, undefined, initial);
      const choice = Symbol();
      pending.current = choice;
      showActions({
        title: "New Terminal in",
        actions: folders.map((place, index) => ({ id: String(index), title: place.label })),
        onSelect: (id) => {
          if (pending.current === choice) void open(folders[Number(id)]?.path, undefined, initial);
        },
      });
    },
    [selectedChatId, places, open, foreground],
  );
  return { add: selectedChatId ? () => pick() : undefined, openFirst: useCallback(() => pick(true), [pick]) };
}

function useTerminals(client: Client | null, chatId: string | undefined, onList?: (items: TerminalInfo[]) => void) {
  const [terminals, setTerminals] = useState<TerminalInfo[] | null>(null);
  const refresh = useRef<() => Promise<void>>(async () => {});
  useFocusEffect(
    useCallback(() => {
      if (!client || !chatId) return;
      let disposed = false,
        busy = false;
      const load = async () => {
        if (AppState.currentState !== "active" || disposed || busy) return;
        busy = true;
        try {
          const list = await client.call<TerminalList>("terminal:list", [{ chatId }]);
          if (disposed) return;
          setTerminals(list.terminals);
          onList?.(list.terminals);
        } catch {
          if (!disposed) setTerminals(null);
        } finally {
          busy = false;
        }
      };
      refresh.current = load;
      void load();
      const timer = setInterval(load, 5000);
      const subscription = AppState.addEventListener("change", () => void load());
      return () => {
        disposed = true;
        clearInterval(timer);
        subscription.remove();
      };
    }, [client, chatId, onList]),
  );
  return { terminals, setTerminals, refresh: () => refresh.current() };
}

function tabTitle(terminals: TerminalInfo[], terminal: TerminalInfo) {
  const same = terminals.filter((item) => item.title === terminal.title);
  return same.length > 1 ? `${terminal.title} ${same.indexOf(terminal) + 1}` : terminal.title;
}

/** Shown for every sent Chat on a Mac that has Terminals. `onOpen` shows it below the Chat instead of full screen. */
export function TerminalChip({
  chatId,
  places,
  onOpen,
  docked,
  liveCount,
}: {
  chatId?: string;
  places?: TerminalPlace[];
  onOpen?: () => void;
  docked?: boolean;
  liveCount?: number;
}) {
  const { client } = useSession();
  const { terminals, refresh } = useTerminals(client, chatId);
  useEffect(() => {
    if (docked !== undefined) void refresh();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- refresh reads the latest loader; only docking changes matter
  }, [docked]);
  if (!client || !chatId || !terminals) return null;
  const count = docked && liveCount !== undefined ? liveCount : terminals.length;
  return (
    <StatusPill
      label="Terminal"
      count={count || undefined}
      icon={ComputerTerminal01Icon}
      accessibilityLabel={count ? `Terminal, ${count} open in this Chat` : "Open a Terminal in this Chat"}
      onPress={() =>
        onOpen
          ? onOpen()
          : router.push({ pathname: "/terminal-sheet", params: { hostId: client.url, chatId, ...(places?.length ? { places: JSON.stringify(places) } : {}) } })
      }
    />
  );
}

const DOUBLE_TAP_MS = 600;

// What the key bar sends: keys a phone keyboard lacks. Ctrl is held for the next key instead.
// The most output one read brings to the phone: about a tenth of a second for xterm in the WebView to parse.
const PHONE_READ_LIMIT = 64 * 1024;
const WRITE_ACK_MS = 3000;

type BarKey = { label: string; send: string; name: string; repeat?: boolean };

// The key bar, in groups as Orca's mobile terminal has it: the keys a touch keyboard lacks, then the control shortcuts a
// shell and its editors use most, then paging and the symbols a phone keyboard hides a layer down.
const MOVE_KEYS: BarKey[] = [
  { label: "esc", send: "\x1b", name: "Escape" },
  { label: "tab", send: "\t", name: "Tab" },
  { label: "⇧tab", send: "\x1b[Z", name: "Shift Tab" },
  { label: "←", send: "\x1b[D", name: "Arrow left", repeat: true },
  { label: "↑", send: "\x1b[A", name: "Arrow up", repeat: true },
  { label: "↓", send: "\x1b[B", name: "Arrow down", repeat: true },
  { label: "→", send: "\x1b[C", name: "Arrow right", repeat: true },
];
const CTRL_KEYS: BarKey[] = [
  { label: "^C", send: "\x03", name: "Control C, interrupt" },
  { label: "^D", send: "\x04", name: "Control D, end of input" },
  { label: "^L", send: "\x0c", name: "Control L, clear screen" },
  { label: "^R", send: "\x12", name: "Control R, search history" },
  { label: "^Z", send: "\x1a", name: "Control Z, suspend" },
  { label: "^A", send: "\x01", name: "Control A, start of line" },
  { label: "^E", send: "\x05", name: "Control E, end of line" },
  { label: "^W", send: "\x17", name: "Control W, delete word" },
  { label: "^U", send: "\x15", name: "Control U, delete to start of line" },
];
const EDIT_KEYS: BarKey[] = [
  { label: "home", send: "\x1b[H", name: "Home" },
  { label: "end", send: "\x1b[F", name: "End" },
  { label: "pgup", send: "\x1b[5~", name: "Page up", repeat: true },
  { label: "pgdn", send: "\x1b[6~", name: "Page down", repeat: true },
  { label: "del", send: "\x1b[3~", name: "Forward delete", repeat: true },
  { label: "|", send: "|", name: "Pipe" },
  { label: "~", send: "~", name: "Tilde" },
  { label: "/", send: "/", name: "Slash" },
  { label: "-", send: "-", name: "Dash" },
];
const REPEAT_DELAY_MS = 400;
const REPEAT_EVERY_MS = 60;

type ViewHandle = { send(data: string): void; holdCtrl(held: boolean): void; blur(): void };

/**
 * The Chat's Terminals: a page of its own or docked below the active tab (`onClose` set), where it keeps
 * to one header row and rides the keyboard with the Chat's composer instead of making room for it.
 */
/** The Terminal's folder under its title; docked under the Chat it is left out, since the prompt shows it. */
const terminalSubtitle = (cwd: string | undefined, docked: boolean) => (docked ? undefined : cwd ? cwd.split(/[\\/]/).findLast(Boolean) || cwd : "This Chat");

type TerminalSheetProps = {
  hostId?: string;
  chatId?: string;
  selectedChatId?: string | null;
  newTerminal?: { chat: object; open(cwd?: string): Promise<void> };
  places?: TerminalPlace[];
  run?: TerminalRun;
  onClose?: () => void;
  onCount?: (count: number) => void;
};

function useTerminalCount(
  count: number | undefined,
  { onCount, onClose, opening, active, error }: Pick<TerminalSheetProps, "onCount" | "onClose"> & { opening: boolean; active?: string; error?: string },
) {
  const hadShell = useRef(false);
  useEffect(() => {
    if (count !== undefined) onCount?.(count);
  }, [count, onCount]);
  useEffect(() => {
    if (count) hadShell.current = true;
    if (count === 0 && hadShell.current && !opening && !active && !error) {
      hadShell.current = false;
      onClose?.();
    }
  }, [count, onClose, opening, active, error]);
}

export function TerminalSheet({ hostId, chatId, selectedChatId = chatId, newTerminal, places, run, onClose, onCount }: TerminalSheetProps) {
  const docked = !!onClose;
  const { colors } = useTheme();
  const styles = useStyles();
  const { client } = useSession();
  const insets = useSafeAreaInsets();
  const source = client && (!hostId || hostId === client.url) ? client : null;
  const { active, select: setActive, open: openShell, error, clearError, onList } = useSelectedTerminal(`${hostId ?? source?.url}|${chatId}`);
  const { terminals, setTerminals, refresh } = useTerminals(source, chatId, onList);
  const [opening, setOpening] = useState(false);
  const [ctrl, setCtrl] = useState(false);
  // The on-screen keyboard is up: the key bar offers to put it away (a tap on the Terminal brings it back).
  const keyboardUp = useKeyboardState((state) => state.isVisible);
  const [paused, setPaused] = useState(AppState.currentState !== "active");
  const [revision, setRevision] = useState(0);
  const view = useRef<ViewHandle>(null);
  const openedFirst = useRef(false);
  const shown = active ? terminals?.find((terminal) => terminal.id === active) : terminals?.at(-1);
  const multiple = (places?.length ?? 0) > 1;
  const { profiles, savingShell, chooseShell } = useTerminalProfiles(source, clearError);

  useFocusEffect(
    useCallback(() => {
      if (docked && AppState.currentState === "active") {
        setRevision((value) => value + 1);
        setPaused(false);
      }
      const subscription = AppState.addEventListener("change", (state) => {
        if (state !== "active") setPaused(true);
        else if (docked) {
          setRevision((value) => value + 1);
          setPaused(false);
        }
      });
      return () => {
        subscription.remove();
        setPaused(true);
      };
    }, [docked]),
  );

  const lastOpen = useRef({ pending: false, at: 0 });
  const open = useCallback(
    async (cwd?: string, command?: string, initial = false) => {
      if (!source || !chatId) return;
      if (command === undefined && (lastOpen.current.pending || Date.now() - lastOpen.current.at < DOUBLE_TAP_MS)) return;
      lastOpen.current = { pending: true, at: Date.now() };
      setOpening(true);
      const terminal = newTerminal && !initial && command === undefined ? await newTerminal.open(cwd) : await openShell(source, chatId, cwd, command, initial);
      lastOpen.current.pending = false;
      setOpening(false);
      if (terminal) setTerminals((current) => [...(current ?? []).filter((item) => item.id !== terminal.id), terminal]);
    },
    [source, chatId, setTerminals, openShell, newTerminal],
  );
  const { add, openFirst } = useTerminalPicker(selectedChatId, places, open, newTerminal?.chat);

  useTerminalCount(terminals?.length, { onCount, onClose, opening, active, error });

  const runCommand = useCallback(
    (command: string) => {
      openedFirst.current = true;
      void open(undefined, command);
    },
    [open],
  );
  useTerminalRuns(source?.url, chatId, run, runCommand);

  useEffect(() => {
    if (openedFirst.current || !terminals) return;
    openedFirst.current = true;
    if (!terminals.length && !active && !error) openFirst();
  }, [terminals, active, error, openFirst]);

  function close(terminal: TerminalInfo) {
    const end = async () => {
      try {
        await source?.call("terminal:close", [{ terminalId: terminal.id }]);
      } finally {
        await refresh();
      }
    };
    if (!terminal.busy) {
      void end();
      return;
    }
    confirmSheet(`End ${terminal.title}?`, "It is still running in this Terminal.", [
      { text: `End ${terminal.title}`, style: "destructive", onPress: () => void end() },
      { text: "Cancel", style: "cancel" },
    ]);
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.page, paddingTop: docked ? 0 : insets.top }}>
      <TerminalHeader
        title={shown?.title ?? "Terminal"}
        subtitle={terminalSubtitle(shown?.cwd, docked)}
        docked={docked}
        onClose={docked ? onClose : () => router.back()}
        onAdd={opening ? undefined : add}
      />
      {profiles && !docked && (
        <View style={{ paddingHorizontal: 16, paddingBottom: 8, gap: 4 }}>
          <PullDown
            style={{ alignSelf: "flex-start", marginLeft: -12 }}
            label="Shell for new Terminals"
            title="Shell for new Terminals"
            nativeTrigger={{
              systemImage: "terminal",
              title: profiles.shells.find((item) => item.file === profiles.selectedShell)?.label ?? "Automatic",
              disabled: savingShell,
            }}
            sections={[
              {
                items: [
                  { id: "automatic", title: `Automatic (${profiles.defaultShell})`, checked: profiles.selectedShell === null, disabled: savingShell },
                  ...profiles.shells.map((item) => ({
                    id: item.file,
                    title: `${item.label} (${item.file})`,
                    checked: profiles.selectedShell === item.file,
                    disabled: savingShell,
                  })),
                ],
              },
            ]}
            onSelect={(value) => void chooseShell(value === "automatic" ? "" : value)}
          >
            <Text style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
              New Terminals: {profiles.shells.find((item) => item.file === profiles.selectedShell)?.label ?? "Automatic"}
            </Text>
          </PullDown>
          <Text style={{ color: colors.ink3, fontSize: type.caption2, lineHeight: lineHeight.caption2 }}>Applies to new Terminals on this computer.</Text>
        </View>
      )}
      {terminals && terminalChipsShown(terminals, docked) && (
        <PageScroll
          horizontal
          contentInsetAdjustmentBehavior="never"
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ paddingHorizontal: space.gutter, paddingTop: 0, paddingBottom: 8, gap: space.md }}
        >
          {terminals.map((terminal) => {
            const selected = terminal.id === shown?.id;
            return (
              <View
                key={terminal.id}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  minHeight: 32,
                  borderRadius: radius.full,
                  borderCurve: "continuous",
                  paddingLeft: 12,
                  paddingRight: selected ? 4 : 12,
                  gap: 4,
                  backgroundColor: selected ? colors.surface : "transparent",
                  borderWidth: 1,
                  borderColor: selected ? colors.lineStrong : colors.line,
                }}
              >
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => setActive(terminal.id)}
                  hitSlop={{ top: hitSlopFor(lineHeight.footnote), bottom: hitSlopFor(lineHeight.footnote), left: 12, right: selected ? 2 : 12 }}
                >
                  <Text
                    numberOfLines={1}
                    style={{ color: selected ? colors.ink : colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontFamily: fonts.mono }}
                  >
                    {tabTitle(terminals, terminal)}
                    {multiple ? <Text style={{ color: colors.ink3, fontSize: type.caption2 }}> {terminal.label}</Text> : null}
                  </Text>
                </Pressable>
                {selected && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Close ${terminal.title}`}
                    onPress={() => close(terminal)}
                    hitSlop={hitSlopFor(28)}
                    style={({ pressed }) => ({ padding: 6, borderRadius: radius.full, backgroundColor: pressed ? colors.hover : "transparent" })}
                  >
                    <Icon icon={Cancel01Icon} size={16} tone="ink2" />
                  </Pressable>
                )}
              </View>
            );
          })}
        </PageScroll>
      )}
      <KeyboardAvoidingView enabled={!docked} behavior="padding" keyboardVerticalOffset={0} style={{ flex: 1, minHeight: 0 }}>
        <View collapsable={false} style={{ flex: 1, minHeight: 0 }}>
          {!source || !chatId ? (
            <Text style={[styles.muted, { padding: 16 }]}>Reconnect to this computer to open its Terminals.</Text>
          ) : error ? (
            <View style={{ padding: 16 }}>
              <ErrorNotice message={error} retryTitle="Try again" retry={add} />
            </View>
          ) : paused ? (
            <View style={{ padding: 16, gap: 16 }}>
              <Text style={styles.muted}>Paused while the app was hidden. The Terminal kept running on your computer.</Text>
              <PillButton
                title="Resume"
                onPress={() => {
                  setRevision((value) => value + 1);
                  setPaused(false);
                }}
              />
            </View>
          ) : shown ? (
            <TerminalView
              key={`${shown.id}:${revision}`}
              ref={view}
              client={source}
              terminal={shown}
              onCtrlUsed={() => setCtrl(false)}
              onInfo={(latest) => {
                const differs = (item: TerminalInfo) => item.id === latest.id && (item.title !== latest.title || item.busy !== latest.busy);
                setTerminals((current) => (current?.some(differs) ? current.map((item) => (differs(item) ? latest : item)) : current));
              }}
              onEnded={() => {
                setActive(null);
                void refresh();
              }}
            />
          ) : opening || active || !terminals ? (
            <Text style={[styles.muted, { padding: 16 }]}>Opening a Terminal…</Text>
          ) : (
            <EmptyState icon={ComputerTerminal01Icon} title="No Terminal open" />
          )}
        </View>
        {shown && !paused && (
          <KeyRow bottom={Math.max(insets.bottom, 6)}>
            {keyboardUp && (
              <KeyButton
                label="Hide keyboard"
                icon={KeyboardOffIcon}
                onPress={() => {
                  view.current?.blur();
                  Keyboard.dismiss();
                }}
              />
            )}
            <KeyButton
              label="ctrl"
              name="Control, for the next key"
              held={ctrl}
              onPress={() => {
                const next = !ctrl;
                setCtrl(next);
                view.current?.holdCtrl(next);
              }}
            />
            {MOVE_KEYS.map((key) => (
              <KeyButton key={key.label} label={key.label} name={key.name} repeat={key.repeat} onPress={() => view.current?.send(key.send)} />
            ))}
            <KeyGap />
            {CTRL_KEYS.map((key) => (
              <KeyButton key={key.label} label={key.label} name={key.name} onPress={() => view.current?.send(key.send)} />
            ))}
            <KeyGap />
            <KeyButton
              label="Paste"
              icon={ClipboardPasteIcon}
              onPress={() => {
                void Clipboard.getStringAsync().then((text) => {
                  if (text) view.current?.send(text);
                });
              }}
            />
            {EDIT_KEYS.map((key) => (
              <KeyButton key={key.label} label={key.label} name={key.name} repeat={key.repeat} onPress={() => view.current?.send(key.send)} />
            ))}
          </KeyRow>
        )}
      </KeyboardAvoidingView>
    </View>
  );
}

function KeyGap() {
  return <View style={{ width: 6 }} />;
}

function KeyButton({
  label,
  name,
  icon,
  onPress,
  held = false,
  repeat = false,
}: {
  label: string;
  name?: string;
  icon?: IconData;
  onPress(): void;
  held?: boolean;
  repeat?: boolean;
}) {
  const { colors } = useTheme();
  const timer = useRef<ReturnType<typeof setTimeout> | ReturnType<typeof setInterval> | null>(null);
  const press = useRef(onPress);
  useEffect(() => {
    press.current = onPress;
  });
  const stop = useCallback(() => {
    if (timer.current) clearInterval(timer.current as ReturnType<typeof setInterval>);
    timer.current = null;
  }, []);
  useEffect(() => stop, [stop]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name ?? label}
      accessibilityState={held ? { selected: true } : undefined}
      onPressIn={
        repeat
          ? () => {
              press.current();
              stop();
              timer.current = setTimeout(() => {
                timer.current = setInterval(() => press.current(), REPEAT_EVERY_MS);
              }, REPEAT_DELAY_MS);
            }
          : undefined
      }
      onPressOut={repeat ? stop : undefined}
      onPress={repeat ? undefined : onPress}
      hitSlop={{ top: hitSlopFor(34), bottom: hitSlopFor(34) }}
      style={({ pressed }) => ({
        minWidth: 40,
        minHeight: 34,
        paddingHorizontal: 8,
        borderRadius: radius.control,
        borderCurve: "continuous",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: held ? colors.accent : pressed ? colors.hover : colors.inset,
      })}
    >
      {icon ? (
        <Icon icon={icon} size={18} tone="ink2" />
      ) : (
        <Text style={{ color: held ? colors.onAccent : colors.ink, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontFamily: fonts.mono }}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

function TerminalView({
  ref,
  client,
  terminal,
  onEnded,
  onCtrlUsed,
  onInfo,
}: {
  ref: Ref<ViewHandle>;
  client: Client;
  terminal: TerminalInfo;
  onEnded(): void;
  onCtrlUsed(): void;
  onInfo(terminal: TerminalInfo): void;
}) {
  const { colors, scheme } = useTheme();
  const styles = useStyles();
  const theme = useMemo<TerminalTheme>(() => {
    return {
      scheme,
      background: colors.page,
      ink: colors.ink,
      ink3: colors.ink3,
      accent: colors.accent,
      ansi: [...colors.ansi],
      cursor: colors.cursor,
      selection: colors.selection,
    };
  }, [colors, scheme]);
  const latestTheme = useRef(theme);
  const view = useRef<DomWebViewRef>(null);
  const follower = useRef<TerminalFollower | null>(null);
  const ready = useRef(false);
  const queued = useRef<string[]>([]);
  const unwritten = useRef(new Map<number, () => void>());
  const writeId = useRef(0);
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const latestEnded = useRef(onEnded);
  const latestInfo = useRef(onInfo);
  useEffect(() => {
    latestEnded.current = onEnded;
    latestInfo.current = onInfo;
  }, [onEnded, onInfo]);

  const run = useCallback((script: string) => {
    if (!ready.current) {
      queued.current.push(script);
      return;
    }
    view.current?.injectJavaScript(`${script};true;`);
  }, []);

  // Settles once the page says xterm parsed it, or after a while without word (a reloaded page never answers).
  const draw = useCallback(
    (call: string, data: string) =>
      new Promise<void>((resolve) => {
        const id = ++writeId.current;
        const done = () => {
          clearTimeout(timer);
          unwritten.current.delete(id);
          resolve();
        };
        const timer = setTimeout(done, WRITE_ACK_MS);
        unwritten.current.set(id, done);
        run(`window.${call}(${scriptValue(data)},${id})`);
      }),
    [run],
  );
  const settleWrites = useCallback(() => {
    for (const done of unwritten.current.values()) done();
  }, []);

  useImperativeHandle(ref, () => ({
    send: (data) => follower.current?.send(data),
    holdCtrl: (held) => run(`window.terminalCtrl(${held})`),
    blur: () => run("window.terminalBlur()"),
  }));

  useEffect(() => {
    latestTheme.current = theme;
    run(`window.terminalTheme(${scriptValue(xtermTheme(theme))})`);
  }, [theme, run]);

  useEffect(() => {
    const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const file = new File(Paths.cache, `terminal-${token}.html`);
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      file.writeSync(createTerminalHtml(latestTheme.current));
      setUri(file.uri);
    });
    const current = followTerminal({
      terminalId: terminal.id,
      api: {
        read: (request) => client.call("terminal:read", [request]),
        input: (request) => client.call("terminal:input", [request]),
        resize: (request) => client.call("terminal:resize", [request]),
      },
      write: (data) => draw("terminalWrite", data),
      reset: (data) => draw("terminalReset", data),
      readLimit: PHONE_READ_LIMIT,
      ended: () => latestEnded.current(),
      info: (latest) => latestInfo.current(latest),
    });
    follower.current = current;
    return () => {
      cancelled = true;
      current.stop();
      settleWrites();
      follower.current = null;
      ready.current = false;
      queued.current = [];
      try {
        if (file.exists) file.delete();
      } catch {}
    };
  }, [client, terminal.id, draw, settleWrites]);

  function stopped() {
    ready.current = false;
    settleWrites();
    setFailed(true);
  }

  if (failed)
    return (
      <View style={{ padding: 16 }}>
        <ErrorNotice message="The Terminal view stopped. The Terminal is still running on your computer." retryTitle="Reload" retry={() => setFailed(false)} />
      </View>
    );
  if (!uri) return <Text style={[styles.muted, { padding: 16 }]}>Preparing Terminal…</Text>;
  return (
    <DomWebView
      key={uri}
      ref={view}
      source={{ uri }}
      style={{ flex: 1, backgroundColor: "transparent" }}
      containerStyle={{ flex: 1 }}
      useExpoModulesBridge={false}
      // The key bar replaces the WebView's own Previous/Next/Done bar above the keyboard.
      hideKeyboardAccessoryView
      scrollEnabled={false}
      bounces={false}
      automaticallyAdjustContentInsets={false}
      contentInsetAdjustmentBehavior="never"
      onMessage={(event) => {
        let message: TerminalViewMessage;
        try {
          message = JSON.parse(event.nativeEvent.data);
        } catch {
          return;
        }
        if (message.channel !== "milagre-terminal") return;
        if (message.event === "ready") {
          ready.current = true;
          for (const script of queued.current.splice(0)) view.current?.injectJavaScript(`${script};true;`);
          follower.current?.resize(message.cols, message.rows);
          view.current?.injectJavaScript("window.terminalFocus();true;");
        } else if (message.event === "input") follower.current?.send(message.data);
        else if (message.event === "resize") follower.current?.resize(message.cols, message.rows);
        else if (message.event === "ctrl-used") onCtrlUsed();
        else if (message.event === "wrote") unwritten.current.get(message.id)?.();
      }}
      onContentProcessDidTerminate={stopped}
      onRenderProcessGone={stopped}
    />
  );
}

const DOCK_MIN = 200;
const DOCK_MAX_SHARE = 0.6;
const DOCK_SHARE = 0.4;
/** Docked under the Chat, one Terminal needs no chip of its own: the header already names it. */
const terminalChipsShown = (terminals: readonly unknown[] | null | undefined, docked: boolean) => !!terminals?.length && !(docked && terminals.length === 1);
/** It rises and sinks with iOS's own sheet timing, as the iPad's side panels slide. */
const DOCK_SLIDE = { duration: duration.slow, easing: Easing.bezier(...easing.slide), reduceMotion: ReduceMotion.System };

function resizeGesture(height: SharedValue<number>, start: SharedValue<number>, max: number) {
  return Gesture.Pan()
    .onStart(() => start.set(height.get()))
    .onUpdate((event) => height.set(Math.min(max, Math.max(DOCK_MIN, start.get() - event.translationY))));
}

/**
 * The Chat's Terminals docked below it, as desktop's: the Chat above gives up the room, a drag on the grabber resizes it,
 * and the keyboard lifts it with the composer when either is typed into.
 */
export function TerminalDock({
  chatId,
  selectedChatId,
  newTerminal,
  places,
  open,
  keyboard,
  onHeight,
  onCount,
  onClose,
  onClosed,
}: {
  chatId: string;
  selectedChatId: string | null;
  newTerminal?: TerminalSheetProps["newTerminal"];
  open: boolean;
  places?: TerminalPlace[];
  /** The Terminal has the keyboard (see ChatPane): it rises with it, over the composer. */
  keyboard: boolean;
  onHeight?: (height: number) => void;
  onCount?: (count: number) => void;
  onClose: () => void;
  onClosed?: () => void;
}) {
  const { colors } = useTheme();
  const { client } = useSession();
  const scale = useMotionScale();
  const closed = useRef(onClosed);
  useEffect(() => {
    closed.current = onClosed;
  });
  const finishClosing = useCallback(() => closed.current?.(), []);
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(
      withTiming(open ? 1 : 0, scaledTiming(DOCK_SLIDE, scale), (finished) => {
        if (finished && !open) scheduleOnRN(finishClosing);
      }),
    );
  }, [open, progress, scale, finishClosing]);
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const max = Math.round(window.height * DOCK_MAX_SHARE);
  const height = useSharedValue(Math.max(DOCK_MIN, Math.round(window.height * DOCK_SHARE)));
  const start = useSharedValue(0);
  const resize = useMemo(() => resizeGesture(height, start, max), [height, start, max]);

  const sized = useAnimatedStyle(() => ({ height: Math.min(max, height.get()) }));
  const room = useAnimatedStyle(() => ({ height: Math.min(max, height.get()) * progress.get() }));
  return (
    // Lifted by the keyboard when it is typed into, over the composer; the composer rises past it otherwise.
    <KeyboardStickyView enabled={keyboard} offset={{ closed: 0, opened: Math.max(0, insets.bottom - 6) }}>
      <Animated.View style={[{ overflow: "hidden", justifyContent: "flex-start" }, room]}>
        <Animated.View
          onLayout={({ nativeEvent }) => onHeight?.(Math.round(nativeEvent.layout.height))}
          style={[{ borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.page }, sized]}
        >
          <GestureDetector gesture={resize}>
            <View accessibilityLabel="Resize Terminal" style={{ height: 12, alignItems: "center", justifyContent: "center" }}>
              <View style={{ width: 36, height: 5, borderRadius: radius.full, backgroundColor: colors.lineStrong }} />
            </View>
          </GestureDetector>
          <OwnHeader value={false}>
            <TerminalSheet
              key={`${client?.url}:${chatId}`}
              hostId={client?.url}
              chatId={chatId}
              selectedChatId={selectedChatId}
              newTerminal={newTerminal}
              places={places}
              onClose={onClose}
              onCount={onCount}
            />
          </OwnHeader>
        </Animated.View>
      </Animated.View>
    </KeyboardStickyView>
  );
}
