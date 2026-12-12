import type { PageElement } from "./page-comments.mjs";

export type PagePin = {
  n: number;
  id?: string;
  selector: string;
  point?: { x: number; y: number };
  text: string;
  state: "pending" | "open" | "resolved";
  note?: string;
  hide?: boolean;
};

/** A script that evaluates to a promise of the element the user picks on the page, null if cancelled, undefined if replaced. */
export function pagePickScript(accent?: string): string;
export const PAGE_PICK_CANCEL: string;
/** The element at a point given as fractions of the viewport, or null. */
export function pageDescribeAtScript(x: number, y: number): string;
/** The element holding a box drawn on the page, given as fractions of the viewport, with `area` set. */
export function pageDescribeAreaScript(x: number, y: number, width: number, height: number): string;
export function pagePinsScript(pins: PagePin[], colors?: { accent?: string; green?: string; ink?: string; onInk?: string; showResolved?: boolean }): string;
export function pagePinsHidden(hidden: boolean): string;
export type { PageElement };

export type PagePinPosition = { id: string; x: number; y: number; width: number; height: number };
export function pagePinPositionsScript(pins: Pick<PagePin, "id" | "selector" | "point">[]): string;
