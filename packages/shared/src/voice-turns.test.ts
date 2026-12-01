import assert from "node:assert/strict";
import test from "node:test";
import {
  FRAME,
  createEchoGate,
  createTurnTracker,
  earlyTranscript,
  heardOwnVoice,
  onlyFiller,
  speakReply,
  speechSentences,
  replyTimeout,
  unsaid,
  type CallRefs,
  type CallWaiting,
} from "./voice-turns.ts";
import { speakableDraft, spokenAnswer } from "./orchestrator-voice.mjs";

const frame = (level: number) => new Float32Array(FRAME).fill(level);

test("heardOwnVoice catches the assistant's words coming back, even cut off, and lets a real interruption through", () => {
  assert.equal(heardOwnVoice("on it.", "On it: What is the status of the RD events project"), true);
  assert.equal(heardOwnVoice("Which pr-", "Which Project is this for?"), true);
  assert.equal(heardOwnVoice("stop, tell me about happiergym", "Which Project is this for?"), false);
  assert.equal(heardOwnVoice("no wait", "On it."), false);
  assert.equal(heardOwnVoice("", "anything"), false);
});

test("onlyFiller drops hums and keeps real words", () => {
  assert.equal(onlyFiller("hmm"), true);
  assert.equal(onlyFiller("  "), true);
  assert.equal(onlyFiller("what is running"), false);
});

test("onlyFiller drops a sound Whisper writes down instead of words, and keeps words around one", () => {
  assert.equal(onlyFiller("*clears throat*"), true);
  assert.equal(onlyFiller("[coughs]"), true);
  assert.equal(onlyFiller(" (laughs) "), true);
  assert.equal(onlyFiller("[BLANK_AUDIO]"), true);
  assert.equal(onlyFiller("♪ ♪"), true);
  assert.equal(onlyFiller("*sighs* hmm"), true);
  assert.equal(onlyFiller("*clears throat* what is running"), false);
});

test("createEchoGate ignores the speaker's leak and hears a louder voice over it", () => {
  const voice = createEchoGate();
  for (let index = 0; index < 60; index += 1) assert.equal(voice(0.005 + (index % 5) * 0.002, 0.15), false);
  assert.equal(voice(0.018, 0.15), false);
  assert.equal(voice(0.1, 0.15), true);
  assert.equal(voice(0.02, 0), true);
  assert.equal(voice(0.01, 0), false);
});

test("an interrupt needs speech the caller counts as the user, not loudness alone, when interruptFloor is Infinity", () => {
  const tracker = createTurnTracker({ interruptFloor: Infinity });
  tracker.setStrict(true);
  for (let index = 0; index < 30; index += 1) assert.equal(tracker.feed(frame(0.4), 0.05), null);
  let started = false;
  for (let index = 0; index < 10 && !started; index += 1) started = tracker.feed(frame(0.4), 0.9)?.type === "start";
  assert.equal(started, true);
});

test("speechSentences splits a reply where the voice should pause", () => {
  assert.deepEqual(speechSentences("Hmm… let me check. Ah, okay, found it."), ["Hmm… let me check.", "Ah, okay, found it."]);
});

function call(live: string, waiting: CallWaiting | null): CallRefs {
  return { live: { current: live }, waiting: { current: waiting }, callRef: { current: "call-1" }, spokenText: { current: "" }, playback: { current: null } };
}

function recorder() {
  const said: string[] = [];
  let finished = false;
  return { said, finished: () => finished, speaker: () => ({ add: (text: string) => said.push(text), finish: () => (finished = true) }) };
}

test("speakReply speaks the draft as it grows, then only the rest of the final reply", () => {
  const refs = call("thinking", { after: new Set(["old"]), spoken: "" });
  const out = recorder();
  const user = { id: "u1", role: "user", text: "status?", call: "call-1", replyDraft: "Ah, okay, found it." };
  speakReply([{ id: "old", role: "bot", text: "earlier" }, user], refs, out.speaker);
  assert.deepEqual(out.said, ["Ah, okay, found it."]);
  speakReply([user, { id: "b1", role: "bot", text: "Ah, okay, found it. Two tasks are running.", answers: "u1" }], refs, out.speaker);
  assert.deepEqual(out.said, ["Ah, okay, found it.", " Two tasks are running."]);
  assert.equal(out.finished(), true);
  assert.equal(refs.waiting.current, null);
  assert.equal(refs.spokenText.current, "Ah, okay, found it. Two tasks are running.");
});

