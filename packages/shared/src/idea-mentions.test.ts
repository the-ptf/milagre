import assert from "node:assert/strict";
import test from "node:test";
import { claimIdea, createIdeaAsk, ideaToBringUp, mentionWhenQuiet } from "./idea-mentions.ts";
import { normalizeOrchestratorMessage, normalizeOrchestratorSettings, type OrchestratorMessage } from "./orchestrator.mjs";

const idea = (id: string, status = "open"): OrchestratorMessage =>
  normalizeOrchestratorMessage({
    id,
    at: 1,
    role: "bot",
    kind: "idea",
    text: "The same crash is on iPad.",
    idea: { id: `${id}-idea`, title: "Fix it on iPad", brief: "Fix it.", source: "follow-up", projectPath: "/p/app", status },
  })!;

test("the newest open idea is brought up, once, in the call's language, and only when nothing waits on the owner", () => {
  const settings = normalizeOrchestratorSettings({ callLanguage: "en" });
  const messages = [idea("first"), idea("second"), idea("third", "dismissed")];
  assert.deepEqual(ideaToBringUp(messages, settings, 0), { id: "second", line: "I have an idea. The same crash is on iPad. Want me to do it?" });
  assert.match(ideaToBringUp(messages, { ...settings, callLanguage: "pt" }, 0)!.line, /Quer que eu faça\?$/);
  assert.equal(ideaToBringUp(messages, settings, 1), null);
  assert.equal(ideaToBringUp(messages, { ...settings, ideasVoice: false }, 0), null);
  assert.equal(claimIdea("second"), true);
  assert.equal(claimIdea("second"), false);
  assert.equal(ideaToBringUp(messages, settings, 0)?.id, "first");
});

test("an idea waits for quiet, tries again while the caller is busy, and stops once said or cancelled", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const outcomes: ("busy" | "said")[] = ["busy", "said", "said"];
  let tried = 0;
  mentionWhenQuiet(() => outcomes[tried++]!, 1000);
  t.mock.timers.tick(999);
  assert.equal(tried, 0);
  t.mock.timers.tick(1);
  assert.equal(tried, 1);
  t.mock.timers.tick(5000);
  assert.equal(tried, 2);
  mentionWhenQuiet(() => outcomes[tried++]!, 1000)();
  t.mock.timers.tick(5000);
  assert.equal(tried, 2);
});

test("Glasses mode's question takes only the next words, for two minutes, and the next idea waits half an hour", () => {
  let now = 0;
  const asked = createIdeaAsk(() => now);
  assert.equal(asked.free(), true);
  assert.equal(asked.take(), null);
  asked.ask("i1");
  assert.equal(asked.free(), false);
  assert.equal(asked.take(), "i1");
  assert.equal(asked.take(), null);
  asked.ask("i2");
  now += 3 * 60_000;
  assert.equal(asked.take(), null);
  now += 30 * 60_000;
  assert.equal(asked.free(), true);
});
