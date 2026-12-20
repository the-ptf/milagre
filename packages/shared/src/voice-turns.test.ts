import assert from "node:assert/strict";
import test from "node:test";
import {
  FRAME,
  checkInterruption,
  createEchoGate,
  type SpeakerOptions,
  micWatchdog,
  voiceTiming,
  callPlayback,
  createTurnTracker,
  earlyTranscript,
  heardOwnVoice,
  onlyFiller,
  speakReply,
  speechSentences,
  replyTimeout,
  hushThinking,
  holdThinking,
  abandonWait,
  dueStops,
  resumeThinking,
  toggleMicrophone,
  resumeAll,
  CONTINUATION_MS,
  spokenRequest,
  announceWhenQuiet,
  thinkingCueSamples,
  THINKING_CUE,
  unsaid,
  reportsBefore,
  type CallRefs,
  type CallWaiting,
} from "./voice-turns.ts";
import { speakableDraft, spokenAnswer } from "./orchestrator-voice.mjs";
import { CALL_ACKS } from "./call-acks.ts";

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
  return {
    live: { current: live },
    waiting: { current: waiting },
    held: { current: null },
    callRef: { current: "call-1" },
    spokenText: { current: "" },
    playback: { current: null },
    cue: { current: null },
  };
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
  const stop = replyTimeout(refs, { onTimeout: () => (listened += 1), giveUpMs: 5000 });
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

const instant = () => Promise.resolve();

test("the desktop call keeps the first phrase when VAD registers the continuation 657 ms after Smart Turn", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const request = spokenRequest({ holdMs: CONTINUATION_MS.desktop });
  const sent: string[] = [];
  const end = async (words: string) => {
    const turn = request.end(Promise.resolve(words));
    const text = await turn.text;
    if (request.settle(turn.id)) sent.push(text);
  };
  const first = end("Which PRs were merged");
  t.mock.timers.tick(657);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(request.resume(), true);
  const second = end("in the last 24 hours?");
  t.mock.timers.tick(CONTINUATION_MS.desktop);
  await Promise.all([first, second]);
  assert.deepEqual(sent, ["Which PRs were merged in the last 24 hours?"]);
});

test("spokenRequest sends a finished turn alone, and drops filler pieces from a joined one", async () => {
  const request = spokenRequest({ holdMs: 0, wait: instant });
  assert.equal(request.busy, false);
  const alone = request.end(Promise.resolve(" what is running? "));
  assert.equal(request.busy, true, "a turn waiting to go out keeps the call busy");
  assert.equal(await alone.text, "what is running?");
  assert.equal(request.settle(alone.id), true);
  assert.equal(request.busy, false);
  request.end(Promise.resolve("uh"));
  request.resume();
  const joined = request.end(Promise.resolve("last 24 hours"));
  assert.equal(await joined.text, "last 24 hours");
});

test("spokenRequest holds a turn for the speaker to carry on, and sends what it held when the next turn is only a noise", async () => {
  const waits: number[] = [];
  const request = spokenRequest({ holdMs: 450, wait: (ms) => (waits.push(ms), Promise.resolve()) });
  request.end(Promise.resolve("Which PRs were merged"));
  assert.deepEqual(waits, [450]);
  request.resume();
  assert.equal(request.holding, true);
  const noise = request.end(Promise.resolve(""), 0);
  assert.equal(await noise.text, "Which PRs were merged");
  assert.equal(request.holding, false);
  assert.deepEqual(waits, [450]);
});

test("echo-like words can complete a question across a pause", async () => {
  const request = spokenRequest({ holdMs: 0 });
  request.end(Promise.resolve("Which PRs were merged by"));
  request.resume();
  const heard = await request.end(Promise.resolve("you?")).text;
  assert.equal(heard, "Which PRs were merged by you?");
  assert.equal(onlyFiller(heard), false);
  assert.equal(onlyFiller("you?"), true);
});

test("spokenRequest.clear forgets held words when the call hangs up", async () => {
  const request = spokenRequest({ holdMs: 0, wait: instant });
  request.end(Promise.resolve("Which PRs"));
  request.resume();
  request.clear();
  assert.equal(await request.end(Promise.resolve("hello")).text, "hello");
});

