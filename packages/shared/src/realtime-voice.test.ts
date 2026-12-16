import assert from "node:assert/strict";
import test from "node:test";
import type { OrchestratorMessage } from "./orchestrator.mjs";
import { realtimeKeyInput } from "./orchestrator-voice.mjs";
import { createRealtimeCall, lateAnswers, pcmBase64, pcmBytes, resample, type RealtimeToolResult } from "./realtime-voice.ts";

function harness(tools: Record<string, (args: Record<string, unknown>) => RealtimeToolResult> = {}) {
  const sent: Record<string, unknown>[] = [];
  const phases: string[] = [];
  const turns: [string, string][] = [];
  const ran: [string, Record<string, unknown>][] = [];
  const failures: string[] = [];
  let played: { itemId: string; playedMs: number } | null = null;
  const call = createRealtimeCall({
    send: (event) => sent.push(event),
    phase: (phase) => phases.push(phase),
    audio: () => {},
    interrupted: () => played,
    tool: async (name, args) => {
      ran.push([name, args]);
      return tools[name]?.(args) ?? { output: "ok" };
    },
    turn: (heard, said) => turns.push([heard, said]),
    fail: (text) => failures.push(text),
  });
  const say = (...events: Record<string, unknown>[]) => events.forEach((event) => call.receive(event as { type: string }));
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return { call, say, sent, phases, turns, ran, failures, settle, playing: (value: typeof played) => (played = value) };
}

const spoken = (itemId: string, transcript: string) => [
  { type: "input_audio_buffer.speech_started" },
  { type: "input_audio_buffer.speech_stopped" },
  { type: "input_audio_buffer.committed", item_id: itemId },
  { type: "conversation.item.input_audio_transcription.completed", item_id: itemId, transcript },
];

test("a turn the model answers itself is recorded once, whichever of its transcript and the reply comes last", async () => {
  const { say, call, phases, turns } = harness();
  say(
    { type: "input_audio_buffer.speech_started" },
    { type: "input_audio_buffer.speech_stopped" },
    { type: "input_audio_buffer.committed", item_id: "u1" },
    { type: "response.created" },
    { type: "response.output_audio.delta", item_id: "a1", delta: "AAAA" },
    { type: "response.output_audio_transcript.done", transcript: "You have two open pull requests." },
    { type: "response.done" },
  );
  assert.deepEqual(turns, []);
  say({ type: "conversation.item.input_audio_transcription.completed", item_id: "u1", transcript: "How many PRs are open?" });
  assert.deepEqual(turns, [["How many PRs are open?", "You have two open pull requests."]]);
  assert.deepEqual(phases, ["thinking", "speaking"]);
  call.played();
  assert.deepEqual(phases, ["thinking", "speaking", "listening"]);
  say({ type: "conversation.item.input_audio_transcription.completed", item_id: "u1", transcript: "again" });
  assert.equal(turns.length, 1);
});

test("a tool call runs on the host, its output goes back and the answer after it records the same turn", async () => {
  const { say, sent, ran, turns, settle, phases } = harness({ read_board: () => ({ output: "Two open PRs." }) });
  say(...spoken("u1", "What's open?"), { type: "response.created" });
  say({ type: "response.output_item.done", item: { type: "function_call", name: "read_board", call_id: "c1", arguments: "{}" } }, { type: "response.done" });
  await settle();
  assert.deepEqual(ran, [["read_board", {}]]);
  assert.deepEqual(sent, [
    { type: "conversation.item.create", item: { type: "function_call_output", call_id: "c1", output: "Two open PRs." } },
    { type: "response.create" },
  ]);
  assert.equal(phases.at(-1), "thinking");
  say(
    { type: "response.created" },
    { type: "output_audio_buffer.started" },
    { type: "response.output_audio_transcript.done", transcript: "Two are open." },
    { type: "response.done" },
    { type: "output_audio_buffer.stopped" },
  );
  assert.deepEqual(turns, [["What's open?", "Two are open."]]);
  assert.equal(phases.at(-1), "listening");
});

