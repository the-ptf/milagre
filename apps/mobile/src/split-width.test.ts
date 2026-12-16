import { test } from "node:test";
import assert from "node:assert/strict";
import { barInTopStrip, barsInSideColumn, chatBarBottom, cardBottom, cardTop, clampPanelWidth, phoneLayout, rightDocks, widthClass } from "./split-width.ts";

test("phones and narrow iPad windows keep the phone stack", () => {
  assert.equal(widthClass(402), "compact", "iPhone");
  assert.equal(widthClass(678), "compact", "half of a 13-inch iPad in landscape Split View");
  assert.equal(widthClass(375), "compact", "Slide Over");
});

test("iPad portrait slides the sidebar over and landscape pins it", () => {
  assert.equal(widthClass(744), "regular", "iPad mini portrait");
  assert.equal(widthClass(1024), "regular", "13-inch iPad portrait");
  assert.equal(widthClass(1133), "wide", "iPad mini landscape");
  assert.equal(widthClass(1366), "wide", "13-inch iPad landscape");
});

test("a tall landscape frame pins the sidebar, a phone on its side does not", () => {
  assert.equal(widthClass(867, 669), "wide", "iPhone Duo unfolded, less its sensor column");
  assert.equal(widthClass(788, 402), "regular", "iPhone landscape, less its camera insets");
  assert.equal(widthClass(744, 1133), "regular", "iPad mini portrait");
  assert.equal(widthClass(1024, 1366), "regular", "13-inch iPad portrait");
});

test("the iPhone Duo takes the iPad's layout on its inner screen and the phone's on its cover, live as it folds", () => {
  const duo = (width: number, height: number) => phoneLayout(widthClass(width, height, true), false);
  assert.equal(duo(405, 678), true, "folded: the cover less its sensor column");
  assert.equal(duo(617, 466), true, "folded and turned on its side, or Tent, which shows the cover");
  assert.equal(duo(867, 669), false, "Book or Open, less its sensor column");
  assert.equal(duo(669, 951), false, "Laptop: the inner screen held upright");
  assert.equal(widthClass(669, 951, true), "regular", "Laptop slides the sidebar over as a card, as a portrait iPad mini does");
  assert.equal(phoneLayout(widthClass(669, 951), false), true, "a window this size on a phone that doesn't fold");
  assert.equal(phoneLayout(widthClass(402, 874), false), true, "iPhone");
  assert.equal(phoneLayout(widthClass(375), true), false, "iPad Slide Over keeps the iPad's layout");
  assert.equal(widthClass(678, 1024), "compact", "an iPad's window keeps the 700 cut-off");
  assert.equal(phoneLayout(widthClass(1366, 1024), true), false, "iPad landscape");
});

test("only the iPhone Duo's sensor column takes the navigation bar's buttons", () => {
  assert.equal(barsInSideColumn({ left: 0, right: 61 }), true, "iPhone Duo cover");
  assert.equal(barsInSideColumn({ left: 61, right: 0 }), true, "iPhone Duo turned the other way");
  assert.equal(barsInSideColumn({ left: 0, right: 0 }), false, "iPhone portrait");
  assert.equal(barsInSideColumn({ left: 59, right: 59 }), false, "iPhone landscape, camera insets at both sides");
});

test("only the iPhone Duo's upright inner panel stands the navigation bar in the top strip", () => {
  assert.equal(barInTopStrip(82, 82), true, "iPhone Duo inner panel, bar beside the clock");
  assert.equal(barInTopStrip(62, 116), false, "iPhone, bar below the status bar");
  assert.equal(barInTopStrip(82, 0), false, "hidden header");
  assert.equal(barInTopStrip(0, 52), false, "no top safe area");
});

test("the Chat's content clears the bar wherever iOS stands it", () => {
  assert.equal(chatBarBottom({ top: 62, header: 116, column: false, strip: false }), 114, "iPhone, a bar under the status bar");
  assert.equal(chatBarBottom({ top: 82, header: 82, column: false, strip: true }), 82, "iPhone Duo upright inner panel, bar in the top strip");
  assert.equal(chatBarBottom({ top: 0, header: 82, column: true, strip: false }), 82, "iPhone Duo cover or landscape inner panel, title bar over the content");
  assert.equal(chatBarBottom({ top: 0, header: 0, column: true, strip: false }), 52, "side column before the header is measured");
});

test("a card reaches the top as it reaches the bottom, clear of a window's controls", () => {
  assert.deepEqual(cardTop(24, false), { top: 24, controls: 0 }, "full screen: just under the status bar");
  assert.deepEqual(cardTop(0, false), { top: 12, controls: 0 }, "no status bar: a margin from the edge");
  assert.deepEqual(cardTop(0, true), { top: 12, controls: 32 }, "resizable window: content below the controls");
  assert.deepEqual(cardTop(24, true), { top: 24, controls: 20 });
});

test("a card's bottom margin matches its top, its content clear of the home indicator", () => {
  assert.deepEqual(cardBottom(20, 24), { bottom: 20, inset: 0 }, "iPad: above the home indicator");
  assert.deepEqual(cardBottom(0, 24), { bottom: 12, inset: 0 }, "no home indicator: a margin from the edge");
  assert.deepEqual(cardBottom(34, 12), { bottom: 12, inset: 22 }, "iPhone Duo unfolded: no status bar above, the home indicator below");
});

test("the right panel docks beside the Chat wherever the Chat keeps a phone's width", () => {
  assert.equal(rightDocks(402), false, "iPhone: a page over the Chat");
  assert.equal(rightDocks(744), false, "iPad mini portrait: a card over the Chat");
  assert.equal(rightDocks(820), true, "11-inch iPad portrait");
  assert.equal(rightDocks(1366), true, "13-inch iPad landscape");
});

test("a dragged panel keeps between its minimum and a phone-wide Chat", () => {
  assert.equal(clampPanelWidth(1194, 200), 320, "never narrower than the minimum");
  assert.equal(clampPanelWidth(1194, 2000), 810, "the Chat keeps 360 pt");
  assert.equal(clampPanelWidth(1366, 500.4), 500);
});