test("a thinking turn starts one loop after the delay and releases it before the reply", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const refs = call("thinking", { after: new Set(), spoken: "" });
  const signals: AbortSignal[] = [];
  const wait = () => replyTimeout(refs, { onTimeout: () => {}, giveUpMs: 90_000, cue: (signal) => signals.push(signal) });
  const quick = wait();
  t.mock.timers.tick(THINKING_CUE.delayMs - 1);
  quick();
  t.mock.timers.tick(THINKING_CUE.delayMs);
  assert.equal(signals.length, 0);
  const stop = wait();
  t.mock.timers.tick(THINKING_CUE.delayMs);
  t.mock.timers.tick(3 * THINKING_CUE.seconds * 1000);
  assert.equal(signals.length, 1);
  assert.equal(signals[0]?.aborted, false);
  stop();
  assert.equal(signals[0]?.aborted, true);
});

test("a fast reply hushes the pending cue so it never starts under the voice", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const refs = call("thinking", { after: new Set(), spoken: "" });
  const signals: AbortSignal[] = [];
  const stop = replyTimeout(refs, { onTimeout: () => {}, giveUpMs: 90_000, cue: (signal) => signals.push(signal) });
  t.mock.timers.tick(THINKING_CUE.delayMs - 1);
  assert.equal(hushThinking(refs), false);
  t.mock.timers.tick(THINKING_CUE.delayMs);
  assert.equal(signals.length, 0);
  stop();
});

test("a slow reply plays the cue while thinking and hushes it before the first words, ahead of the phase change", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const refs = call("thinking", { after: new Set(), spoken: "" });
  const signals: AbortSignal[] = [];
  const stop = replyTimeout(refs, { onTimeout: () => {}, giveUpMs: 90_000, cue: (signal) => signals.push(signal) });
  t.mock.timers.tick(THINKING_CUE.delayMs);
  assert.equal(signals.length, 1);
  assert.equal(signals[0]?.aborted, false);
  assert.equal(hushThinking(refs), true);
  assert.equal(signals[0]?.aborted, true);
  assert.equal(hushThinking(refs), false);
  stop();
  t.mock.timers.tick(3 * THINKING_CUE.delayMs);
  assert.equal(signals.length, 1);
});

test("the thinking cue is a quiet pulse on one pitch that dies out before it loops", () => {
  const samples = thinkingCueSamples();
  const rate = THINKING_CUE.rate;
  assert.equal(samples.length, THINKING_CUE.seconds * rate);
  const peak = (from: number, to: number) =>
    samples.subarray(Math.round(from * rate), Math.round(to * rate)).reduce((loudest, value) => Math.max(loudest, Math.abs(value)), 0);
  assert.ok(peak(0, 0.2) > 0.03 && peak(0, 0.2) < 0.07);
  assert.ok(peak(0.24, 0.5) < peak(0, 0.2));
  assert.ok(peak(0.75, THINKING_CUE.seconds) < 0.0005);
  const crossings = (from: number, to: number) => {
    let count = 0;
    for (let index = Math.round(from * rate) + 1; index < Math.round(to * rate); index++) if (samples[index - 1]! < 0 !== samples[index]! < 0) count++;
    return count / 2 / (to - from);
  };
  assert.ok(Math.abs(crossings(0.08, 0.2) - crossings(0.32, 0.44)) < 10, "both taps sound on the same pitch");
  assert.ok(Math.abs(samples[0]! - samples.at(-1)!) < 0.001);
});

test("a call that pauses mid-question still sends the whole question, not only 'last 24 hours'", async () => {
  const tracker = createTurnTracker({ maxSilenceMs: 650 });
  const request = spokenRequest({ holdMs: 450, wait: instant });
  const pieces = ["Which PRs were merged in the", "last 24 hours?"];
  const sent: string[] = [];
  const ended: Promise<void>[] = [];
  const speak = (frames: number, chance: number) => {
    for (let index = 0; index < frames; index += 1) {
      const event = tracker.feed(frame(chance > 0.5 ? 0.1 : 0), chance);
      if (event?.type === "start") request.resume();
      if (event?.type !== "timeout") continue;
      const turn = request.end(Promise.resolve(pieces.shift() ?? ""));
      ended.push(turn.text.then((text) => void (request.settle(turn.id) && sent.push(text))));
    }
  };
  speak(40, 0.9);
  speak(21, 0.1);
  speak(30, 0.9);
  speak(21, 0.1);
  await Promise.all(ended);
  assert.deepEqual(sent, ["Which PRs were merged in the last 24 hours?"]);
});

