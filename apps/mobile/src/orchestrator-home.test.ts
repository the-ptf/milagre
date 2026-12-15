import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseOrchestratorHome, lastAngeloBoard, rememberAngeloView, shownOrchestratorHost, type OrchestratorReading } from "./orchestrator-home.ts";

test("Angelo restores the Board column by home computer across connections until Chat takes focus", () => {
  const first = { hostId: "mac" };
  const reconnected = { hostId: "mac" };
  assert.equal(lastAngeloBoard(first.hostId, false), undefined);
  rememberAngeloView(first.hostId, "review");
  assert.equal(lastAngeloBoard(reconnected.hostId, false), "review");
  assert.equal(lastAngeloBoard(reconnected.hostId, true), undefined);
  assert.equal(lastAngeloBoard("other", false), undefined);
  rememberAngeloView(reconnected.hostId, null);
  assert.equal(lastAngeloBoard(first.hostId, false), undefined);
});

const choose = (saved: string | null, current: string | null, readings: Record<string, OrchestratorReading>, reachable: string[] = Object.keys(readings)) =>
  chooseOrchestratorHome({ saved, current, reachable: (id) => reachable.includes(id), enabled: (id) => readings[id] });

test("the first computer whose Orchestrator reads as on becomes the home", () => {
  assert.equal(choose(null, "mac", { mac: true }), "mac");
  assert.equal(choose(null, "santo", { santo: false }), null);
  assert.equal(choose(null, "santo", { santo: undefined }), null);
  assert.equal(choose(null, null, {}), null);
});

test("opening a Chat on another computer keeps the home", () => {
  assert.equal(choose("mac", "santo", { mac: true, santo: false }), "mac");
  assert.equal(choose("mac", "santo", { mac: true, santo: true }), "mac");
  assert.equal(choose("mac", "santo", { mac: undefined, santo: true }), "mac");
  assert.equal(choose("mac", "mac", { mac: false }), "mac");
});

test("the home moves when it is off and the open computer's Orchestrator is on", () => {
  assert.equal(choose("mac", "santo", { mac: false, santo: true }), "santo");
  assert.equal(choose("mac", "santo", { mac: false, santo: false }), "mac");
  assert.equal(choose("mac", "santo", { mac: false, santo: undefined }), "mac");
});

test("a home the phone can no longer reach gives way to an open computer that has it on", () => {
  assert.equal(choose("mac", "santo", { santo: true }, ["santo"]), "santo");
  assert.equal(choose("mac", "santo", { santo: false }, ["santo"]), "mac");
  assert.equal(choose("mac", null, {}, []), "mac");
});

test("Angelo shows its home's conversation whatever Chat is open, and the open computer's only when the home is out of reach", () => {
  const reachable = (hostId: string) => hostId !== "gone";
  assert.equal(shownOrchestratorHost("home", "other", reachable), "home", "a Chat open on another computer doesn't move Angelo");
  assert.equal(shownOrchestratorHost("gone", "other", reachable), "other");
  assert.equal(shownOrchestratorHost(null, "other", reachable), "other");
  assert.equal(shownOrchestratorHost(null, null, reachable), null);
});