test("a handed-off turn stays out of the recorded turns: the host saved the request and the promise", async () => {
  const { say, turns, ran, settle } = harness();
  say(...spoken("u1", "Fix the watch sync checks"), { type: "response.created" });
  const args = { request: "Fix the failing checks on Watch sync", promise: "I'll have a task fix them." };
  say(
    { type: "response.output_item.done", item: { type: "function_call", name: "handoff", call_id: "c1", arguments: JSON.stringify(args) } },
    { type: "response.done" },
  );
  await settle();
  say({ type: "response.created" }, { type: "response.output_audio_transcript.done", transcript: "I'll have a task fix them." }, { type: "response.done" });
  assert.deepEqual(ran, [["handoff", args]]);
  assert.deepEqual(turns, []);
});

test("talking over the reply stops it and tells OpenAI how much was heard", () => {
  const { say, sent, phases, playing } = harness();
  say({ type: "response.created" }, { type: "response.output_audio.delta", item_id: "a1", delta: "AAAA" });
  playing({ itemId: "a1", playedMs: 812.4 });
  say({ type: "input_audio_buffer.speech_started" });
  assert.deepEqual(sent, [{ type: "conversation.item.truncate", item_id: "a1", content_index: 0, audio_end_ms: 812 }]);
  assert.deepEqual(phases, ["speaking", "listening"]);
});

test("a tap cuts the reply: cancelled, and cleared on WebRTC or truncated where the app plays it", () => {
  const webrtc = harness();
  webrtc.say({ type: "response.created" }, { type: "output_audio_buffer.started" });
  webrtc.call.interrupt();
  assert.deepEqual(webrtc.sent, [{ type: "response.cancel" }, { type: "output_audio_buffer.clear" }]);
  assert.equal(webrtc.phases.at(-1), "listening");
  webrtc.call.interrupt();
  assert.equal(webrtc.sent.length, 2, "nothing to cut while it listens");
  const phone = harness();
  phone.say({ type: "response.created" }, { type: "response.output_audio.delta", item_id: "a1", delta: "AAAA" });
  phone.playing({ itemId: "a1", playedMs: 400 });
  phone.call.interrupt();
  assert.deepEqual(phone.sent, [{ type: "response.cancel" }, { type: "conversation.item.truncate", item_id: "a1", content_index: 0, audio_end_ms: 400 }]);
});

test("a late answer waits for the reply to end, is said once, and its own reply is not a turn", () => {
  const { say, call, sent, turns } = harness();
  say({ type: "response.created" }, { type: "response.output_audio.delta", item_id: "a1", delta: "AAAA" });
  call.announce("The passkey code lives in auth.ts.");
  assert.equal(sent.length, 0);
  say({ type: "response.done" });
  call.played();
  assert.equal(sent.length, 2);
  assert.match(JSON.stringify(sent[0]), /passkey code lives in auth\.ts/);
  assert.deepEqual(sent[1], { type: "response.create" });
  say(...spoken("u9", "ok"));
  say({ type: "response.created" }, { type: "response.output_audio_transcript.done", transcript: "It's in auth.ts." }, { type: "response.done" });
  assert.deepEqual(turns, []);
});

test("errors from a race the call handles stay quiet, others reach the caller", () => {
  const { say, failures } = harness();
  say(
    { type: "error", error: { code: "response_cancel_not_active", message: "no" } },
    { type: "error", error: { code: "invalid_api_key", message: "Bad key" } },
  );
  assert.deepEqual(failures, ["Bad key"]);
});

const message = (fields: Partial<OrchestratorMessage>) => ({ kind: "text", text: "", taskId: null, brief: null, ...fields }) as OrchestratorMessage;

