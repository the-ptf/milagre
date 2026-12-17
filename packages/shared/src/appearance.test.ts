import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_APPEARANCE, clampChatWidth, MONO_FONTS, UI_FONTS, fontStack, parseAppearance } from "./appearance.mjs";

test("provider icons default to original and retain a valid simplified choice", () => {
  assert.equal(parseAppearance({}).providerIcons, "original");
  assert.equal(parseAppearance({ providerIcons: "simplified" }).providerIcons, "simplified");
  assert.equal(parseAppearance({ providerIcons: "unknown" }).providerIcons, "original");
});

test("the composer defaults to expanded and keeps a valid compact choice", () => {
  assert.equal(parseAppearance({}).composer, "expanded");
  assert.equal(parseAppearance({ composer: "compact" }).composer, "compact");
  assert.equal(parseAppearance({ composer: "tiny" }).composer, "expanded");
});

test("parseAppearance keeps good fields and defaults bad ones", () => {
  assert.deepEqual(parseAppearance({ chatSize: "huge", motion: "fast", sidebarUsage: "compact" }), {
    ...DEFAULT_APPEARANCE,
    motion: "fast",
    sidebarUsage: "compact",
  });
  assert.deepEqual(parseAppearance({ sidebarUsage: "invalid" }), DEFAULT_APPEARANCE);
  assert.equal("sidebarRows" in parseAppearance({ sidebarRows: "edge" }), false, "List has one row style, so an old saved choice is dropped");
  assert.equal(DEFAULT_APPEARANCE.grain, "on", "film grain is on until turned off");
  assert.equal(parseAppearance({ grain: "off" }).grain, "off");
  assert.equal(parseAppearance({ grain: "maybe" }).grain, "on");
  assert.equal(DEFAULT_APPEARANCE.dots, "on", "background dots show until turned off");
  assert.equal(parseAppearance({ dots: "off" }).dots, "off");
  assert.equal(parseAppearance({ dots: "maybe" }).dots, "on");
  assert.deepEqual(parseAppearance(null), DEFAULT_APPEARANCE);
});

test("fontStack falls back to system unless bundled or installed", () => {
  const system = UI_FONTS[0].stack;
  assert.equal(UI_FONTS[0].id, "system");
  assert.equal(
    fontStack(UI_FONTS, "berkeley", () => false),
    system,
  );
  assert.equal(
    fontStack(UI_FONTS, "charter", () => false),
    system,
  );
  assert.ok(fontStack(MONO_FONTS, "jetbrains-mono", () => false).includes('"JetBrains Mono"'));
  assert.ok(fontStack(UI_FONTS, "charter", () => true).includes('"Charter"'));
});

test("custom chat width clamps to 600..2400 and defaults to 900", () => {
  assert.equal(parseAppearance({ chatWidth: "custom", chatWidthPx: 5000 }).chatWidthPx, 2400);
  assert.equal(parseAppearance({ chatWidth: "custom", chatWidthPx: 1100 }).chatWidthPx, 1100);
  assert.equal(parseAppearance({}).chatWidthPx, 900);
  assert.equal(clampChatWidth("x"), 900);
  assert.equal(clampChatWidth(300), 600);
});