test("each microphone outage gets one reopen, only a frame rearms it, and cleanup stops it", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100 });
  const events: string[] = [];
  const watchdog = micWatchdog();
  const watch = () =>
    watchdog.watch(
      () => events.push("open"),
      () => events.push("dead"),
    );
  const stop = watch();
  t.mock.timers.tick(2500);
  watchdog.frame();
  t.mock.timers.tick(2500);
  assert.deepEqual(events, ["open", "open"]);
  t.mock.timers.tick(2500);
  t.mock.timers.tick(2500);
  assert.deepEqual(events, ["open", "open", "dead"]);
  stop();
  watch()();
  t.mock.timers.tick(5000);
  assert.equal(events.length, 3);
});

test("only the first playback logs stage durations, including the phone player's elapsed time", (t) => {
  const log = t.mock.method(console, "info", () => {});
  let at = 1350;
  const turn = voiceTiming("phone", 1000, () => at);
  turn.transcribed();
  at += 100;
  turn.sent();
  at += 650;
  turn.requested();
  at += 50;
  turn.requested();
  at += 150;
  turn.received();
  at += 75;
  turn.playing(-60);
  turn.playing();
  assert.deepEqual(
    log.mock.calls.map((entry) => entry.arguments),
    [
      [
        "[voice-turn]",
        {
          platform: "phone",
          transcriptMs: 350,
          holdMs: 100,
          routerMs: 650,
          synthesisMs: 200,
          playbackMs: 15,
          totalMs: 1315,
        },
      ],
    ],
  );
});

test("a fading interruption ends early while a normal desktop pause still waits for Smart Turn", () => {
  for (const interrupt of [true, false]) {
    const tracker = createTurnTracker();
    tracker.setStrict(interrupt);
    for (let i = 0; i < 16; i++) tracker.feed(frame(0.1), 0.9);
    tracker.setStrict(false);
    for (let i = 0; i < 38; i++) tracker.feed(frame(0), 0);
    assert.equal(tracker.speaking, !interrupt);
  }
});

test("a stalled interruption lets playback resume once, unless speech resumed or the call ended", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const request = spokenRequest({ holdMs: 0 });
  let resumed = 0;
  const delayed = Promise.withResolvers<string>();
  const end = () => request.end(delayed.promise, 0, () => resumed++);
  end();
  request.resume();
  t.mock.timers.tick(1500);
  end();
  request.clear();
  t.mock.timers.tick(1500);
  assert.equal(resumed, 0);
  const last = end();
  t.mock.timers.tick(1000);
  assert.equal(resumed, 1);
  delayed.resolve("actually stop");
  assert.equal(await last.text, "actually stop");
  assert.equal(request.settle(last.id), true);
});

function callWithVoice() {
  const refs = call("thinking", { after: new Set(), spoken: "" });
  const spoken: string[] = [];
  const errors: string[] = [];
  const synthesized: string[] = [];
  const line = { audio: "pcm", sampleRate: 24000 };
  type Speaker = { stopped: boolean; add: (text: string) => void; finish: () => void };
  const playback = { current: null as Speaker | null };
  const speakers: SpeakerOptions<typeof line>[] = [];
  const stopped: string[] = [];
  const options: Parameters<typeof callPlayback<typeof line, Speaker>>[0] = {
    refs,
    playback,
    timing: { current: null },
    notice: { current: null },
    create: (options) => {
      speakers.push(options);
      return { stopped: false, add: (text) => spoken.push(text), finish: () => {} };
    },
    synthesize: async (text) => {
      synthesized.push(text);
      return line;
    },
    fail: (text) => errors.push(text),
    stop: () => {
      if (playback.current) playback.current.stopped = true;
      playback.current = null;
    },
    listen: () => {
      refs.live.current = "listening";
    },
    move: (phase) => {
      refs.live.current = phase;
    },
    stopMessage: (messageId) => stopped.push(messageId),
  };
  const response = callPlayback(options);
  const again = () => callPlayback(options);
  return { refs, response, again, spoken, errors, synthesized, speakers, line, stopped };
}

