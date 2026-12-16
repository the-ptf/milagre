import assert from "node:assert/strict";
import { test } from "node:test";
import { createGlassesIdeas } from "./glasses-ideas.ts";

const HALF_HOUR = 30 * 60_000;

function glasses() {
  let now = 0;
  const ideas = createGlassesIdeas(() => now);
  const sent: (string | null)[] = [];
  const spoken: string[] = [];
  const ask = (id: string, speak: () => Promise<boolean> = async () => true, idle = () => true) =>
    ideas.announce({ id, line: "I have an idea. Want me to do it?" }, { idle, chime: async () => {}, speak: (line) => (spoken.push(line), speak()) });
  const say = (text: string) => ideas.heard(text, { status: () => "Two tasks are running.", send: async (idea) => (sent.push(idea), "On it.") });
  return { ask, say, sent, spoken, later: (ms: number) => (now += ms) };
}

test("an okay after asking what's running answers that, not the idea asked before it", async () => {
  const { ask, say, sent } = glasses();
  await ask("glasses-status");
  assert.equal(await say("what is running?"), "Two tasks are running.");
  await say("okay");
  assert.deepEqual(sent, [null]);
});

test("a yes goes with the idea only once its question played, and an unheard one is asked again half an hour later", async () => {
  const { ask, say, sent, spoken, later } = glasses();
  await ask("glasses-unheard", async () => false);
  await say("yes");
  await ask("glasses-unheard");
  assert.equal(spoken.length, 1);
  later(HALF_HOUR);
  await ask("glasses-unheard", () => Promise.reject(new Error("no speech")));
  await say("yes");
  later(HALF_HOUR);
  await ask("glasses-unheard");
  await say("yes");
  assert.deepEqual(sent, [null, null, "glasses-unheard"]);
  assert.equal(spoken.length, 3);
});

test("a board prompt that opened while the idea was said takes the next words", async () => {
  const { ask, say, sent } = glasses();
  let open = false;
  await ask(
    "glasses-prompt",
    async () => (open = true),
    () => !open,
  );
  await say("yes");
  assert.deepEqual(sent, [null]);
});
