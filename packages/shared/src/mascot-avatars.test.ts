import assert from "node:assert/strict";
import test from "node:test";
import { examples, validateAvatar } from "open-bot-avatar";
import { MASCOT_AVATARS, ORCHESTRATOR_MASCOT, normalizeOrchestratorSettings } from "./orchestrator.mjs";
import { mascotDefinition } from "./mascot-avatars.ts";

test("every open-bot-avatar example is a mascot to pick, after Pebble", () => {
  assert.deepEqual(
    MASCOT_AVATARS.map((avatar) => [avatar.id, avatar.name]),
    [["pebble", "Pebble"], ...examples.map((example) => [example.id, example.name])],
  );
});

test("each picked avatar draws its own valid definition", () => {
  for (const avatar of MASCOT_AVATARS) {
    const definition = mascotDefinition(avatar.id);
    assert.equal(definition.id, avatar.id);
    assert.equal(validateAvatar(definition).ok, true, avatar.id);
  }
});

test("an unknown or missing avatar falls back to Pebble, in settings and when drawn", () => {
  assert.equal(normalizeOrchestratorSettings(null).mascotAvatar, "pebble");
  assert.equal(normalizeOrchestratorSettings({ mascotAvatar: "toaster" }).mascotAvatar, "pebble");
  assert.equal(normalizeOrchestratorSettings({ mascotAvatar: "mug" }).mascotAvatar, "mug");
  assert.equal(mascotDefinition("toaster").id, ORCHESTRATOR_MASCOT.id);
  assert.equal(mascotDefinition(undefined).id, ORCHESTRATOR_MASCOT.id);
});