test("a question that stands gets a short word at once, made at setup, unless its answer already started", async () => {
  const { refs, response, again, spoken, speakers, synthesized } = callWithVoice();
  response.prepare("pt");
  await Promise.resolve();
  await Promise.resolve();
  const made = synthesized.length;
  const turn = voiceTiming("phone", 0);
  const holds: (number | undefined)[] = [];
  again().send("o que está rodando?", turn, [], async (_text, _call, { holdMs }) => void holds.push(holdMs));
  assert.deepEqual(spoken, ["Tá."]);
  assert.deepEqual(await speakers[0]!.synthesize("Tá."), { audio: "pcm", sampleRate: 24000 });
  assert.equal(synthesized.length, made);
  refs.playback.current = null;
  again().send("e agora?", turn, [], async (_text, _call, { holdMs }) => void holds.push(holdMs), 450);
  assert.deepEqual(spoken, ["Tá."]);
  assert.deepEqual(holds, [undefined, 450]);
  refs.waiting.current = { after: new Set(), spoken: "Duas tarefas," };
  again().acknowledge();
  assert.deepEqual(spoken, ["Tá."]);
});

test("a result Angelo reports back later is said once the call only listens, never over an answer it waits for", () => {
  const { refs, response, spoken, speakers } = callWithVoice();
  const earlier = { id: "r0", role: "bot", text: "Old news.", answers: "u0", report: true };
  const heard = reportsBefore([earlier]);
  const messages = [
    earlier,
    { id: "u1", role: "user", text: "check my linear", call: "call-1" },
    { id: "b1", role: "bot", text: "I'll check your Linear and tell you in the chat.", answers: "u1" },
    { id: "r1", role: "bot", text: "Three open issues are yours.", answers: "u1", report: true },
  ];
  response.announce(messages, heard);
  assert.deepEqual(spoken, [], "the call is waiting on another answer");
  refs.waiting.current = null;
  refs.live.current = "listening";
  assert.equal(
    response.announce(messages, heard, () => false),
    "busy",
    "the caller is mid-request: speaking now would reset their capture",
  );
  assert.deepEqual(spoken, []);
  assert.equal(refs.live.current, "listening");
  assert.equal(
    response.announce(messages, heard, () => true),
    "said",
  );
  assert.deepEqual(spoken, ["Three open issues are yours."], "only the report that landed during the call");
  assert.equal(refs.live.current, "speaking");
  speakers.at(-1)!.onDone();
  assert.equal(refs.live.current, "listening");
  response.announce(messages, heard);
  assert.deepEqual(spoken, ["Three open issues are yours."], "each report is said once");
});

test("announceWhenQuiet asks again while the caller is busy, stops once a report is said, and cancels with the call", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const answers: Array<"said" | "busy" | null> = ["busy", "busy", "said"];
  let asked = 0;
  announceWhenQuiet(() => answers[asked++] ?? null, 400);
  assert.equal(asked, 1);
  t.mock.timers.tick(400);
  t.mock.timers.tick(400);
  assert.equal(asked, 3);
  t.mock.timers.tick(4000);
  assert.equal(asked, 3, "nothing more after the report was said");
  let busy = 0;
  const cancel = announceWhenQuiet(() => (busy++, "busy"), 400);
  cancel();
  t.mock.timers.tick(4000);
  assert.equal(busy, 1, "a call that ended or moved on stops asking");
});

test("a timeout speaks the cached notice once, ignores late speech and resumes listening", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { refs, response, spoken, errors, synthesized, speakers, line } = callWithVoice();
  response.prepare("en");
  await Promise.resolve();
  const old = response.speaker();
  const stop = replyTimeout(refs, { giveUpMs: 90000, onTimeout: () => response.report("timeout") });
  t.mock.timers.tick(90000);
  assert.equal(old.stopped, true);
  assert.equal(refs.waiting.current, null);
  assert.match(errors[0]!, /longer/);
  assert.deepEqual(spoken, ["Please check the chat."]);
  assert.equal(await speakers[1]!.synthesize(spoken[0]!), line);
  assert.deepEqual(synthesized.slice(CALL_ACKS.en.length), spoken);
  speakers[1]!.onStart();
  speakers[0]!.onDone();
  assert.equal(refs.live.current, "speaking");
  speakers[1]!.onDone();
  assert.equal(refs.live.current, "listening");
  stop();
});