test("speakReply speaks only the answer to this call's question, not other messages that arrive meanwhile", () => {
  const out = recorder();
  speakReply(
    [{ id: "u1", role: "user", text: "hi", call: "other", replyDraft: "Not yours." }],
    call("thinking", { after: new Set(), spoken: "" }),
    out.speaker,
  );
  const user = { id: "u2", role: "user", text: "status?", call: "call-1" };
  const refs = call("thinking", { after: new Set(), spoken: "" });
  const others = [
    { id: "b0", role: "bot", text: "Sent to the PR task.", answers: "older" },
    { id: "b9", role: "bot", text: "Typed elsewhere." },
  ];
  speakReply([user, ...others], refs, out.speaker);
  assert.deepEqual(out.said, []);
  speakReply([user, ...others, { id: "b1", role: "bot", text: "Two are running.", answers: "u2" }], refs, out.speaker);
  assert.deepEqual(out.said, ["Two are running."]);
});

test("speakReply still takes the answer while the user paused the reply to talk", () => {
  const out = recorder();
  const refs = call("listening", { after: new Set(), spoken: "Ah, okay." });
  speakReply(
    [
      { id: "u1", role: "user", text: "x", call: "call-1" },
      { id: "b1", role: "bot", text: "Ah, okay. Done.", answers: "u1" },
    ],
    refs,
    out.speaker,
  );
  assert.deepEqual(out.said, [" Done."]);
  assert.equal(out.finished(), true);
});

test("speakReply says a failed start out loud instead of leaving the call silent", () => {
  const out = recorder();
  const failed = { id: "e1", role: "event", kind: "failed", text: "Couldn't start this task", answers: "u1" };
  speakReply([{ id: "u1", role: "user", text: "x", call: "call-1" }, failed], call("thinking", { after: new Set(), spoken: "" }), out.speaker);
  assert.deepEqual(out.said, ["Couldn't start this task"]);
});

test("unsaid speaks the final sentences the draft lacked when the final reply was rewritten", () => {
  assert.equal(unsaid("Ah, okay. Two are running.", "Ah, okay."), " Two are running.");
  assert.equal(unsaid("Okay. Two are running. One is done.", "Ah, okay. Two are running."), "Okay. One is done.");
  assert.equal(unsaid("Hi.", ""), "Hi.");
});

test("a turn ends on its own after 30 s, a pause carries only the last 8 s, and finish hands over the whole turn", () => {
  const tracker = createTurnTracker();
  for (let index = 0; index < 3; index += 1) tracker.feed(frame(0.1), 0.9);
  let event = null;
  let fed = 3;
  while (!event && fed < 2000) {
    event = tracker.feed(frame(0.1), 0.9);
    fed += 1;
  }
  assert.equal(event?.type, "timeout");
  assert.ok(fed * 32 <= 30_100);

  const pausing = createTurnTracker();
  for (let index = 0; index < 400; index += 1) pausing.feed(frame(0.1), 0.9);
  let pause = null;
  for (let index = 0; index < 7 && pause?.type !== "pause"; index += 1) pause = pausing.feed(frame(0), 0);
  assert.equal(pause?.type, "pause");
  if (pause?.type === "pause") assert.equal(pause.audio.length, 250 * FRAME);
  assert.ok(pausing.heard().length > 400 * FRAME);
  const ended = pausing.finish();
  assert.ok(ended.audio.length > 400 * FRAME);
  if (pause?.type === "pause") assert.equal(ended.voiced, pause.voiced);
  assert.equal(pausing.speaking, false);
});

