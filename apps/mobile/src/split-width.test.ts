import { test } from "node:test";
import assert from "node:assert/strict";
import { cardBottom, cardTop, chatAreaWidth, clampPanelWidth, rightDocks, sidebarFits, widthClass } from "./split-width.ts";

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
  assert.equal(widthClass(578, 951), "compact", "iPhone Duo unfolded and turned upright");
  assert.equal(widthClass(788, 402), "regular", "iPhone landscape, less its camera insets");
  assert.equal(widthClass(744, 1133), "regular", "iPad mini portrait");
  assert.equal(widthClass(1024, 1366), "regular", "13-inch iPad portrait");
});

test("the pinned sidebar narrows the Chat", () => {
  assert.equal(chatAreaWidth(1366, true), 1034);
  assert.equal(chatAreaWidth(1366, false), 1366);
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

test("the pinned sidebar gives way to the docked panel only when the Chat would get too narrow", () => {
  assert.equal(sidebarFits(1194, false), true, "nothing docked");
  assert.equal(sidebarFits(1194, true), false, "11-inch iPad landscape");
  assert.equal(sidebarFits(1366, true), true, "13-inch iPad landscape");
});

test("a dragged panel keeps between its minimum and a phone-wide Chat", () => {
  assert.equal(clampPanelWidth(1194, 200), 320, "never narrower than the minimum");
  assert.equal(clampPanelWidth(1194, 2000), 810, "the Chat keeps 360 pt");
  assert.equal(clampPanelWidth(1366, 500.4), 500);
});

test("a wider panel makes the pinned sidebar give way sooner", () => {
  assert.equal(sidebarFits(1366, true, 420), true);
  assert.equal(sidebarFits(1366, true, 600), false);
});