test("multiple skipped lines give one notice in the call language and a failed notice never recurses", async () => {
  const { response, refs, spoken, speakers, errors } = callWithVoice();
  response.prepare("pt");
  await Promise.resolve();
  response.speaker();
  speakers[0]!.onSkipped();
  speakers[0]!.onSkipped();
  speakers[0]!.onDone();
  assert.deepEqual(spoken, ["Confira a conversa."]);
  speakers[1]!.onSkipped();
  speakers[1]!.onDone();
  assert.equal(errors.length, 1);
  assert.equal(speakers.length, 2);
  assert.equal(refs.live.current, "listening");
});

test("a send failure without cached audio still surfaces an error and a late failure cannot interrupt the next turn", async () => {
  const { response, refs, errors, spoken } = callWithVoice();
  const first = Promise.withResolvers<void>();
  response.send("first", voiceTiming("phone", 0), [], () => first.promise);
  response.send("second", voiceTiming("phone", 0), [], () => Promise.resolve());
  first.reject(new Error("offline"));
  await Promise.resolve();
  assert.equal(errors.length, 0);
  assert.equal(refs.live.current, "thinking");
  response.send("third", voiceTiming("phone", 0), [], () => Promise.reject(new Error("offline")));
  await Promise.resolve();
  assert.equal(refs.live.current, "listening");
  assert.equal(errors.length, 1);
  assert.deepEqual(spoken, []);
});

test("speaker leakage and bumps fail the phone interruption check, sustained speech passes", () => {
  const gate = createEchoGate();
  for (let i = 0; i < 60; i++) gate(0.01, 0.15);
  for (const [power, chance, expected] of [
    [0.01, 0.9, false],
    [0.1, 0.1, false],
    [0.1, 0.9, true],
  ] as const) {
    const check = checkInterruption();
    const feed = () => check(gate(power, 0.15) ? chance : 0);
    for (let i = 0; i < 11; i++) assert.equal(feed(), null);
    assert.equal(feed(), expected);
  }
});

test("talking over the thinking music stops it, and a noise goes back to waiting for the same answer", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const refs = call("thinking", { after: new Set(), spoken: "" });
  const cue: AbortSignal[] = [];
  const stop = replyTimeout(refs, { giveUpMs: 90000, onTimeout: () => {}, cue: (signal) => cue.push(signal) });
  t.mock.timers.tick(THINKING_CUE.delayMs);
  assert.equal(cue[0]?.aborted, false);
  assert.equal(holdThinking(refs), true);
  assert.equal(cue[0]?.aborted, true);
  const asked = { id: "u1", role: "user", text: "how is the PR?", call: "call-1" };
  const answer = { id: "b1", role: "bot", text: "It merged.", answers: "u1" };
  const out = recorder();
  speakReply([asked, answer], refs, out.speaker);
  assert.deepEqual(out.said, []);
  assert.equal(resumeThinking(refs), true);
  speakReply([asked, answer], refs, out.speaker);
  assert.deepEqual(out.said, ["It merged."]);
  stop();
});

test("a new question over the thinking stops the lookup it waited on, whose late answer never plays", async () => {
  const { refs, response, spoken, stopped } = callWithVoice();
  const old = { id: "u1", role: "user", text: "how is the PR?", call: "call-1" };
  refs.waiting.current = { after: new Set(["earlier"]), spoken: "" };
  assert.equal(holdThinking(refs), true);
  response.send("what tasks are running?", voiceTiming("desktop", 0), [old], () => Promise.resolve());
  assert.deepEqual(stopped, ["u1"]);
  assert.equal(refs.held.current, null);
  assert.equal(refs.live.current, "thinking");
  const asked = { id: "u2", role: "user", text: "what tasks are running?", call: "call-1" };
  speakReply([old, asked, { id: "b1", role: "bot", text: "The PR merged.", answers: "u1" }], refs, response.speaker);
  assert.deepEqual(spoken, []);
  speakReply([old, asked, { id: "b2", role: "bot", text: "Two tasks are running.", answers: "u2" }], refs, response.speaker);
  assert.deepEqual(spoken, ["Two tasks are running."]);
});

