import { chrome } from "./design-tokens.ts";

export type WidthClass = "compact" | "regular" | "wide";

/** Below this (an iPhone, iPad Split View or Slide Over, a narrow Stage Manager window) the app is the phone stack. */
const REGULAR_WIDTH = 700;
/** From here (iPad landscape) the sidebar stays pinned beside the Chat; between the two it slides over as a card. */
const WIDE_WIDTH = 1080;
/** A landscape frame this tall (an unfolded iPhone Duo, not a phone on its side) pins the sidebar once the Chat keeps MIN_CHAT_BETWEEN beside it. */
const PINNED_MIN_HEIGHT = 600;
/** A foldable's inner screen (the iPhone Duo's, 669 at its short side, not its 466 cover) takes the iPad's layout however it is held. */
const INNER_SCREEN_MIN = 600;
const SIDEBAR_WIDTH = 320;
export const CARD_MARGIN = 12;
/** The toolbar row at the top of a resizable iPad window, which holds its window controls. */
const CONTROLS_ROW = 44;
/** The right panel (Changes, a PR, a simulator, designs) is a card this wide, docked beside the Chat or sliding over it. */
export const CHANGES_WIDTH = 420;
export const PANEL_MIN_WIDTH = 320;
export const DOCK_GUTTER = 12;
function dockSlot(panelWidth: number) {
  return DOCK_GUTTER + panelWidth + CARD_MARGIN;
}
const MIN_DOCKED_CHAT = 360;
const MIN_CHAT_BETWEEN = 500;
export const READING_WIDTH = 760;

export function widthClass(width: number, height = 0, foldable = false): WidthClass {
  if (width >= WIDE_WIDTH || (width > height && height >= PINNED_MIN_HEIGHT && width - SIDEBAR_WIDTH - CARD_MARGIN >= MIN_CHAT_BETWEEN)) return "wide";
  return width >= REGULAR_WIDTH || (foldable && Math.min(width, height) >= INNER_SCREEN_MIN) ? "regular" : "compact";
}

/** The phone's own layout: a compact window on a phone, the iPhone Duo's cover included. Every iPad window, and the Duo's inner screen, take the iPad's. */
export function phoneLayout(kind: WidthClass, pad: boolean) {
  return kind === "compact" && !pad;
}

/**
 * A window with a safe area at one side only, the iPhone Duo's sensor column, where iOS stands the navigation bar's
 * buttons and leaves the bar's top row to the title. A landscape iPhone keeps its bar at the top and has insets at both sides.
 */
export function barsInSideColumn({ left, right }: { left: number; right: number }) {
  return left > 0 !== right > 0;
}

/**
 * A navigation bar that fits inside the window's top safe area: the strip along the top of the iPhone Duo's upright
 * inner panel, where iOS stands the bar beside the clock. Elsewhere the bar sits below that area. A hidden header measures 0.
 */
export function barInTopStrip(top: number, headerHeight: number) {
  return headerHeight > 0 && headerHeight <= top;
}

/**
 * Where the Chat's bar ends, for the content, fade and toasts under it: the bottom of the top strip where the bar stands
 * in it; where its buttons stand in the side column, the bar iOS lays across the top for the title, which is taller than
 * a phone's; a bar's height below the status bar elsewhere.
 */
export function chatBarBottom({ top, header, column, strip }: { top: number; header: number; column: boolean; strip: boolean }) {
  if (strip) return top;
  if (column) return Math.max(header, top + chrome.header);
  return top + chrome.header;
}

export function rightDocks(width: number) {
  return widthClass(width) !== "compact" && width - dockSlot(CHANGES_WIDTH) >= MIN_DOCKED_CHAT;
}

export function clampPanelWidth(width: number, panelWidth: number) {
  const max = Math.max(PANEL_MIN_WIDTH, width - MIN_DOCKED_CHAT - DOCK_GUTTER - CARD_MARGIN);
  return Math.round(Math.min(max, Math.max(PANEL_MIN_WIDTH, panelWidth)));
}

export function cardTop(safeTop: number, windowed: boolean) {
  const top = Math.max(safeTop, CARD_MARGIN);
  return { top, controls: windowed ? Math.max(0, CONTROLS_ROW - top) : 0 };
}

/** A card's bottom margin is no deeper than its top one; what it holds keeps clear of the home indicator below it. */
export function cardBottom(safeBottom: number, top: number) {
  const bottom = Math.min(Math.max(safeBottom, CARD_MARGIN), top);
  return { bottom, inset: Math.max(0, safeBottom - bottom) };
}
