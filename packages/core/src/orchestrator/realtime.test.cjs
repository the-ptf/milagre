const assert = require("node:assert/strict");
const test = require("node:test");
const { normalizeOrchestratorSettings } = require("@milagre/shared/orchestrator");
const { createRealtimeTools, realtimeSession, startRealtime } = require("./realtime.cjs");

const CONTEXT = {
  projects: [{ path: "/p/happiergym", name: "happiergym" }],
  tasks: ["t1 | Watch sync | checks failing | happiergym | claude"],
  board: { chats: [], pullRequests: { total: 1, items: [{ repo: "happiergym", title: "Watch sync", status: "checks failing" }] } },
  conversation: [],
};

const settings = (patch = {}) => normalizeOrchestratorSettings({ enabled: true, realtimeVoice: true, ...patch });

test("the session holds Angelo's call persona over the board, its tools, and the language, voice speed and model picked", () => {
  const session = realtimeSession({
    settings: settings({ callLanguage: "pt", callSpeed: 1.25, realtimeModel: "gpt-realtime-2.1" }),
    context: CONTEXT,
    transport: "websocket",
  });
  assert.equal(session.model, "gpt-realtime-2.1");
  assert.match(session.instructions, /You are Angelo/);
  assert.match(session.instructions, /happiergym \| Watch sync \| checks failing/);
  assert.match(session.instructions, /Brazilian Portuguese/);
  assert.deepEqual(
    session.tools.map((tool) => tool.name),
    ["read_board", "handoff", "answer_idea"],
  );
  assert.equal(session.audio.input.transcription.language, "pt");
  assert.equal(session.audio.output.speed, 1.25);
  assert.deepEqual(session.audio.input.format, { type: "audio/pcm", rate: 24_000 });
  const webrtc = realtimeSession({ settings: settings(), context: CONTEXT, transport: "webrtc" });
  assert.equal(webrtc.audio.input.format, undefined, "WebRTC negotiates its own audio");
  assert.equal(webrtc.model, "gpt-realtime-2.1-mini");
});

function fakeOpenAI(answers) {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url, init });
    const answer = answers.shift();
    return { ok: answer.status < 300, status: answer.status, json: async () => answer.json, text: async () => answer.text };
  };
  return { calls, fetcher };
}

test("a phone call gets a two-minute client secret, never the key; a desktop's offer is answered on the host", async () => {
  const session = realtimeSession({ settings: settings(), context: CONTEXT, transport: "websocket" });
  const phone = fakeOpenAI([{ status: 200, json: { value: "ek_phone" } }]);
  const started = await startRealtime({ key: "sk-host", session, fetcher: phone.fetcher });
  assert.deepEqual(started, {
    model: "gpt-realtime-2.1-mini",
    clientSecret: "ek_phone",
    url: "https://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini",
  });
  assert.equal(phone.calls[0].init.headers.Authorization, "Bearer sk-host");
  assert.deepEqual(JSON.parse(phone.calls[0].init.body).expires_after, { anchor: "created_at", seconds: 120 });

  const desktop = fakeOpenAI([
    { status: 200, json: { value: "ek_desk" } },
    { status: 201, text: "v=0 answer" },
  ]);
  const answered = await startRealtime({ key: "sk-host", session, sdp: "v=0 offer", fetcher: desktop.fetcher });
  assert.deepEqual(answered, { model: "gpt-realtime-2.1-mini", sdp: "v=0 answer" });
  assert.equal(desktop.calls[1].url, "https://api.openai.com/v1/realtime/calls");
  assert.equal(desktop.calls[1].init.headers.Authorization, "Bearer ek_desk");
  assert.equal(desktop.calls[1].init.body, "v=0 offer");
});

test("without a key, or with one OpenAI refuses, the call says where to fix it", async () => {
  const session = realtimeSession({ settings: settings(), context: CONTEXT, transport: "websocket" });
  await assert.rejects(startRealtime({ key: null, session }), /Save an OpenAI API key for realtime voice/);
  const refused = fakeOpenAI([{ status: 401, json: { error: { message: "Incorrect API key" } } }]);
  await assert.rejects(startRealtime({ key: "sk-bad", session, fetcher: refused.fetcher }), /OpenAI refused the realtime voice key/);
  const broken = fakeOpenAI([{ status: 500, json: { error: { message: "overloaded" } } }]);
  await assert.rejects(startRealtime({ key: "sk-host", session, fetcher: broken.fetcher }), /couldn't start the call \(500: overloaded\)/);
});

test("tools: read_board reads the board again, handoff sends the request as a call message that keeps its promise", async () => {
  const sent = [];
  const tools = createRealtimeTools({
    context: async () => CONTEXT,
    send: async (text, options) => (sent.push([text, options]), { messageId: "m1" }),
  });
  assert.match((await tools("call-1", "read_board")).output, /Watch sync \| checks failing/);
  const promise = "I'll have the Watch sync task fix its checks and tell you in the chat.";
  assert.deepEqual(await tools("call-1", "handoff", { request: " Fix the Watch sync checks ", promise }), {
    output: `Handed off. Now say: ${promise}`,
    messageId: "m1",
  });
  assert.deepEqual(sent, [["Fix the Watch sync checks", { call: "call-1", promised: promise }]]);
  assert.match((await tools("call-1", "handoff", { request: "x" })).output, /needs the request and the promise/);
  assert.match((await tools("call-1", "rm_rf")).output, /no tool named rm_rf/);
  assert.equal(sent.length, 1);
});

test("answer_idea takes a clear yes or no to an idea on the board, and a yes hands back the message its results answer", async () => {
  const ideas = { i1: { status: "accepted", messageId: "m1" }, i2: { status: "dismissed", messageId: null } };
  const asked = [];
  const run = createRealtimeTools({
    context: async () => ({ ...CONTEXT, ideas: ["i1 | Fix the same crash on iPad | happiergym"] }),
    send: async () => ({ messageId: null }),
    answerIdea: (id, action) => {
      asked.push([id, action]);
      return ideas[id] ?? { status: null, messageId: null };
    },
  });
  assert.match((await run("call-1", "read_board")).output, /i1 \| Fix the same crash on iPad \| happiergym/);
  assert.equal((await run("call-1", "answer_idea", { idea: "i1", answer: "yes" })).messageId, "m1");
  assert.match((await run("call-1", "answer_idea", { idea: "i2", answer: "no" })).output, /Dropped/);
  assert.equal((await run("call-1", "answer_idea", { idea: "i1", answer: "maybe" })).messageId, undefined);
  assert.deepEqual(asked, [
    ["i1", "accept"],
    ["i2", "dismiss"],
  ]);
});