test("a question asked after the answer came stops nothing", () => {
  const { refs, response, stopped } = callWithVoice();
  const old = { id: "u1", role: "user", text: "how is the PR?", call: "call-1" };
  refs.waiting.current = { after: new Set(), spoken: "" };
  response.send("thanks", voiceTiming("desktop", 0), [old, { id: "b1", role: "bot", text: "It merged.", answers: "u1" }], () => Promise.resolve());
  assert.deepEqual(stopped, []);
});

test("the caller can mute while the call thinks or speaks, and the reply carries on", () => {
  const live = { current: "thinking" };
  const micOff = { current: false };
  const moves: string[] = [];
  const move = (phase: string) => {
    live.current = phase;
    moves.push(phase);
  };
  const carryOn = { speaking: () => false, waiting: () => false };
  assert.equal(toggleMicrophone({ live, micOff }, move, carryOn), true);
  assert.equal(live.current, "thinking", "muting doesn't end the thinking");
  live.current = "speaking";
  assert.equal(toggleMicrophone({ live, micOff }, move, carryOn), false);
  assert.equal(toggleMicrophone({ live, micOff }, move, carryOn), true);
  assert.deepEqual(moves, [], "the reply keeps its phase while the microphone goes off and on");
  live.current = "listening";
  micOff.current = false;
  assert.equal(toggleMicrophone({ live, micOff }, move, carryOn), true);
  assert.equal(live.current, "muted");
  assert.equal(toggleMicrophone({ live, micOff }, move, carryOn), false);
  assert.equal(live.current, "listening");
  live.current = "setup";
  assert.equal(toggleMicrophone({ live, micOff }, move, carryOn), null);
});

test("muting while talking over the thinking goes back to waiting for its answer", () => {
  const live = { current: "listening" };
  const micOff = { current: false };
  let waited = 0;
  assert.equal(
    toggleMicrophone({ live, micOff }, () => assert.fail("it shouldn't show as muted"), {
      speaking: () => false,
      waiting: () => ((waited += 1), true),
    }),
    true,
  );
  assert.equal(waited, 1);
});

test("a noise over the thinking, once a reply had started, carries on both the wait and the reply", () => {
  const order: string[] = [];
  const carryOn = { speaking: () => (order.push("speaking"), true), waiting: () => (order.push("waiting"), true) };
  assert.equal(resumeAll(carryOn), true);
  assert.deepEqual(order, ["waiting", "speaking"], "the reply resumes last, so the call shows as speaking");
  assert.equal(resumeAll({ speaking: () => false, waiting: () => false }), false);
});

test("talking while the final answer is still being synthesized holds it, without waiting on a lookup", () => {
  const refs = call("thinking", null);
  refs.playback.current = { paused: false };
  assert.equal(holdThinking(refs), true);
  assert.equal(refs.held.current, null, "nothing is looked up any more, so there is no wait to resume");
  refs.playback.current = null;
  assert.equal(holdThinking(refs), false);
});

test("a message the caller moved on from before the host saved it is stopped once the host has its own id", () => {
  const refs = { ...call("thinking", { after: new Set(["earlier"]), spoken: "" }), unstopped: { current: [] as string[] } };
  const sending = { id: "sending-1", role: "user", text: "how is the PR?", call: "call-1" };
  assert.equal(abandonWait([sending], refs), null, "the host doesn't know a temporary id");
  assert.deepEqual(dueStops([sending], refs), []);
  const saved = { ...sending, id: "u1", sentAs: "sending-1" };
  assert.deepEqual(dueStops([sending, saved], refs), ["u1"]);
  assert.deepEqual(dueStops([saved], refs), [], "it is stopped once");
});

test("two sends with the same words are each stopped under their own saved id", () => {
  const refs = { ...call("thinking", null), unstopped: { current: ["sending-1", "sending-2"] } };
  const first = { id: "u1", role: "user", text: "how is the PR?", call: "call-1", sentAs: "sending-1" };
  const second = { id: "u2", role: "user", text: "how is the PR?", call: "call-1", sentAs: "sending-2" };
  assert.deepEqual(dueStops([first, second], refs), ["u1", "u2"]);
});