test("late answers skip the spoken promise, task replies and anything already said", () => {
  const said = new Set<string>();
  const messages = [
    message({ id: "p", role: "bot", answers: "m1", text: "I'll check the passkey code." }),
    message({ id: "t", role: "bot", answers: "m1", text: "On it: Fix.", taskId: "t1" }),
    message({ id: "a", role: "bot", answers: "m1", text: "It's in auth.ts." }),
    message({ id: "x", role: "bot", answers: "m2", text: "Not a handoff." }),
    message({ id: "f", role: "event", kind: "failed", answers: "m1", text: "No Project matched." }),
  ];
  assert.deepEqual(lateAnswers(messages, new Set(["m1"]), said), ["It's in auth.ts.", "The task couldn't start: No Project matched."]);
  assert.deepEqual(lateAnswers(messages, new Set(["m1"]), said), []);
});

test("replacing the realtime key keeps the reach and use rules the saved one has", () => {
  const saved = { projects: ["github.com/acme/app"], delivery: "on-demand", askEachUse: true, unattended: false, note: "Mine" } as const;
  assert.deepEqual(realtimeKeyInput(" sk-new ", { ...saved, projects: [...saved.projects] }), {
    name: "REALTIME_VOICE_KEY",
    value: "sk-new",
    ...saved,
  });
  assert.deepEqual(realtimeKeyInput("sk-first", null), {
    name: "REALTIME_VOICE_KEY",
    value: "sk-first",
    projects: "all",
    note: "OpenAI key for Angelo's realtime voice calls",
  });
});

test("resampling keeps the length ratio and the base64 PCM round-trips", () => {
  const tone = Float32Array.from({ length: 160 }, (_, index) => Math.sin(index / 5) * 0.5);
  assert.equal(resample(tone, 16_000, 24_000).length, 240);
  assert.equal(resample(tone, 24_000, 24_000), tone);
  const bytes = pcmBytes(pcmBase64(Float32Array.of(0, 0.5, -1)));
  assert.deepEqual([...new Int16Array(bytes.buffer)], [0, 16384, -32767]);
});

test("a realtime call brings an idea up once it answered something and is quiet, naming the id answer_idea takes", () => {
  const { call, say, sent } = harness();
  const idea = { id: "realtime-idea", line: "I have an idea. Want me to do it?" };
  assert.equal(call.mention(idea), null);
  say(...spoken("u1", "What's open?"), { type: "response.created" }, { type: "response.output_audio.delta", item_id: "a1", delta: "AAAA" });
  say({ type: "response.output_audio_transcript.done", transcript: "Two PRs." }, { type: "response.done" });
  assert.equal(call.mention(idea), null);
  call.played();
  say({ type: "input_audio_buffer.speech_started" });
  assert.equal(call.mention(idea), "busy");
  say(
    ...spoken("u2", "Thanks"),
    { type: "response.created" },
    { type: "response.output_audio.delta", item_id: "a2", delta: "AAAA" },
    { type: "response.done" },
  );
  call.played();
  assert.equal(call.mention(idea), "said");
  assert.match(JSON.stringify(sent.at(-2)), /id realtime-idea.*answer_idea.*Want me to do it/);
  assert.equal(sent.at(-1)?.type, "response.create");
});

const reply = (itemId: string, said: string, ...calls: Record<string, unknown>[]) => [
  { type: "response.created" },
  { type: "response.output_audio.delta", item_id: itemId, delta: "AAAA" },
  { type: "response.output_audio_transcript.done", transcript: said },
  ...calls.map((item) => ({ type: "response.output_item.done", item: { type: "function_call", call_id: `call-${itemId}`, ...item } })),
  { type: "response.done", response: { status: "completed" } },
];
const says = (idea: string, answer = "yes") => ({ name: "answer_idea", arguments: JSON.stringify({ idea, answer }) });

