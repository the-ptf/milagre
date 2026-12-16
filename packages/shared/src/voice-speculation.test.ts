import assert from "node:assert/strict";
import test from "node:test";
import { dropEarly, openGate, sendTurn } from "./voice-speculation.ts";
import { holdThinking, speakReply, spokenRequest, type CallRefs } from "./voice-turns.ts";

function call(): CallRefs {
  return {
    live: { current: "listening" },
    waiting: { current: null },
    held: { current: null },
    callRef: { current: "call-1" },
    spokenText: { current: "" },
    playback: { current: null },
    cue: { current: null },
  };
}

function hold() {
  let release = () => {};
  const waited = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait: () => waited, release: () => release() };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function turnFor(refs: CallRefs, request: ReturnType<typeof spokenRequest>, words: string) {
  const sent: { heard: string; holdMs?: number }[] = [];
  const events: string[] = [];
  const done = sendTurn({
    ended: request.end(Promise.resolve(words)),
    request,
    interrupted: false,
    refs,
    messages: () => [],
    response: () => ({ speaker: () => ({ add: () => {}, finish: () => {} }), acknowledge: () => events.push("open") }),
    send: (heard, holdMs) => {
      sent.push({ heard, ...(holdMs !== undefined && { holdMs }) });
      if (refs.live.current !== "muted") refs.live.current = "thinking";
      refs.waiting.current = { after: new Set(), spoken: "", ...(holdMs !== undefined && { gated: true }) };
    },
    carryOn: () => events.push("carry on"),
  });
  return { sent, events, done };
}

test("a finished turn goes out before the continuation hold ends, and opens once the hold passes", async () => {
  const refs = call();
  const gate = hold();
  const request = spokenRequest({ holdMs: 900, wait: gate.wait });
  const turn = turnFor(refs, request, "what is running?");
  await settle();
  assert.deepEqual(turn.sent, [{ heard: "what is running?", holdMs: 900 }]);
  assert.deepEqual(turn.events, []);
  gate.release();
  await turn.done;
  assert.equal(refs.waiting.current?.gated, false);
  assert.deepEqual(turn.events, ["open"]);
});

test("an early message's answer waits for the hold, then plays what came", () => {
  const refs = call();
  refs.live.current = "thinking";
  refs.waiting.current = { after: new Set(), spoken: "", gated: true };
  const said: string[] = [];
  const speaker = () => ({ add: (text: string) => said.push(text), finish: () => {} });
  const messages = [{ id: "u1", role: "user", text: "status?", call: "call-1", replyDraft: "Two tasks are running," }];
  speakReply(messages, refs, speaker);
  assert.deepEqual(said, []);
  assert.equal(openGate(messages, refs, speaker, refs.waiting.current), true);
  assert.deepEqual(said, ["Two tasks are running,"]);
});

test("speaking again during the hold stops the early message and sends the joined words next", async () => {
  const refs = call();
  const gate = hold();
  const request = spokenRequest({ holdMs: 900, wait: gate.wait });
  const first = turnFor(refs, request, "Which PRs were merged");
  await settle();
  assert.equal(holdThinking(refs), true);
  assert.equal(request.resume(), true);
  const stopped: string[] = [];
  dropEarly(refs, () => {
    stopped.push("early");
    refs.held.current = null;
  });
  assert.deepEqual(stopped, ["early"]);
  gate.release();
  await first.done;
  assert.deepEqual(first.events, []);
  assert.equal(refs.waiting.current, null);
  const next = turnFor(refs, request, "in the last day?");
  await next.done;
  assert.deepEqual(next.sent[0], { heard: "Which PRs were merged in the last day?", holdMs: 900 });
});

test("muting during the hold still lets the early answer play once unmuted, without a short word", async () => {
  const refs = call();
  const gate = hold();
  const request = spokenRequest({ holdMs: 900, wait: gate.wait });
  const turn = turnFor(refs, request, "what is running?");
  await settle();
  refs.live.current = "muted";
  request.clear();
  gate.release();
  await turn.done;
  assert.equal(refs.waiting.current?.gated, false);
  assert.deepEqual(turn.events, []);
});

test("a noise over the hold leaves a waiting answer alone", () => {
  const refs = call();
  refs.held.current = { after: new Set(), spoken: "" };
  let stopped = false;
  dropEarly(refs, () => (stopped = true));
  assert.equal(stopped, false);
});

test("filler is never sent early and carries the call on once the hold passes", async () => {
  const refs = call();
  const request = spokenRequest({ holdMs: 0, wait: () => Promise.resolve() });
  const turn = turnFor(refs, request, "hmm");
  await turn.done;
  assert.deepEqual(turn.sent, []);
  assert.deepEqual(turn.events, ["carry on"]);
});

test("an answer to an idea goes out only after its continuation hold, since a yes can't be taken back", async () => {
  const refs = { ...call(), askedIdea: { current: "i1" } };
  const gate = hold();
  const turn = turnFor(refs, spokenRequest({ holdMs: 900, wait: gate.wait }), "yes");
  await settle();
  assert.deepEqual(turn.sent, []);
  gate.release();
  await turn.done;
  assert.deepEqual(turn.sent, [{ heard: "yes" }]);
});
