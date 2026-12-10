import { useIsFocused, useNavigation } from "expo-router";
import { Fragment, use, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { View, useWindowDimensions, type ViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowLeft01Icon, Cancel01Icon } from "./icon-data";
import type { IconData } from "./icons";
import { HeaderAction, HeaderActionAxis, HeaderActionGroup } from "./primitives/header-action-group";
import {
  createRailStore,
  panelRail,
  RAIL_ACTIONS,
  RAIL_BOTTOM,
  RAIL_MIN_WIDTH,
  RAIL_NAVIGATION,
  RailContext,
  RailOwner,
  shownRailEntries,
  useNewRailOwner,
  useRailPublish,
  useScopedRail,
  type RailStore,
} from "./rail-store";
import { useFrame } from "./safe-frame";
import { usePanelScreen } from "./side-panels";
import { widthClass } from "./split-width";

/** Where the rail's buttons start, below the status items in the column: under the camera on the cover, without it unfolded. */
const RAIL_TOP = { cover: 164, unfolded: 112 };
/** How far left of the safe-area column's middle the system centres the status items, which the rail's buttons line up under. */
const RAIL_SHIFT = 6;
const RAIL_GAP = 8;
const RAIL_BUTTON = 44;

const root = createRailStore();

/** Whether the window has a side rail: a safe-area column beside the screens wide enough for buttons. */
export function useHasRail() {
  return useFrame().right >= RAIL_MIN_WIDTH;
}

function useRailTop() {
  const window = useWindowDimensions();
  return window.height > window.width ? RAIL_TOP.cover : RAIL_TOP.unfolded;
}

/** How many buttons fit in the actions group under one navigation group on the window rail; 0 without a rail or when not `used`. */
export function useRailRoom(used = true) {
  const rail = useHasRail();
  const top = useRailTop();
  const { height } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  if (!rail || !used) return 0;
  return Math.max(0, Math.floor((height - top - bottom - RAIL_BUTTON - 2 * RAIL_GAP) / RAIL_BUTTON));
}

/** Whether a screen's actions sit on the rail, so its header keeps no room for them. */
export function useRailTaken() {
  return useSyncExternalStore(root.subscribe, root.entries).length > 0;
}

/**
 * Puts `node` on the nearest rail: the enclosing sheet's or full-screen page's, else the window's while its screen is
 * focused. Returns whether it went on a rail.
 */
export function useRailItems(node: ReactNode, order = RAIL_ACTIONS) {
  const scope = use(RailContext);
  const window = useHasRail();
  const focused = useIsFocused();
  useRailPublish(scope?.store ?? null, node, order, !!scope?.on);
  useRailPublish(root, node, order, !scope && window && focused);
  return scope ? scope.on : window;
}

export type RailButton = { label: string; icon: IconData; onPress?: () => void; disabled?: boolean; badge?: ReactNode };

function RailButtons({ buttons }: { buttons: RailButton[] }) {
  return (
    <HeaderActionGroup>
      {buttons.map((button) => (
        <View key={button.label}>
          <HeaderAction label={button.label} icon={button.icon} onPress={button.onPress} disabled={button.disabled} />
          {button.badge}
        </View>
      ))}
    </HeaderActionGroup>
  );
}

/** A screen's header buttons: down the nearest side rail where there is one, else `children`, its native toolbar. */
export function RailToolbar({ buttons, rail, order, children }: { buttons?: RailButton[]; rail?: ReactNode; order?: number; children: ReactNode }) {
  const node = rail ?? (buttons?.length ? <RailButtons buttons={buttons} /> : null);
  return useRailItems(node, order) ? null : children;
}

function RailColumn({ store, top, lead }: { store: RailStore; top: number; lead?: ReactNode }) {
  const shown = shownRailEntries(useSyncExternalStore(store.subscribe, store.entries));
  const { bottom } = useSafeAreaInsets();
  if (!shown.length && !lead) return null;
  const foot = shown.filter((entry) => entry.order >= RAIL_BOTTOM);
  const entries = (list: typeof shown) => list.map((entry) => <Fragment key={entry.id}>{entry.node}</Fragment>);
  return (
    <HeaderActionAxis value="column">
      <View style={{ marginTop: top, marginRight: RAIL_SHIFT * 2, alignItems: "center", gap: RAIL_GAP }}>
        {lead}
        {entries(shown.filter((entry) => entry.order < RAIL_BOTTOM))}
      </View>
      {foot.length > 0 && (
        <View
          pointerEvents="box-none"
          style={{ position: "absolute", left: 0, right: RAIL_SHIFT * 2, bottom: bottom + RAIL_GAP * 2, alignItems: "center", gap: RAIL_GAP }}
        >
          {entries(foot)}
        </View>
      )}
    </HeaderActionAxis>
  );
}

/** The window rail: the top screen's navigation and actions down the column, or an open side panel's Close and buttons. */
export function SideRail() {
  const top = useRailTop();
  const { open, show } = usePanelScreen();
  if (open) return <RailColumn store={panelRail} top={top} lead={<RailNavButton kind="close" onPress={() => show(null)} />} />;
  return <RailColumn store={root} top={top} />;
}

/** One navigation button on a rail, in the glass the Chat's actions use. */
export function RailNavButton({ kind, onPress }: { kind: "back" | "close"; onPress: () => void }) {
  return (
    <HeaderActionGroup>
      <HeaderAction label={kind === "back" ? "Back" : "Close"} icon={kind === "back" ? ArrowLeft01Icon : Cancel01Icon} onPress={onPress} />
    </HeaderActionGroup>
  );
}

function RootNavigation({ onBack }: { onBack: () => void }) {
  const navigation = useNavigation();
  const [below, setBelow] = useState(false);
  useEffect(() => {
    const check = () => setBelow(navigation.canGoBack());
    check();
    return navigation.addListener("state", check);
  }, [navigation]);
  useRailItems(
    useMemo(() => (below ? <RailNavButton kind="back" onPress={onBack} /> : null), [below, onBack]),
    RAIL_NAVIGATION,
  );
  return null;
}

/** A screen of the window's Stack: owns its rail buttons, and puts Back there while it lies over another page. */
export function RailScreen({ onBack, children }: { onBack?: () => void; children: ReactNode }) {
  const owner = useNewRailOwner();
  return (
    <RailOwner.Provider value={owner}>
      {onBack && <RootNavigation onBack={onBack} />}
      {children}
    </RailOwner.Provider>
  );
}

function ScopedNavigation({ kind, onPress }: { kind: "back" | "close"; onPress: () => void }) {
  useScopedRail(
    useMemo(() => <RailNavButton kind={kind} onPress={onPress} />, [kind, onPress]),
    RAIL_NAVIGATION,
  );
  return null;
}

/** A page of a sheet's own Stack: owns its rail buttons, with Back, or Close on its first page. */
export function SheetRailScreen({ nav, children }: { nav?: { kind: "back" | "close"; onPress: () => void }; children: ReactNode }) {
  const owner = useNewRailOwner();
  return (
    <RailOwner.Provider value={owner}>
      {nav && <ScopedNavigation kind={nav.kind} onPress={nav.onPress} />}
      {children}
    </RailOwner.Provider>
  );
}

/** Whether the enclosing sheet or full-screen page draws a rail. */
export function useScopedRailOn() {
  return !!use(RailContext)?.on;
}

/**
 * A sheet or full-screen page's own rail, in the side column it lies over: on the iPhone Duo's cover a sheet spans the
 * window, so its Close, Back and actions go down the column under the status items, as the system's vertical bars do.
 * A sheet standing beside the column (the inner display) keeps them in its header. `pad` keeps the content out of the
 * column for a full-screen page that doesn't do so itself.
 */
export function RailHost({ kind, fit, pad, children }: { kind: "sheet" | "full"; fit?: boolean; pad?: boolean; children: ReactNode }) {
  const frame = useFrame();
  const fullTop = useRailTop();
  const [store] = useState(createRailStore);
  const [sheetTop, setSheetTop] = useState<number | null>(null);
  const ref = useRef<ViewInstance | null>(null);
  const on = frame.right >= RAIL_MIN_WIDTH && (kind === "full" || widthClass(frame.width) === "compact");
  const value = useMemo(() => ({ store, on }), [store, on]);
  const top = kind === "full" ? fullTop : sheetTop;
  return (
    <RailContext.Provider value={value}>
      <View
        ref={ref}
        style={fit ? undefined : { flex: 1 }}
        onLayout={kind === "sheet" ? () => ref.current?.measureInWindow((_x, y) => setSheetTop(Math.max(RAIL_GAP * 2, RAIL_TOP.cover - y))) : undefined}
      >
        {pad ? <View style={{ flex: 1, paddingLeft: frame.left, paddingRight: frame.right }}>{children}</View> : children}
        {on && top !== null && (
          <View pointerEvents="box-none" style={{ position: "absolute", top: 0, bottom: 0, right: 0, width: frame.right }}>
            <RailColumn store={store} top={top} />
          </View>
        )}
      </View>
    </RailContext.Provider>
  );
}