/** A call that answered something and then asked OpenAI to bring `id` up. */
function askedAbout(id: string) {
  const run = harness({ answer_idea: () => ({ output: "Started." }) });
  run.say(...spoken("u1", "What's open?"), ...reply("a1", "Two PRs."));
  run.call.played();
  assert.equal(run.call.mention({ id, line: "I have an idea. Want me to do it?" }), "said");
  const played = () => {
    run.say(...reply("a2", "I have an idea. Want me to do it?"));
    run.call.played();
  };
  return { ...run, played };
}

test("a realtime yes starts an idea only as the caller's first turn after the question they heard", async () => {
  const heard = askedAbout("rt-heard");
  heard.played();
  heard.say(...spoken("u2", "Yes"), ...reply("a3", "", says("rt-heard")));
  await heard.settle();
  assert.deepEqual(heard.ran, [["answer_idea", { idea: "rt-heard", answer: "yes" }]]);

  const unrelated = askedAbout("rt-unrelated");
  unrelated.played();
  unrelated.say(...spoken("u2", "What time is it?"), ...reply("a3", "Noon."));
  unrelated.call.played();
  unrelated.say(...spoken("u3", "Okay, yes"), ...reply("a4", "", says("rt-unrelated")));
  await unrelated.settle();
  assert.deepEqual(unrelated.ran, []);
  assert.match(JSON.stringify(unrelated.sent), /function_call_output.*doesn't answer an idea/);

  const other = askedAbout("rt-other");
  other.played();
  other.say(...spoken("u2", "Yes"), ...reply("a3", "", says("an-idea-on-the-board")));
  await other.settle();
  assert.deepEqual(other.ran, []);

  const report = askedAbout("rt-report");
  report.played();
  report.call.announce("The build passed.");
  report.say(...reply("a3", "The build passed."));
  report.call.played();
  report.say(...spoken("u2", "Okay"), ...reply("a4", "", says("rt-report")));
  await report.settle();
  assert.deepEqual(report.ran, []);
});

test("a realtime question that was talked over, partly lost, cancelled or refused takes no yes, and can be asked on another call", async () => {
  const cut = {
    "talked over": ({ say }: ReturnType<typeof askedAbout>) =>
      say({ type: "response.created" }, { type: "response.output_audio.delta", item_id: "a2", delta: "AAAA" }),
    failed: ({ say, call }: ReturnType<typeof askedAbout>) => {
      say({ type: "response.created" }, { type: "response.output_audio.delta", item_id: "a2", delta: "AAAA" });
      say({ type: "response.done", response: { status: "failed" } });
      call.played();
    },
    "partly lost": ({ say, call }: ReturnType<typeof askedAbout>) => {
      say({ type: "response.created" }, { type: "response.output_audio.delta", item_id: "a2", delta: "AAAA" });
      call.lost();
      say({ type: "response.done", response: { status: "completed" } });
      call.played();
    },
    refused: ({ say }: ReturnType<typeof askedAbout>) => say({ type: "error", error: { code: "conversation_already_has_active_response" } }),
  };
  for (const [name, end] of Object.entries(cut)) {
    const run = askedAbout("rt-cut");
    end(run);
    run.say(...spoken("u2", "Yes"), ...reply("a3", "", says("rt-cut")));
    await run.settle();
    assert.deepEqual(run.ran, [], name);
    run.call.close();
  }
  assert.ok(askedAbout("rt-cut"));
});

test("a realtime call that already asked for a response is busy, and an idea waits for it", () => {
  const { call, say, sent } = harness();
  say(...spoken("u1", "What's open?"), ...reply("a1", "Two PRs."));
  call.played();
  call.announce("The build passed.");
  const asks = () => sent.filter((event) => event.type === "response.create").length;
  assert.equal(asks(), 1);
  assert.equal(call.mention({ id: "rt-pending", line: "I have an idea. Want me to do it?" }), "busy");
  call.announce("The tests passed.");
  assert.equal(asks(), 1);
  say(...reply("a2", "The build passed."));
  call.played();
  assert.equal(asks(), 2);
});