test("a stop the caller makes once the host already saved the message goes at once, without another update", () => {
  const { refs, stopped, response } = callWithVoice();
  refs.unstopped = { current: [] };
  refs.waiting.current = { after: new Set(["earlier"]), spoken: "" };
  const saved = { id: "u1", role: "user", text: "how is the PR?", call: "call-1", sentAs: "sending-1" };
  const sending = { id: "sending-1", role: "user", text: "how is the PR?", call: "call-1" };
  response.abandon([saved, sending]);
  assert.deepEqual(stopped, ["u1"]);
});

test("a stop outlives its temporary row, since a send that failed on the phone may still have been saved", () => {
  const refs = { ...call("thinking", { after: new Set(), spoken: "" }), unstopped: { current: [] as string[] } };
  abandonWait([{ id: "sending-a.1-1", role: "user", text: "how is the PR?", call: "call-1" }], refs);
  assert.deepEqual(dueStops([], refs), [], "the phone dropped the row when the send failed");
  assert.deepEqual(dueStops([{ id: "u9", role: "user", text: "how is the PR?", call: "call-1" }], refs), [], "same words, another send");
  assert.deepEqual(dueStops([{ id: "u1", role: "user", text: "how is the PR?", call: "call-1", sentAs: "sending-a.1-1" }], refs), ["u1"]);
});

test("a quiet call asks about an idea after its first answer, and only the caller's next words carry that idea", () => {
  const { refs, response, spoken, speakers } = callWithVoice();
  refs.askedIdea = { current: null };
  refs.live.current = "listening";
  refs.waiting.current = null;
  const idea = { id: "voice-turns-idea", line: "I have an idea. Want me to do it?" };
  const asked = { id: "u1", role: "user", text: "how is the PR?", call: "call-1" };
  const answered = [asked, { id: "b1", role: "bot", text: "It merged.", answers: "u1" }];
  const quiet = () => true;
  assert.equal(response.mention([], idea, quiet), null, "the caller speaks first");
  assert.equal(response.mention([asked], idea, quiet), null, "and gets an answer");
  assert.equal(
    response.mention(answered, idea, () => false),
    "busy",
  );
  assert.equal(response.mention(answered, idea, quiet), "said");
  assert.deepEqual(spoken, [idea.line]);
  assert.equal(refs.askedIdea.current, null, "the question is still playing");
  speakers.at(-1)!.onDone();
  const sent: (string | undefined)[] = [];
  const send = async (_text: string, _call: string, options: { idea?: string }) => void sent.push(options.idea);
  response.send("yes", voiceTiming("desktop", 0), answered, send);
  response.send("and the tests?", voiceTiming("desktop", 0), answered, send);
  assert.deepEqual(sent, [idea.id, undefined]);
  refs.live.current = "listening";
  refs.waiting.current = null;
  refs.playback.current = null;
  assert.equal(response.mention(answered, idea, quiet), null, "each idea is asked once");
});

test("a yes after a question that failed, or was talked over, starts nothing, and the idea can be asked another time", () => {
  const asked = { id: "u1", role: "user", text: "how is the PR?", call: "call-1" };
  const answered = [asked, { id: "b1", role: "bot", text: "It merged.", answers: "u1" }];
  const idea = { id: "unheard-idea", line: "I have an idea. Want me to do it?" };
  const unheard = {
    "speech failed": (speaker: SpeakerOptions<{ audio: string; sampleRate: number }>) => (speaker.onSkipped(), speaker.onDone()),
    "talked over": (speaker: SpeakerOptions<{ audio: string; sampleRate: number }>) => speaker.onStopped?.(),
  };
  for (const [name, end] of Object.entries(unheard)) {
    const { refs, response, speakers } = callWithVoice();
    refs.askedIdea = { current: null };
    refs.live.current = "listening";
    refs.waiting.current = null;
    assert.equal(
      response.mention(answered, idea, () => true),
      "said",
      name,
    );
    end(speakers.at(-1)!);
    const sent: (string | undefined)[] = [];
    response.send("yes", voiceTiming("desktop", 0), answered, async (_text, _call, options) => void sent.push(options.idea));
    assert.deepEqual(sent, [undefined], name);
  }
});
