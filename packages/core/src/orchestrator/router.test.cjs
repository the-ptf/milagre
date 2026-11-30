const assert = require("node:assert/strict");
const test = require("node:test");
const { partialReply, routeTask } = require("./router.cjs");

test("the reply is read out of a JSON answer while it is still being written", () => {
  assert.equal(partialReply('{"intent": "chat", "rep'), "");
  assert.equal(partialReply('{"intent": "chat", "reply": "Two tasks need you. The'), "Two tasks need you. The");
  assert.equal(partialReply('{"intent":"chat","reply":"He said \\"go\\".\\nOk'), 'He said "go".\nOk');
  assert.equal(partialReply('{"reply": "Você tem \\u00e9 tudo", "task": null}'), "Você tem é tudo");
  assert.equal(partialReply('{"reply": "Cut at a backslash \\'), "Cut at a backslash ");
});

test("on a call the streamed reply drops sentences with links, like the final reply", async () => {
  const drafts = [];
  const answer = '{"intent": "chat", "reply": "Two tasks need you. See https://github.com/x/pull/1 for the PR. Want me to start?"}';
  const call = async ({ onText }) => {
    onText?.(answer.slice(0, 60));
    onText?.(answer);
    return answer;
  };
  const route = await routeTask({
    prompt: "what needs me?",
    projects: [{ path: "/p", name: "p" }],
    roles: [{ id: "build", enabled: true }],
    call,
    spoken: "en",
    onReply: (draft) => drafts.push(draft),
  });
  assert.equal(route.reply, "Two tasks need you. Want me to start?");
  assert.deepEqual(drafts.at(-1), { text: "Two tasks need you. Want me to start?", closed: true });
  assert.ok(drafts.every((draft) => !draft.text.includes("github.com")));
});

test("a reply is whole once its closing quote arrives, before the fields after it, except a followup's", async () => {
  const draftsFor = async (intent) => {
    const open = `{"intent": "${intent}", "reply": "Sent to Dark mode`;
    const drafts = [];
    await routeTask({
      prompt: "use the system setting",
      projects: [{ path: "/p", name: "p" }],
      roles: [{ id: "build", enabled: true }],
      call: async ({ onText }) => {
        onText?.(open);
        onText?.(`${open}.", "task": `);
        return null;
      },
      onReply: (draft) => drafts.push(draft),
    });
    return drafts;
  };
  assert.deepEqual(await draftsFor("chat"), [
    { text: "Sent to Dark mode", closed: false },
    { text: "Sent to Dark mode.", closed: true },
  ]);
  assert.deepEqual((await draftsFor("followup")).at(-1), { text: "Sent to Dark mode.", closed: false });
});

test("a question that needs a look elsewhere routes to the assistant Chat with a one-line lead", async () => {
  const route = await routeTask({
    prompt: "anything from Ana in Slack today?",
    projects: [{ path: "/p", name: "p" }],
    roles: [{ id: "build", enabled: true }],
    call: async () => JSON.stringify({ intent: "assist", reply: "Checking Slack.", task: null, project: null }),
  });
  assert.equal(route.intent, "assist");
  assert.equal(route.reply, "Checking Slack.");
});