test("the tracker numbers its turns and says when the speaker is pausing", () => {
  const tracker = createTurnTracker();
  assert.equal(tracker.turn, 0);
  for (let index = 0; index < 3; index += 1) tracker.feed(frame(0.1), 0.9);
  assert.equal(tracker.turn, 1);
  assert.equal(tracker.pausing, false);
  tracker.feed(frame(0), 0);
  assert.equal(tracker.pausing, true);
});

test("replyTimeout stops waiting and listens again when no answer comes", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const refs = call("thinking", { after: new Set(), spoken: "" });
  let listened = 0;
  const stop = replyTimeout(refs, { listen: () => (listened += 1), giveUpMs: 5000 });
  t.mock.timers.tick(4999);
  assert.equal(listened, 0);
  t.mock.timers.tick(1);
  assert.equal(listened, 1);
  assert.equal(refs.waiting.current, null);
  stop();
});

test("an early transcript is kept for the turn's end only when nothing was said after the pause", async () => {
  const early = earlyTranscript();
  let runs = 0;
  const transcribe = (text: string) => () => {
    runs += 1;
    return Promise.resolve(text);
  };
  early.start(1, 40, transcribe("fix the build"));
  early.start(1, 40, transcribe("again"));
  assert.equal(runs, 1);
  assert.equal(await early.take(1, 40), "fix the build");
  assert.equal(early.take(1, 40), null);

  early.start(2, 10, transcribe("fix the"));
  assert.equal(early.take(2, 25), null);
  early.start(3, 10, transcribe("fix the"));
  early.start(3, 25, transcribe("fix the build please"));
  assert.equal(await early.take(3, 25), "fix the build please");
  early.start(4, 10, transcribe("old"));
  assert.equal(early.take(5, 10), null);
});

test("a draft speaks its first clause before the first sentence ends, then whole sentences", () => {
  assert.equal(speakableDraft("You have two meetings tomorrow, the design review at 10 and"), "You have two meetings tomorrow,");
  assert.equal(speakableDraft("Você tem duas reuniões amanhã cedo, uma às dez"), "Você tem duas reuniões amanhã cedo,");
  assert.equal(speakableDraft("Yes, two of them"), "", "a clause under 20 characters waits for more");
  assert.equal(speakableDraft("Two are running. One, the PR"), "Two are running.");
  assert.equal(speakableDraft("No PRs are ready to merge right now—all open ones fail"), "No PRs are ready to merge right now—");
  assert.equal(speakableDraft("No PRs are ready to merge right now — all of them"), "No PRs are ready to merge right now —");
  assert.equal(speakableDraft("Two are running  ", true), "Two are running");
});

test("a long answer is spoken as its first sentences and where the rest is, in the answer's language", () => {
  const short = "Two meetings tomorrow.";
  assert.equal(spokenAnswer(short), short);
  const long = `Passkeys need two things. ${"The relay must accept the origin for its own domain. ".repeat(14)}`;
  const spoken = spokenAnswer(long);
  assert.ok(spoken.length <= 400, `${spoken.length}`);
  assert.match(spoken, /^Passkeys need two things\. .* The rest is in the chat\.$/);
  assert.match(spokenAnswer(`Faltam duas coisas. ${"O relay ainda não aceita a origem do próprio domínio. ".repeat(14)}`), /O resto está na conversa\.$/);
});

test("speakReply starts on the draft's first clause and says only the rest after, capping a long reply", () => {
  const refs = call("thinking", { after: new Set(), spoken: "" });
  const out = recorder();
  const user = { id: "u1", role: "user", text: "tomorrow?", call: "call-1", replyDraft: "You have two meetings tomorrow," };
  speakReply([user], refs, out.speaker);
  const reply = `You have two meetings tomorrow, design review and a 1:1. ${"Each one has a long agenda to go through. ".repeat(20)}`;
  speakReply([user, { id: "b1", role: "bot", text: reply, answers: "u1" }], refs, out.speaker);
  assert.equal(out.said[0], "You have two meetings tomorrow,");
  assert.match(out.said[1], /^ design review and a 1:1\. .* The rest is in the chat\.$/);
});
