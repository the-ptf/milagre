const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { randomBytes, randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const http = require("node:http");
const { setTimeout: delay } = require("node:timers/promises");
const { WebSocket } = require("ws");
const { startDaemon } = require("./server.cjs");
const { forPhone, runsForPhone, startMobileBridge, METHODS } = require("./mobile-bridge.cjs");
const { connect } = require("./client.cjs");
const { ensureDaemon } = require("./bootstrap.cjs");
const { demoRuntimeOptions } = require("./demo-agent.cjs");

test("phone projections preserve PR references without shell output", () => {
  const { forChatList } = require("./mobile-bridge.cjs");
  const project = {
    state: {
      sessions: { 1: { id: 1 } },
      messages: [
        { id: 1, session_id: 1, body: "Open a PR", role: "user" },
        {
          id: 2,
          session_id: 1,
          body: "",
          role: "assistant",
          steps: [{ kind: "shell", status: "done", detail: "$ gh pr create --fill\nhttps://github.com/example/project/pull/246" }],
        },
        { id: 3, session_id: 1, body: "Next", role: "user" },
      ],
      tasks: {},
    },
  };
  for (const copy of [forPhone(project), forChatList(project, { runs: {} }).project]) {
    assert.deepEqual(copy.pullRequestRefs, { 1: ["https://github.com/example/project/pull/246"] });
    assert.ok(copy.state.messages.every((message) => !message.steps?.some((step) => step.detail?.includes("gh pr create"))));
  }
  assert.equal(project.pullRequestRefs, undefined, "projection metadata does not change stored state");
});

test("/runs takes one Project's turns by key, the same shape as before, without copying the others", () => {
  const { projectRuns } = require("./mobile-bridge.cjs");
  const mine = { text: "here", steps: [] };
  const theirs = { text: "elsewhere", steps: [] };
  const all = { runs: { "/p#1": mine, "/p-other#2": theirs, "/p#3": mine }, seq: 7 };
  const own = projectRuns(all, "/p");
  assert.deepEqual(Object.keys(own.runs), ["/p#1", "/p#3"]);
  assert.equal(own.seq, 7);
  assert.equal(own.runs["/p#1"], mine, "a run of the Project is passed on as it is (runsForPhone slims a copy)");
  assert.deepEqual(projectRuns({ runs: undefined, seq: 0 }, "/p"), { runs: {}, seq: 0 });
});

test("overlapping runs reads share one host read until an event comes in, and none is kept once it lands", async () => {
  const { sharedRead } = require("./mobile-bridge.cjs");
  let calls = 0;
  const answers = [];
  const shared = sharedRead(
    () =>
      new Promise((resolve) => {
        calls++;
        answers.push(resolve);
      }),
  );
  const first = shared.read();
  const second = shared.read();
  await delay(0);
  assert.equal(calls, 1, "a read while one is on its way shares it");
  shared.changed();
  const third = shared.read();
  await delay(0);
  assert.equal(calls, 2, "after an event, a read goes to the host again: the one on its way may predate the change");
  answers[0]("a");
  answers[1]("b");
  assert.deepEqual(await Promise.all([first, second, third]), ["a", "a", "b"]);
  const fourth = shared.read();
  await delay(0);
  assert.equal(calls, 3, "a landed read is never reused");
  answers[2]("c");
  assert.equal(await fourth, "c");
  const failing = sharedRead(() => Promise.reject(new Error("busy")));
  await assert.rejects(failing.read(), /busy/);
  await assert.rejects(failing.read(), /busy/, "a failed read is not kept either");
});

async function exited(pid) {
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await delay(20);
  }
}

async function fixture(t, { runtimeOptions = {}, bridgeOptions = {} } = {}) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-mobile-")));
  const dataDir = path.join(root, "profile");
  const project = path.join(root, "project");
  await fs.mkdir(project);
  execFileSync("git", ["init", "-b", "main", project], { stdio: "ignore" });
  const daemon = await startDaemon({
    dataDir,
    homeDir: dataDir,
    version: "test",
    runtimeOptions: {
      environmentReady: Promise.resolve(),
      titleModels: {},
      agentCli: Object.assign(async () => ({ command: null, problem: "Test has no provider" }), { invalidate() {} }),
      ...runtimeOptions,
      // Fixture-owned paths must win over demo options, including an undefined worktreeRoot.
      worktreeRoot: path.join(root, "worktrees"),
    },
  });
  const token = randomBytes(32).toString("hex");
  const bridge = await startMobileBridge({ dataDir, port: 0, token, ...bridgeOptions });
  t.after(async () => {
    await bridge.close();
    await daemon.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const request = (route, options = {}) => fetch(bridge.url + route, { ...options, headers: { authorization: `Bearer ${token}`, ...options.headers } });
  const rpc = (method, args = []) =>
    request("/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ v: 1, method, args }) });
  return { dataDir, project, bridge, request, rpc, token, daemon };
}

test("phone and desktop receive the same Project icon, including large repository images and icon resets", async (t) => {
  const { dataDir, project, rpc } = await fixture(t);
  const png = await fs.readFile(path.join(__dirname, "../../desktop/app/public/logo-milagre-image.png"));
  const repositoryIcon = `data:image/png;base64,${png.toString("base64")}`;
  assert.ok(repositoryIcon.length > 600_000, "exercise the full-size icon previously replaced with a folder on phones");
  await fs.mkdir(path.join(project, ".milagre"));
  await fs.writeFile(path.join(project, ".milagre/icon.png"), png);
  const desktop = await connect({ dataDir });
  t.after(() => desktop.close());
  await desktop.call("project:open", [project]);
  const phoneCall = async (method, args) => {
    const response = await rpc(method, args);
    assert.equal(response.status, 200);
    return (await response.json()).result;
  };
  assert.equal(await desktop.call("project:image", [project]), repositoryIcon);
  assert.ok((await phoneCall("project:image", [project])) === repositoryIcon, "phone receives the repository icon unchanged");
  const chosenIcon = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  assert.equal(await phoneCall("project:set-icon", [project, chosenIcon]), chosenIcon);
  assert.equal(await desktop.call("project:image", [project]), chosenIcon);
  assert.ok((await phoneCall("project:set-icon", [project, null])) === repositoryIcon, "reset restores the repository icon on phones");
  assert.equal(await phoneCall("project:image", [project]), await desktop.call("project:image", [project]));
});

test("inbox question and approval actions settle through the owner, and Clear removes unread outcomes", async (t) => {
  const { rpc, request, project } = await fixture(t, { runtimeOptions: demoRuntimeOptions() });
  await rpc("project:open", [project]);
  const opened = (await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result;
  const worktreeId = Object.values(opened.project.state.worktrees)[0].id;
  const snapshot = async () => (await (await request("/inbox")).json()).result;
  const waitFor = async (predicate) => {
    for (let i = 0; i < 100; i++) {
      const inbox = await snapshot();
      if (predicate(inbox)) return inbox;
      await delay(20);
    }
    throw new Error("Inbox did not settle");
  };
  for (const body of ["question", "approval"]) {
    assert.equal((await rpc("chat:send", [{ projectPath: project, worktreeId, body, provider: "codex", model: "demo", permissionMode: "ask" }])).status, 200);
  }
  const waiting = await waitFor((inbox) => inbox.items.length === 2);
  const question = waiting.items.find((item) => item.status === "question");
  const approval = waiting.items.find((item) => item.status === "approval");
  assert.ok(question.question);
  assert.ok(approval.permission);
  const answer = await rpc("agent:answer-question", [
    { chatId: question.key, requestId: question.question.requestId, answers: { next: ["Read a Chat"] }, summary: "Next step: Read a Chat" },
  ]);
  assert.equal((await answer.json()).result, true);
  const allow = await rpc("agent:respond-permission", [{ chatId: approval.key, requestId: approval.permission.requestId, decision: "allow" }]);
  assert.equal((await allow.json()).result, true);
  const finished = await waitFor((inbox) => inbox.items.length === 2 && inbox.items.every((item) => item.status === "completed"));
  assert.ok(finished.items.some((item) => item.preview.includes("answer received")));
  for (const item of finished.items) {
    await rpc("chat:patch", [item.projectPath, Number(item.key.split("#").at(-1)), { unread: false }]);
  }
  await waitFor((inbox) => !inbox.items.length && !inbox.agents.length);
});

test("Live Activity answers reach the real question handler and persist one answer", async (t) => {
  const { rpc, request, project } = await fixture(t, { runtimeOptions: demoRuntimeOptions() });
  await rpc("project:open", [project]);
  const initial = (await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result;
  const sessionId = Object.values(initial.project.state.sessions)[0].id;
  await rpc("chat:send", [{ projectPath: project, sessionId, body: "question", provider: "codex", model: "demo", permissionMode: "ask" }]);
  const deviceId = "b6e2df4b-972b-4e7b-bc65-6cda0a173798";
  let state;
  for (let i = 0; i < 100; i++) {
    state = (await (await rpc("live-activity:state", [{ deviceId }])).json()).result;
    if (state?.question) break;
    await delay(20);
  }
  assert.ok(state.question);
  const action = { deviceId, target: state.question.target, position: 1, option: 0 };
  const answered = await rpc("live-activity:answer", [action]);
  assert.equal(answered.status, 200);
  assert.equal((await answered.json()).result.status, "accepted");
  assert.notEqual((await rpc("live-activity:answer", [action])).status, 200);
  const after = (await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result;
  const answers = after.project.state.messages.filter((message) => message.body === "Next step: Read a Chat");
  assert.equal(answers.length, 1);
  assert.equal(after.runs.runs[`${project}#${sessionId}`], undefined);
});

test("mobile bridge forwards commands to the existing owner and reads cached snapshots", async (t) => {
  const { dataDir, project, bridge, request, rpc } = await fixture(t);
  assert.match(bridge.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal((await rpc("daemon:status")).status, 200);
  assert.equal((await request("/snapshot?projectPath=" + encodeURIComponent(project))).status, 409);
  const opened = (await (await rpc("project:open", [project])).json()).result;
  assert.deepEqual(Object.keys(opened).sort(), ["name", "path"], "the phone reads state from /snapshot, not from open");
  const session = Object.values((await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result.project.state.sessions)[0];
  const client = await connect({ dataDir });
  t.after(() => client.close());
  await client.call("chat:patch", [project, session.id, { title: "Updated from socket" }]);
  const snapshot = (await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result;
  assert.equal(snapshot.project.state.sessions[session.id].title, "Updated from socket");
  assert.deepEqual(snapshot.runs.runs, {});
  await bridge.close();
  assert.equal((await client.call("daemon:status")).version, "test");
});

test("a snapshot can open a Project and return its resolved path in the same response", async (t) => {
  const { project, request, rpc } = await fixture(t);
  const alias = path.join(path.dirname(project), "project-alias");
  await fs.symlink(project, alias);
  const response = await request("/snapshot?projectPath=" + encodeURIComponent(alias), { headers: { "x-milagre-open": "project" } });
  assert.equal(response.status, 200);
  const combined = await response.json();
  assert.deepEqual(combined.opened, { path: project });
  assert.equal(combined.result.project.path, project);
  assert.equal((await rpc("project:open", [project])).status, 200);
  const legacy = await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json();
  assert.deepEqual(combined.result, legacy.result);
});

test("combined snapshot opens preserve unknown Project and confinement errors", async (t) => {
  const { project, dataDir, token, request, rpc } = await fixture(t);
  const missing = path.join(project, "missing");
  const combinedResponse = await request("/snapshot?projectPath=" + encodeURIComponent(missing), { headers: { "x-milagre-open": "project" } });
  const combined = await combinedResponse.json();
  const legacyResponse = await rpc("project:open", [missing]);
  const legacy = await legacyResponse.json();
  assert.equal(combinedResponse.status, legacyResponse.status);
  assert.deepEqual(combined.error, legacy.error);
  assert.equal(combined.opened, null);

  const confined = await startMobileBridge({ dataDir, port: 0, token, allowedRoot: project });
  t.after(() => confined.close());
  const outside = path.dirname(project);
  const headers = { authorization: `Bearer ${token}`, "x-milagre-open": "project" };
  const deniedResponse = await fetch(confined.url + "/snapshot?projectPath=" + encodeURIComponent(outside), { headers });
  const denied = await deniedResponse.json();
  const refusedResponse = await fetch(confined.url + "/rpc", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ v: 1, method: "project:open", args: [outside] }),
  });
  const refused = await refusedResponse.json();
  assert.equal(deniedResponse.status, refusedResponse.status);
  assert.deepEqual(denied.error, refused.error);
  assert.equal(denied.opened, null);
});

test("a phone opens a named Link and sends one shared Chat with two owned Worktrees", async (t) => {
  const demo = demoRuntimeOptions();
  // The Projects the agent changes: each gets the shared Chat's Worktree first, as a real agent's would.
  const edits = [];
  const createSession = (provider, context) => {
    const session = demo.createSession(provider, context);
    const startTurn = session.startTurn.bind(session);
    session.startTurn = async (turn) => {
      const tool = context.linked?.tools.find((item) => item.name === "link_worktree_create");
      if (tool) for (const project of edits) await tool.run({ project });
      return startTurn(turn);
    };
    return session;
  };
  const { dataDir, project, rpc, request, bridge, token } = await fixture(t, { runtimeOptions: { ...demo, createSession } });
  const second = path.join(path.dirname(project), "second");
  await fs.mkdir(second);
  execFileSync("git", ["init", "-b", "main", second], { stdio: "ignore" });
  for (const folder of [project, second]) {
    await fs.writeFile(path.join(folder, "status.txt"), "Original\n");
    execFileSync("git", ["-C", folder, "add", "."]);
    execFileSync("git", ["-C", folder, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Fixture"]);
    assert.equal((await rpc("project:open", [folder])).status, 200);
  }
  const registryResponse = await rpc("project:registry");
  assert.equal(registryResponse.status, 200);
  const registered = (await registryResponse.json()).result;
  edits.push(...registered.map((item) => item.name));
  const made = await rpc("link:create", [{ name: "Together", projectIds: registered.map((item) => item.id) }]);
  assert.equal(made.status, 200);
  const link = (await made.json()).result;
  const desktopReader = await connect({ dataDir });
  try {
    assert.deepEqual(
      await desktopReader.call("worktree:roots"),
      [path.join(path.dirname(project), "worktrees")],
      "Undefined demo options must not replace the fixture's temporary Worktree root",
    );
    await desktopReader.call("link:update", [{ ...link, hidden: true }]);
    const hiddenAttempt = await rpc("link:update", [{ ...link, hidden: false }]);
    assert.equal(hiddenAttempt.status, 200);
    assert.equal((await desktopReader.call("link:list"))[0].hidden, true, "A phone Link update never alters the Mac's own Link visibility");
    const listed = await (await rpc("link:list")).json();
    assert.equal(listed.result[0].hidden, undefined, "The Mac's own Link visibility is not sent to the phone");
    assert.equal((await rpc("project:set-hidden", [project, true])).status, 403, "Project visibility is kept on each device, not mutated over mobile RPC");
    await desktopReader.call("link:update", [{ ...link, hidden: false }]);
  } finally {
    desktopReader.close();
  }
  const owner = `milagre-link:${link.id}`;
  const snapshotRoute = "/snapshot?projectPath=" + encodeURIComponent(owner);
  const openedResponse = await request(snapshotRoute, { headers: { "x-milagre-open": "link" } });
  assert.equal(openedResponse.status, 200);
  const openedLink = await openedResponse.json();
  assert.deepEqual(openedLink.opened, { path: owner });
  assert.equal(openedLink.result.link.link.id, link.id);
  const initial = (await (await request(snapshotRoute)).json()).result;
  assert.equal(initial.link.link.id, link.id);
  assert.equal(initial.link.projects.length, 2);
  assert.deepEqual(initial.link.state.sessions, {});
  const uploaded = await request("/attachments", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ projectPath: owner, name: "notes.txt", base64: Buffer.from("Shared draft attachment").toString("base64") }),
  });
  assert.equal(uploaded.status, 200, "A Link draft can attach files before allocating Worktrees");
  const draft = (await uploaded.json()).result;
  const socket = new WebSocket(bridge.url.replace("http:", "ws:") + "/live?projectPath=" + encodeURIComponent(owner), {
    headers: { authorization: `Bearer ${token}` },
  });
  t.after(() => socket.terminate());
  await new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  const signals = [];
  socket.on("message", (raw) => signals.push(JSON.parse(String(raw)).type));
  const sent = {
    linkId: link.id,
    sessionId: null,
    operationId: randomUUID(),
    body: "hello",
    files: [draft.path],
    provider: "codex",
    model: "test",
    permissionMode: "auto",
  };
  const answer = await rpc("link:send", [sent]);
  assert.equal(answer.status, 200);
  const id = (await answer.json()).result.sessionId;
  assert.equal((await (await rpc("link:send", [sent])).json()).result.sessionId, id, "retry reuses the shared Chat");
  await fs.rm(draft.path);
  assert.equal((await (await rpc("link:send", [sent])).json()).result.sessionId, id, "a retry of an accepted send answers after its file is gone");
  const { SEALED_HEADER, SEALED_VALUE, PHONE_HEADER } = require("./sealed-channel.cjs");
  const fromAnotherPhone = await request("/rpc", {
    method: "POST",
    headers: { "content-type": "application/json", [SEALED_HEADER]: SEALED_VALUE, [PHONE_HEADER]: "another-phone" },
    body: JSON.stringify({ v: 1, method: "link:send", args: [sent] }),
  });
  assert.equal(fromAnotherPhone.status, 403, "another device can't reuse this one's accepted send to skip the check");
  assert.equal((await rpc("link:send", [{ ...sent, operationId: randomUUID() }])).status, 403, "a new send is checked again");
  const client = await connect({ dataDir });
  t.after(() => client.close());
  let saved;
  for (let i = 0; i < 80; i++) {
    saved = (await (await request(snapshotRoute)).json()).result;
    if (saved.link.state.messages.some((message) => message.role === "assistant")) break;
    await delay(50);
  }
  assert.equal(Object.keys(saved.link.state.sessions).length, 1);
  assert.equal(saved.link.state.sessions[id].worktrees.length, 2);
  const png = Buffer.from("89504e470d0a1a0a00000000", "hex");
  const media = (file) => request(`/media?projectPath=${encodeURIComponent(owner)}&path=${encodeURIComponent(file)}`);
  for (const member of saved.link.state.sessions[id].worktrees) {
    assert.ok(
      (await fs.realpath(member.worktreePath)).startsWith(path.join(path.dirname(project), "worktrees") + path.sep),
      "Every owned Worktree stays inside the fixture so teardown removes it",
    );
    const image = path.join(member.worktreePath, "screenshot.png");
    await fs.writeFile(image, png);
    assert.equal((await media(image)).status, 200, "Images in either owned Worktree are available to the shared Chat");
  }
  const outside = path.join(path.dirname(project), "unrelated.png");
  await fs.writeFile(outside, png);
  const alias = path.join(saved.link.state.sessions[id].worktrees[0].worktreePath, "outside.png");
  await fs.symlink(outside, alias);
  assert.equal((await media(outside)).status, 403);
  assert.equal((await media(alias)).status, 403, "An owned Worktree symlink cannot share an unrelated file");
  for (const files of [[outside], [alias]]) {
    const planted = await rpc("link:send", [{ ...sent, sessionId: id, operationId: randomUUID(), files }]);
    assert.equal(planted.status, 403, "a Link Chat attaches only files in its Worktrees or uploads");
  }
  assert.deepEqual(saved.link.state.messages.find((message) => message.role === "user").files, [draft.path], "an upload still attaches to a Link Chat");
  assert.equal(saved.link.state.messages.filter((message) => message.role === "user").length, 1);
  assert.ok(saved.link.state.messages.some((message) => message.role === "assistant"));
  for (let i = 0; i < 40 && !signals.includes("project"); i++) await delay(50);
  assert.ok(signals.includes("project"), "Link state wakes the phone live socket");
  const message = saved.link.state.messages.at(-1);
  assert.equal((await (await request("/message?projectPath=" + encodeURIComponent(owner) + "&id=" + message.id)).json()).result.id, message.id);
  assert.equal((await request("/runs?projectPath=" + encodeURIComponent(owner))).status, 200);
  assert.equal((await rpc("chat:patch", [owner, id, { title: "From phone" }])).status, 200);
  assert.equal((await (await request(snapshotRoute)).json()).result.link.state.sessions[id].title, "From phone");
  // The phone deletes the Link as the desktop does: the screenshots above leave both Worktrees changed, so both stay.
  assert.deepEqual((await (await rpc("link:delete-check", [link.id])).json()).result, { chats: 1, running: [] });
  const deleted = (await (await rpc("link:delete", [link.id])).json()).result;
  assert.deepEqual(deleted.removed, []);
  assert.equal(deleted.kept.length, 2);
  assert.deepEqual((await (await rpc("link:list")).json()).result, []);
});

test("mobile archives finished subagents through the shared owner and restores their output", async (t) => {
  const { project, dataDir, rpc, request } = await fixture(t);
  const subagents = ["completed", "failed", "cancelled", "unknown"].map((status) => ({
    id: status,
    title: status,
    status,
    startedAt: 1,
    updatedAt: 2,
    transcript: [{ id: "message", kind: "message", text: "Preserved output" }],
  }));
  await fs.mkdir(path.join(project, ".milagre"));
  await fs.writeFile(
    path.join(project, ".milagre/coordination.json"),
    JSON.stringify({
      next_id: 3,
      projects: { 1: { id: 1, name: "project" } },
      worktrees: { 1: { id: 1, project_id: 1, path: project, name: "main" } },
      sessions: { 2: { id: 2, worktree_id: 1, agent_name: "main", status: "Created", subagents } },
      messages: [],
      tasks: {},
    }),
  );
  await rpc("project:open", [project]);
  assert.equal((await rpc("chat:archive-finished-subagents", [project, 2])).status, 200);
  const desktop = await connect({ dataDir });
  t.after(() => desktop.close());
  const state = (await desktop.call("project:open", [project])).state;
  assert.deepEqual(
    state.sessions[2].subagents.filter((agent) => agent.archived).map((agent) => agent.id),
    ["completed", "failed", "cancelled"],
  );
  assert.equal((await rpc("chat:archive-subagent", [project, 2, "completed", false])).status, 200);
  const phone = (await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result;
  const restored = phone.project.state.sessions[2].subagents.find((agent) => agent.id === "completed");
  assert.equal(Boolean(restored.archived), false);
  assert.equal(restored.transcript[0].text, "Preserved output");
});

test("the phone shows the end of a long subagent transcript, and archived subagents as summaries, from a bridge that holds only those", async (t) => {
  const { project, rpc, request } = await fixture(t);
  const transcript = Array.from({ length: 30 }, (_, index) => ({ id: `e${index + 1}`, kind: "message", text: `Entry ${index + 1}` }));
  await fs.mkdir(path.join(project, ".milagre"));
  await fs.writeFile(
    path.join(project, ".milagre/coordination.json"),
    JSON.stringify({
      next_id: 3,
      projects: { 1: { id: 1, name: "project" } },
      worktrees: { 1: { id: 1, project_id: 1, path: project, name: "main" } },
      sessions: {
        2: {
          id: 2,
          worktree_id: 1,
          agent_name: "main",
          status: "Created",
          subagents: [
            { id: "child", title: "Review", status: "completed", startedAt: 1, updatedAt: 2, transcript },
            { id: "old", title: "Old", status: "completed", startedAt: 1, updatedAt: 2, archived: true, latestActivity: "Finished", transcript },
          ],
        },
      },
      messages: [],
      tasks: {},
    }),
  );
  await rpc("project:open", [project]);
  const phone = (await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result;
  assert.deepEqual(
    phone.project.state.sessions[2].subagents[0].transcript.map((item) => item.id),
    ["e27", "e28", "e29", "e30"],
  );
  // The phone never shows an archived subagent, so the bridge holds it as a summary.
  const archived = phone.project.state.sessions[2].subagents[1];
  assert.deepEqual([archived.title, archived.detailsOnDemand, archived.transcript, archived.latestActivity], ["Old", true, [], undefined]);
});

test("the phone can load the real skill catalog for its project", async (t) => {
  const { project, rpc } = await fixture(t);
  await rpc("project:open", [project]);
  await fs.mkdir(path.join(project, ".agents", "skills", "phone-skill"), { recursive: true });
  await fs.writeFile(
    path.join(project, ".agents", "skills", "phone-skill", "SKILL.md"),
    "---\nname: phone-skill\ndescription: A skill from the project.\n---\nDo the work.\n",
  );
  const response = await rpc("skills:list", [project]);
  assert.equal(response.status, 200);
  const catalog = (await response.json()).result;
  assert.ok(catalog.skills.some((skill) => skill.name === "phone-skill" && skill.description === "A skill from the project."));
  assert.ok(
    ["tldr", "milagre", "milagre-advisor", "milagre-committee", "milagre-help"].every((name) => catalog.skills.some((skill) => skill.name === name)),
    "bundled skills reach the phone",
  );
  assert.equal((await rpc("skills:list", [os.homedir()])).status, 409, "the daemon still requires a known folder");
  const skill = catalog.skills.find((item) => item.name === "phone-skill");
  const read = await rpc("skills:read", [project, skill.path]);
  assert.equal(read.status, 200);
  assert.ok((await read.json()).result.includes("Do the work."), "the phone reads a listed SKILL.md");
});

test("HTTP guard rejects unauthorized, cross-origin, malformed and unsupported requests", async (t) => {
  const { bridge, request, rpc, token } = await fixture(t);
  assert.equal((await fetch(bridge.url + "/snapshot")).status, 401);
  assert.equal((await request("/snapshot", { headers: { authorization: "Bearer wrong" } })).status, 401);
  assert.equal((await request("/snapshot", { headers: { origin: "https://evil.example" } })).status, 403);
  const hostileHost = await new Promise((resolve, reject) => {
    const req = http.get(bridge.url + "/snapshot", { headers: { host: "evil.example", authorization: `Bearer ${token}` } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject);
  });
  assert.equal(hostileHost, 403);
  const androidHost = await new Promise((resolve, reject) => {
    const req = http.request(
      bridge.url + "/rpc",
      { method: "POST", headers: { host: `10.0.2.2:${new URL(bridge.url).port}`, authorization: `Bearer ${token}`, "content-type": "application/json" } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify({ v: 1, method: "daemon:status", args: [] }));
  });
  assert.equal(androidHost, 200);
  assert.equal((await rpc("git:commit", ["/tmp/nope"])).status, 403);
  // The phone may ask for a removal, but the daemon refuses one outside a Project it has open.
  assert.equal((await rpc("worktree:remove", ["/tmp/nope"])).status, 409);
  assert.equal((await rpc("daemon:stop")).status, 403);
  assert.equal((await request("/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: "{" })).status, 400);
  assert.equal((await request("/rpc", { method: "POST", body: JSON.stringify({ v: 1, method: "daemon:status", args: [] }) })).status, 415);
  assert.equal(
    (
      await request("/rpc", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ v: 2, method: "daemon:status", args: [] }),
      })
    ).status,
    400,
  );
  assert.equal((await request("/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: "x".repeat(1024 * 1024 + 1) })).status, 413);
});

test("mobile can manage Chat metadata and create Worktrees, and read changes only in open Projects", async (t) => {
  const { project, rpc, request } = await fixture(t);
  execFileSync("git", ["-C", project, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-m", "Initial"], {
    stdio: "ignore",
  });
  await rpc("project:open", [project]);
  const chat = Object.values((await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result.project.state.sessions)[0];
  assert.equal((await rpc("chat:patch", [project, chat.id, { title: "Mobile name", archived: true }])).status, 200);
  let state = (await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result;
  assert.equal(state.project.state.sessions[chat.id].title, "Mobile name");
  assert.equal(state.project.state.sessions[chat.id].archived, true);
  assert.equal((await rpc("project:branches", [project])).status, 200);
  const created = await rpc("worktree:create", [{ projectPath: project, baseBranch: "main", prompt: "Mobile feature" }]);
  assert.equal(created.status, 200);
  const result = (await created.json()).result;
  assert.ok(result.project.state.worktrees[result.worktreeId]);
  // Only the new worktree and its Chat travel back: a large Project's whole state is too big for the phone's socket.
  assert.deepEqual(Object.keys(result.project.state.worktrees), [String(result.worktreeId)]);
  assert.deepEqual(result.project.state.messages, []);
  assert.ok(Object.values(result.project.state.sessions).length >= 1);
  assert.ok(Object.values(result.project.state.sessions).every((session) => session.worktree_id === result.worktreeId));
  assert.equal(result.project.state.sessions[chat.id], undefined, "the main checkout's Chat stays out");
  await fs.writeFile(path.join(project, "mobile.txt"), "A change from the computer\n");
  const files = (await (await rpc("git:diff-files", [{ cwd: project, mode: "uncommitted" }])).json()).result;
  assert.ok(files.files.some((file) => file.path === "mobile.txt"));
  const diff = (await (await rpc("git:diff-file", [{ cwd: project, mode: "uncommitted", path: "mobile.txt", untracked: true }])).json()).result;
  assert.match(diff.patch, /\+A change from the computer/);
  assert.equal((await rpc("git:diff-files", [{ cwd: os.homedir(), mode: "uncommitted" }])).status, 409);
  assert.equal((await rpc("git:diff-file", [{ cwd: project, mode: "uncommitted", path: "../outside" }])).status, 409);
  for (const method of ["git:commit", "git:push", "git:open-pr", "daemon:stop"]) assert.equal((await rpc(method)).status, 403);
});

test("the phone checks a Chat's worktree and removes a clean Milagre worktree, and a changed one is refused", async (t) => {
  const { project, request, rpc } = await fixture(t);
  execFileSync("git", ["-C", project, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-m", "Initial"], {
    stdio: "ignore",
  });
  await rpc("project:open", [project]);
  const json = async (response) => {
    const body = await response.json();
    assert.equal(response.status, 200, body.error?.message);
    return body.result;
  };
  const roots = await json(await rpc("worktree:roots"));
  assert.ok(Array.isArray(roots) && roots.length > 0);
  const create = async (prompt) => {
    const created = await json(await rpc("worktree:create", [{ projectPath: project, baseBranch: "main", prompt }]));
    const worktree = created.project.state.worktrees[created.worktreeId];
    const chat = Object.values(created.project.state.sessions).find((session) => session.worktree_id === worktree.id);
    assert.ok(
      roots.some((root) => worktree.path.startsWith(root + "/")),
      "a created worktree is under a root the phone was given",
    );
    return { worktree, chatId: `${project}#${chat.id}` };
  };
  const removal = ({ worktree, chatId }, seen, force = false) =>
    rpc("worktree:remove", [worktree.path, { force, base: worktree.base, projectPath: project, chatId, seen }]);

  const clean = await create("Clean");
  const status = await json(await rpc("worktree:status", [clean.worktree.path, clean.worktree.base]));
  assert.deepEqual({ ...status, head: typeof status.head }, { uncommitted: 0, unpushed: 0, branch: clean.worktree.name, head: "string", removable: true });
  assert.equal((await json(await removal(clean, status))).removed, true);
  await assert.rejects(fs.stat(clean.worktree.path), { code: "ENOENT" });
  const snapshot = (await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result;
  assert.equal(snapshot.project.state.worktrees[clean.worktree.id], undefined, "the removed worktree and its Chats leave the Project");

  // Work lands after the phone looked: neither the safe nor the forced removal goes ahead.
  const changed = await create("Changed");
  const seen = await json(await rpc("worktree:status", [changed.worktree.path, changed.worktree.base]));
  await fs.writeFile(path.join(changed.worktree.path, "late.txt"), "written after the check\n");
  for (const force of [false, true]) {
    const refused = await removal(changed, seen, force);
    assert.equal(refused.status, 409);
    assert.match((await refused.json()).error.message, /^WORKTREE_CHANGED: /);
  }
  assert.equal(await fs.readFile(path.join(changed.worktree.path, "late.txt"), "utf8"), "written after the check\n");
});

// A bridge over a daemon whose Chats run the scripted demo agent, with one commit, the Project open, and helpers to
// create a worktree (with its Chat), add a Chat to it and ask for its removal.
async function removalFixture(t) {
  const { createSession, agentCli, agentModels, agentCliStatus } = demoRuntimeOptions({});
  const f = await fixture(t, { runtimeOptions: { createSession, agentCli, agentModels, agentCliStatus } });
  execFileSync("git", ["-C", f.project, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-m", "Initial"], {
    stdio: "ignore",
  });
  await f.rpc("project:open", [f.project]);
  const answer = async (response) => ({ status: response.status, body: await response.json() });
  const snapshot = async () => (await (await f.request("/snapshot?projectPath=" + encodeURIComponent(f.project))).json()).result;
  const idle = async () => {
    for (let i = 0; i < 200 && Object.keys((await snapshot()).runs.runs).length; i++) await delay(20);
  };
  const create = async (prompt) => {
    const { body } = await answer(await f.rpc("worktree:create", [{ projectPath: f.project, baseBranch: "main", prompt }]));
    const worktree = body.result.project.state.worktrees[body.result.worktreeId];
    const chat = Object.values(body.result.project.state.sessions).find((session) => session.worktree_id === worktree.id);
    const seen = (await answer(await f.rpc("worktree:status", [worktree.path, worktree.base]))).body.result;
    return { worktree, chatId: `${f.project}#${chat.id}`, seen };
  };
  const addChat = async (worktree) => {
    const { status, body } = await answer(
      await f.rpc("chat:send", [{ projectPath: f.project, worktreeId: worktree.id, body: "hello", provider: "codex", model: "demo", permissionMode: "ask" }]),
    );
    assert.equal(status, 200, JSON.stringify(body));
    await idle();
    return body.result.sessionId;
  };
  const remove = (worktreePath, options) =>
    f.rpc("worktree:remove", [worktreePath, { force: false, base: "main", projectPath: f.project, ...options }]).then(answer);
  return { ...f, answer, snapshot, create, addChat, remove };
}

test("the daemon refuses to remove a worktree another Chat started using, or for a Chat on another worktree", async (t) => {
  const f = await removalFixture(t);
  const first = await f.create("First");
  const second = await f.create("Second");
  // A Chat started in the worktree after the phone checked it.
  assert.equal(await f.addChat(first.worktree), Number(first.chatId.split("#")[1]), "the first message goes to the worktree's own Chat");
  const later = await f.addChat(first.worktree);
  assert.notEqual(later, Number(first.chatId.split("#")[1]));
  let refused = await f.remove(first.worktree.path, { chatId: first.chatId, seen: first.seen });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error.message, /Another chat uses this worktree now/);
  // The Chat named is on another worktree.
  refused = await f.remove(first.worktree.path, { chatId: second.chatId, seen: first.seen });
  assert.match(refused.body.error.message, /isn't on this worktree/);
  refused = await f.remove(first.worktree.path, { chatId: `${f.project}#9999`, seen: first.seen });
  assert.match(refused.body.error.message, /isn't on this worktree/);
  await fs.stat(first.worktree.path);
  // Once the other Chat is archived too, the worktree goes.
  await f.rpc("chat:patch", [f.project, later, { archived: true }]);
  const removed = await f.remove(first.worktree.path, { chatId: first.chatId, seen: first.seen });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(removed.body.result.removed, true);
});

test("the daemon removes only a worktree Milagre made in a Project open here", async (t) => {
  const f = await removalFixture(t);
  const made = await f.create("Made");
  // A Project that isn't open: refused before anything is written into it.
  const elsewhere = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-elsewhere-")));
  t.after(() => fs.rm(elsewhere, { recursive: true, force: true }));
  execFileSync("git", ["init", "-b", "main", elsewhere], { stdio: "ignore" });
  let refused = await f.remove(made.worktree.path, { projectPath: elsewhere, chatId: made.chatId, seen: made.seen });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error.message, /Open this project in Milagre first/);
  await assert.rejects(fs.stat(path.join(elsewhere, ".milagre")), { code: "ENOENT" });
  // A folder that isn't one of the Project's worktrees.
  refused = await f.remove(path.join(path.dirname(made.worktree.path), "unknown"), { chatId: made.chatId, seen: made.seen });
  assert.match(refused.body.error.message, /isn't a worktree of this project/);
  // A worktree git has but Milagre didn't make: it has no base.
  const manual = path.join(path.dirname(made.worktree.path), "manual");
  execFileSync("git", ["-C", f.project, "worktree", "add", "-b", "manual", manual, "main"], { stdio: "ignore" });
  await f.rpc("project:open", [f.project]);
  const listed = Object.values((await f.snapshot()).project.state.worktrees).find((worktree) => worktree.path === manual);
  assert.ok(listed && !listed.base);
  refused = await f.remove(manual, { seen: made.seen });
  assert.match(refused.body.error.message, /didn't create/);
  // The Project's own checkout.
  refused = await f.remove(f.project, { seen: made.seen });
  assert.match(refused.body.error.message, /didn't create|isn't a worktree/);
  await fs.stat(manual);
  await fs.stat(made.worktree.path);
});

test("two removals of one worktree take turns, and the second reports it already removed", async (t) => {
  const f = await removalFixture(t);
  const made = await f.create("Twice");
  const [one, two] = await Promise.all([1, 2].map(() => f.remove(made.worktree.path, { chatId: made.chatId, seen: made.seen })));
  assert.deepEqual([one.status, two.status], [200, 200], JSON.stringify([one.body, two.body]));
  // Concurrent HTTP requests can reach the daemon in either order. Exactly one performs the removal.
  assert.equal([one, two].filter((reply) => reply.body.result.removed === true).length, 1);
  assert.equal([one, two].filter((reply) => reply.body.result.alreadyRemoved === true).length, 1);
  await assert.rejects(fs.stat(made.worktree.path), { code: "ENOENT" });
});

test("mobile uploads are private, bounded and scoped to an open Project", async (t) => {
  const { project, dataDir, request, rpc } = await fixture(t);
  const upload = (value) => request("/attachments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
  const payload = { projectPath: project, name: "../../notes.txt", base64: Buffer.from("Review this document").toString("base64") };
  assert.equal((await upload(payload)).status, 409);
  const video = await upload({ projectPath: "angelo", name: "Clip.mp4", base64: Buffer.from("mp4 bytes").toString("base64") });
  assert.equal(video.status, 200, "a video for Angelo needs no open Project");
  assert.ok((await video.json()).result.path.startsWith(path.join(dataDir, "mobile-attachments") + path.sep));
  await rpc("project:open", [project]);
  const response = await upload(payload);
  assert.equal(response.status, 200);
  const file = (await response.json()).result;
  assert.ok(file.path.startsWith(path.join(dataDir, "mobile-attachments") + path.sep));
  assert.equal(path.basename(file.path), "notes.txt");
  assert.equal(await fs.readFile(file.path, "utf8"), "Review this document");
  assert.equal((await fs.stat(file.path)).mode & 0o777, 0o600);
  assert.equal((await upload({ ...payload, base64: "invalid!" })).status, 400);
  assert.equal((await upload({ ...payload, base64: Buffer.alloc(50 * 1024 * 1024 + 1).toString("base64") })).status, 413);
  const next = (await (await upload(payload)).json()).result;
  assert.equal(next.path, file.path, "identical uploads reuse the completed file");
});

test("a chat screenshot outside the Project is served privately and retained after its temporary source is removed", async (t) => {
  const { project, dataDir, request, rpc } = await fixture(t);
  const file = path.join(path.dirname(project), "drawer.png");
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from("screenshot")]);
  await fs.writeFile(file, png);
  await rpc("project:open", [project]);
  const snapshot = (await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result;
  const chat = Object.values(snapshot.project.state.sessions)[0];
  const media = () => request(`/media?projectPath=${encodeURIComponent(project)}&path=${encodeURIComponent(file)}`);
  assert.equal((await media()).status, 403);
  const client = await connect({ dataDir });
  t.after(() => client.close());
  await client.call("chat:git-note", [`${project}#${chat.id}`, `![Drawer](${file})`]);
  const response = await media();
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  await fs.unlink(file);
  assert.deepEqual(Buffer.from(await (await media()).arrayBuffer()), png);
  assert.equal(
    (await request(`/media?projectPath=${encodeURIComponent(project)}&path=${encodeURIComponent(path.join(path.dirname(project), "unshared.png"))}`)).status,
    403,
  );
});

test("mobile media serves images only from the Project Worktrees and Milagre image folders", async (t) => {
  const { project, dataDir, bridge, request, rpc, token } = await fixture(t);
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from("pretend image data")]);
  const media = (file, projectPath = project) => request(`/media?projectPath=${encodeURIComponent(projectPath)}&path=${encodeURIComponent(file)}`);
  const inside = path.join(project, "shot.png");
  await fs.writeFile(inside, png);
  assert.equal((await media(inside)).status, 409); // The Project is not open yet.
  execFileSync("git", ["-C", project, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-m", "Initial"], {
    stdio: "ignore",
  });
  const created = (await (await rpc("worktree:create", [{ projectPath: project, baseBranch: "main", prompt: "Media" }])).json()).result;
  const worktree = created.project.state.worktrees[created.worktreeId].path;

  const generated = path.join(worktree, "generated.png");
  await fs.writeFile(generated, png);
  const ok = await media(generated);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/png");
  assert.equal(ok.headers.get("cache-control"), "private, max-age=3600");
  assert.deepEqual(Buffer.from(await ok.arrayBuffer()), png);

  // Persisted attachments and mobile uploads.
  await fs.mkdir(path.join(project, ".milagre", "images"), { recursive: true });
  const persisted = path.join(project, ".milagre", "images", "abc.png");
  await fs.writeFile(persisted, png);
  assert.equal((await media(persisted)).status, 200);
  await fs.mkdir(path.join(dataDir, "mobile-attachments", "one"), { recursive: true });
  const uploaded = path.join(dataDir, "mobile-attachments", "one", "photo.png");
  await fs.writeFile(uploaded, png);
  assert.equal((await media(uploaded)).status, 200);

  // Outside every allowed folder, including through a symlink inside a Worktree.
  const outside = path.join(path.dirname(project), "secret.png");
  await fs.writeFile(outside, png);
  assert.equal((await media(outside)).status, 403);
  await fs.symlink(outside, path.join(worktree, "link.png"));
  assert.equal((await media(path.join(worktree, "link.png"))).status, 403);
  await fs.symlink(path.dirname(project), path.join(worktree, "up"));
  assert.equal((await media(path.join(worktree, "up", "secret.png"))).status, 403);
  assert.equal((await media(path.join(path.dirname(project), "missing.png"))).status, 403);
  assert.equal((await media(path.join(worktree, "missing.png"))).status, 404);

  // Only supported images: 415 for another extension or for bytes that are not an image, 400 for a relative path.
  await fs.writeFile(path.join(worktree, "notes.txt"), "hello");
  assert.equal((await media(path.join(worktree, "notes.txt"))).status, 415);
  await fs.writeFile(path.join(worktree, "fake.png"), "not really a png");
  assert.equal((await media(path.join(worktree, "fake.png"))).status, 415);
  await fs.symlink(path.join(worktree, "notes.txt"), path.join(worktree, "alias.png"));
  assert.equal((await media(path.join(worktree, "alias.png"))).status, 415);
  assert.equal((await media("shot.png")).status, 400);
  assert.equal((await request(`/media?projectPath=${encodeURIComponent(project)}`)).status, 400);
  assert.equal((await media(worktree + "/dir.png")).status, 404);
  await fs.mkdir(path.join(worktree, "folder.png"));
  assert.equal((await media(path.join(worktree, "folder.png"))).status, 403);

  // 50 MiB cap.
  const big = path.join(worktree, "big.png");
  await fs.writeFile(big, Buffer.concat([png, Buffer.alloc(50 * 1024 * 1024)]));
  assert.equal((await media(big)).status, 413);

  // Same token and host rules as every other route.
  const url = `/media?projectPath=${encodeURIComponent(project)}&path=${encodeURIComponent(generated)}`;
  assert.equal((await fetch(bridge.url + url)).status, 401);
  assert.equal((await request(url, { headers: { authorization: "Bearer wrong" } })).status, 401);
  assert.equal((await request(url, { headers: { origin: "https://evil.example" } })).status, 403);
  const hostileHost = await new Promise((resolve, reject) => {
    const req = http.get(bridge.url + url, { headers: { host: "evil.example", authorization: `Bearer ${token}` } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject);
  });
  assert.equal(hostileHost, 403);
});

test("the bridge reports a lost daemon and stops listening, so its owner can restart it", async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-mobile-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dataDir = path.join(root, "profile");
  const daemon = await startDaemon({ dataDir, homeDir: dataDir, version: "test", runtimeOptions: { environmentReady: Promise.resolve(), titleModels: {} } });
  const bridge = await startMobileBridge({ dataDir, port: 0, token: randomBytes(32).toString("hex") });
  await daemon.close();
  await bridge.lost;
  await assert.rejects(fetch(bridge.url + "/rpc", { method: "POST" }));
});

test("a busy daemon's requests wait their turn at the bridge, and only a flood past the waiting room is refused", async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-mobile-")));
  const dataDir = path.join(root, "profile");
  // Its own process, so it can be frozen like a CPU-starved Mac while the bridge keeps answering.
  const host = await ensureDaemon({ dataDir, version: "test", cwd: root });
  const { pid } = host.status;
  host.close();
  const token = randomBytes(32).toString("hex");
  const bridge = await startMobileBridge({ dataDir, port: 0, token });
  t.after(async () => {
    process.kill(pid, "SIGCONT");
    await bridge.close();
    const client = await connect({ dataDir });
    await client.call("daemon:stop").catch(() => {});
    client.close();
    await exited(pid);
    await fs.rm(root, { recursive: true, force: true });
  });
  const status = () =>
    fetch(bridge.url + "/rpc", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ v: 1, method: "daemon:status", args: [] }),
    });
  process.kill(pid, "SIGSTOP");
  const held = Array.from({ length: 16 + 64 }, () => status());
  await delay(200);
  const flood = await status();
  assert.equal(flood.status, 429, "past 16 running and 64 waiting the bridge refuses");
  process.kill(pid, "SIGCONT");
  const answered = await Promise.all(held);
  assert.deepEqual(new Set(answered.map((response) => response.status)), new Set([200]), "every waiting request was answered");
});

test("a request that waited too long at the bridge is refused unread, never run late", async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-mobile-")));
  const dataDir = path.join(root, "profile");
  const host = await ensureDaemon({ dataDir, version: "test", cwd: root });
  const { pid } = host.status;
  host.close();
  const token = randomBytes(32).toString("hex");
  const bridge = await startMobileBridge({ dataDir, port: 0, token, queueWaitMs: 150 });
  t.after(async () => {
    process.kill(pid, "SIGCONT");
    await bridge.close();
    const client = await connect({ dataDir });
    await client.call("daemon:stop").catch(() => {});
    client.close();
    await exited(pid);
    await fs.rm(root, { recursive: true, force: true });
  });
  const status = () =>
    fetch(bridge.url + "/rpc", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ v: 1, method: "daemon:status", args: [] }),
    });
  process.kill(pid, "SIGSTOP");
  const running = Array.from({ length: 16 }, () => status());
  await delay(100);
  const late = await status();
  assert.equal(late.status, 429, "a relayed request keeps its socket open after the phone gave up, so it leaves the line");
  process.kill(pid, "SIGCONT");
  assert.deepEqual(new Set((await Promise.all(running)).map((response) => response.status)), new Set([200]));
});

test("snapshots carry an ETag, an unchanged one is a 304, and large bodies are gzipped", async (t) => {
  const { project, rpc, request, token, dataDir } = await fixture(t);
  await rpc("project:open", [project]);
  const route = "/snapshot?projectPath=" + encodeURIComponent(project);
  const first = await request(route);
  const etag = first.headers.get("etag");
  assert.match(etag, /^"[\w-]+"$/);
  const body = await first.json();
  assert.equal(body.v, 1);
  const again = await request(route, { headers: { "if-none-match": etag } });
  assert.equal(again.status, 304);
  assert.equal(await again.text(), "");
  await rpc("chat:patch", [project, Object.values(body.result.project.state.sessions)[0].id, { title: "Changed" }]);
  assert.equal((await request(route, { headers: { "if-none-match": etag } })).status, 200);
  // The test Project is tiny, so a second bridge compresses everything.
  const eager = await startMobileBridge({ dataDir, port: 0, token, compressAbove: 0 });
  t.after(() => eager.close());
  const zipped = await new Promise((resolve, reject) => {
    require("node:http")
      .get(new URL(route, eager.url), { headers: { authorization: `Bearer ${token}`, "accept-encoding": "gzip" } }, (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve({ encoding: res.headers["content-encoding"], body: Buffer.concat(chunks) }));
      })
      .on("error", reject);
  });
  assert.equal(zipped.encoding, "gzip");
  assert.equal(JSON.parse(require("node:zlib").gunzipSync(zipped.body)).v, 1);
});

test("the phone snapshot leaves out tool output and old subagent transcript, keeping thinking", () => {
  const steps = [
    { id: "t", kind: "thinking", title: "Thought", status: "done", detail: "first" },
    { id: "a", kind: "shell", title: "Ran", status: "done", detail: "x".repeat(5000) },
    { id: "b", kind: "thinking", title: "Thought", status: "done", detail: "why" },
    { id: "c", kind: "read", title: "Read", status: "done" },
  ];
  const transcript = Array.from({ length: 9 }, (_, i) => ({ id: String(i), kind: "message", text: i === 8 ? "y".repeat(2000) : `line ${i}` }));
  const project = {
    path: "/p",
    state: {
      messages: [{ id: 1, session_id: 1, body: "hi", steps }],
      sessions: {
        1: {
          id: 1,
          subagents: [
            { id: "s", transcript },
            { id: "advisor", source: "milagre-advisor", transcript: [{ id: "result", kind: "message", text: "z".repeat(45_000) }] },
          ],
        },
      },
    },
  };
  const phone = forPhone(project);
  assert.deepEqual(
    phone.state.messages[0].steps.map((step) => [step.id, step.detail, step.hasDetail]),
    [
      ["t", undefined, true],
      ["a", undefined, true],
      ["b", "why", undefined],
      ["c", undefined, undefined],
    ],
  );
  assert.deepEqual(
    phone.state.sessions[1].subagents[0].transcript.map((item) => item.id),
    ["5", "6", "7", "8"],
  );
  assert.equal(phone.state.sessions[1].subagents[0].transcript.at(-1).text.length, 601);
  assert.equal(phone.state.sessions[1].subagents[1].transcript[0].text.length, 40_000, "advisor output remains readable within its shared bound");
  assert.equal(project.state.sessions[1].subagents[1].transcript[0].text.length, 45_000);
  assert.equal(project.state.messages[0].steps[1].detail.length, 5000, "the daemon's state is untouched");
});

function longTurn() {
  const steps = Array.from({ length: 300 }, (_, i) => ({
    id: `s${i}`,
    kind: i === 5 ? "thinking" : "shell",
    title: `Step ${i}`,
    status: i === 10 ? "running" : "done",
    note: `n${i}`,
    offset: i,
    detail: `${i % 10}`.repeat(19_990) + "END" + i,
  }));
  return { text: "working", model: "m", steps, approvals: [{ id: "a" }], questions: [], answered: {} };
}

test("runsForPhone keeps the end of live output and drops the rest of the tool output", () => {
  const run = longTurn();
  const runs = { runs: { "p#1": run, "p#2": { text: "no steps", steps: [] } }, seq: 7 };
  const phone = runsForPhone(runs);
  const steps = phone.runs["p#1"].steps;
  assert.equal(phone.seq, 7);
  assert.deepEqual(phone.runs["p#2"], runs.runs["p#2"]);
  assert.deepEqual(
    steps.filter((step) => step.detail).map((step) => step.id),
    ["s5", "s10", "s297", "s298", "s299"],
    "the thinking step, the running one and the last three",
  );
  for (const id of ["s10", "s297", "s298", "s299"]) {
    const step = steps.find((item) => item.id === id);
    assert.equal(step.detail.length, 4097);
    assert.ok(step.detail.startsWith("…") && step.detail.endsWith(`END${id.slice(1)}`), "the tail of the log");
    assert.equal(step.hasDetail, undefined);
  }
  assert.equal(steps[5].detail, run.steps[5].detail, "the latest thinking step is whole");
  assert.ok(steps.filter((step) => !step.detail).every((step) => step.hasDetail === true));
  assert.equal(steps.filter((step) => step.hasDetail).length, 295);
  assert.deepEqual(
    { ...steps[0], detail: undefined, hasDetail: undefined },
    { ...run.steps[0], detail: undefined, hasDetail: undefined },
    "everything but detail is unchanged",
  );
  assert.equal(phone.runs["p#1"].text, "working");
  assert.deepEqual(phone.runs["p#1"].approvals, run.approvals);
  assert.equal(run.steps[0].detail.length, 19_994, "the daemon's runs are untouched");
});

test("runsForPhone keeps only the latest thinking step whole, and short or empty output as is", () => {
  const step = (id, kind, status, detail) => ({ id, kind, title: id, status, ...(detail === undefined ? {} : { detail }) });
  const steps = [
    step("t1", "thinking", "done", "first"),
    step("t2", "thinking", "done", "second"),
    step("a", "shell", "done", "old"),
    step("b", "read", "done"),
    step("c", "shell", "done", "new"),
    step("d", "shell", "done", "short"),
    step("e", "shell", "running", "z".repeat(5000)),
  ];
  const phone = runsForPhone({ runs: { k: { text: "", steps } }, seq: 1 }).runs.k.steps;
  assert.deepEqual(
    phone.map((item) => [item.id, item.detail?.length, item.hasDetail]),
    [
      ["t1", undefined, true],
      ["t2", 6, undefined],
      ["a", undefined, true],
      ["b", undefined, undefined],
      ["c", 3, undefined],
      ["d", 5, undefined],
      ["e", 4097, undefined],
    ],
  );
});

test("/runs and the snapshot's runs stay small while a turn streams a lot of tool output, and /runs answers 304 when unchanged", async (t) => {
  const agent = scriptedAgent();
  const { dataDir, project, rpc, request } = await fixture(t, { runtimeOptions: agent.runtimeOptions });
  await rpc("project:open", [project]);
  const chat = Object.values((await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result.project.state.sessions)[0].id;
  assert.equal(
    (await rpc("chat:send", [{ projectPath: project, sessionId: chat, body: "go", provider: "codex", model: "m", permissionMode: "ask" }])).status,
    200,
  );
  // The message is saved before the turn starts in the background; wait for its agent session.
  for (const start = Date.now(); !agent.sessions[0] && Date.now() - start < 3000; await delay(10));
  const session = agent.sessions[0];
  for (const step of longTurn().steps) {
    session.emit({ type: "step-started", step: { id: step.id, kind: step.kind, title: step.title } });
    if (step.status === "done") session.emit({ type: "step-completed", id: step.id, status: "done", detail: step.detail });
    else session.emit({ type: "step-output", id: step.id, text: step.detail });
  }
  const key = `${project}#${chat}`;
  const direct = await connect({ dataDir });
  t.after(() => direct.close());
  let whole;
  for (const start = Date.now(); Date.now() - start < 3000; await delay(20)) {
    whole = (await direct.call("chat:runs")).runs[key];
    if (whole?.steps.length === 300 && whole.steps.at(-1).status === "done") break;
  }
  assert.equal(whole.steps.length, 300);
  const route = "/runs?projectPath=" + encodeURIComponent(project);
  const response = await request(route);
  const text = await response.text();
  const steps = JSON.parse(text).result.runs[key].steps;
  assert.ok(JSON.stringify(whole).length > 5_000_000);
  assert.ok(text.length < 100_000, `${text.length} bytes`);
  assert.equal(steps.length, 300);
  assert.deepEqual(
    steps.filter((step) => step.detail).map((step) => step.id),
    ["s5", "s10", "s297", "s298", "s299"],
  );
  assert.ok(steps.filter((step) => step.detail && step.id !== "s5").every((step) => step.detail.length === 4097));
  assert.equal(steps.filter((step) => step.hasDetail).length, 295);
  const selectedResponse = await request(route + "&chats=" + encodeURIComponent(JSON.stringify([chat, chat])));
  const selected = (await selectedResponse.json()).result;
  assert.deepEqual(selected.detailChats, [chat]);
  assert.deepEqual(selected.runs[key].steps, steps, "selected detail uses the same phone slimming");
  assert.deepEqual(selected.summaries, {});
  const summaryResponse = await request(route + "&chats=[]", { headers: { "if-none-match": selectedResponse.headers.get("etag") } });
  assert.equal(summaryResponse.status, 200, "a selection's ETag cannot hide a different projection");
  const summary = (await summaryResponse.json()).result;
  assert.deepEqual(summary.runs, {});
  assert.ok(summary.summaries[key]);
  assert.ok(!("text" in summary.summaries[key]) && !("steps" in summary.summaries[key]));
  const snapshot = await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).text();
  assert.ok(snapshot.length < 120_000, `${snapshot.length} bytes`);
  assert.deepEqual(
    JSON.parse(snapshot).result.runs.runs[key].steps.map((step) => step.hasDetail),
    steps.map((step) => step.hasDetail),
    "the snapshot's runs are slimmed the same way",
  );
  const etag = response.headers.get("etag");
  assert.ok(etag);
  const again = await request(route, { headers: { "if-none-match": etag } });
  assert.equal(again.status, 304);
  assert.equal(await again.text(), "");
});

test("the phone can change a Chat's permission mode, and only to a known one", async (t) => {
  const { project, rpc } = await fixture(t);
  await rpc("project:open", [project]);
  assert.equal((await rpc("agent:set-permission-mode", [{ chatId: `${project}#1`, mode: "full" }])).status, 200);
  assert.equal((await rpc("agent:set-permission-mode", [{ chatId: `${project}#1`, mode: "root" }])).status, 409);
});

// An agent whose events the test sends itself, so each signal can be told apart.
function scriptedAgent() {
  const sessions = [];
  const createSession = (_provider, { emit }) => {
    const session = {
      closed: false,
      turnActive: false,
      nativeId: `scripted-${sessions.length}`,
      emit,
      async startTurn() {
        session.turnActive = true;
        emit({ type: "session-started", nativeId: session.nativeId });
        emit({ type: "turn-started", turnId: "turn" });
        return { turnId: "turn" };
      },
      respondToPermission: () => false,
      answerQuestion: () => false,
      async interrupt() {
        if (session.turnActive) emit({ type: "turn-cancelled" });
        session.turnActive = false;
      },
      async close() {
        await session.interrupt();
        session.closed = true;
      },
    };
    sessions.push(session);
    return session;
  };
  return { sessions, runtimeOptions: { createSession, agentCli: Object.assign(async () => ({ command: "/scripted/codex" }), { invalidate() {} }) } };
}

test("desktop and phone preview exact external files shared in streaming and saved assistant replies", async (t) => {
  const agent = scriptedAgent();
  const { project, dataDir, rpc } = await fixture(t, { runtimeOptions: agent.runtimeOptions });
  const file = path.join(path.dirname(project), "shared report.md");
  const privateFile = path.join(path.dirname(project), "private.txt");
  await fs.writeFile(file, "Shared report contents");
  await fs.writeFile(privateFile, "Private contents");
  const desktop = await connect({ dataDir });
  t.after(() => desktop.close());
  const opened = await desktop.call("project:open", [project]);
  const sessionId = Number(Object.keys(opened.state.sessions)[0]);
  const preview = async (target) => await (await rpc("attachment:preview", [target])).json();
  assert.ok((await preview(file)).error, "an unshared external file is refused");
  assert.equal((await rpc("chat:send", [{ projectPath: project, sessionId, body: "Share the report", provider: "codex", model: "test" }])).status, 200);
  for (let i = 0; i < 100 && !agent.sessions.length; i++) await delay(10);
  const session = agent.sessions[0];
  assert.ok(session, "the scripted agent started");
  session.emit({ type: "text-delta", text: "Read the [report](../shared%20report.md:12)." });
  // A command behind the event observes the updated streaming reply.
  let streamed;
  for (let i = 0; i < 100; i++) {
    streamed = await preview(file);
    if (streamed.result) break;
    await delay(10);
  }
  assert.equal(streamed.result?.text, "Shared report contents");
  assert.equal((await desktop.call("attachment:preview", [file])).text, streamed.result.text);
  const downloaded = [];
  await require("@milagre/shared/attachment-download").downloadAttachment(
    async (offset, version) => (await (await rpc("attachment:read", version === undefined ? [file, offset] : [file, offset, version])).json()).result,
    (bytes) => {
      downloaded.push(Buffer.from(bytes));
    },
  );
  assert.equal(Buffer.concat(downloaded).toString(), "Shared report contents");
  assert.equal((await desktop.call("attachment:read", [file, 0])).size, Buffer.byteLength("Shared report contents"));
  assert.equal(
    (await desktop.call("chat:all-messages", [project])).some((message) => message.role === "assistant"),
    false,
    "reply is still streaming",
  );
  assert.ok((await preview(privateFile)).error, "a neighboring file stays private");
  assert.equal((await rpc("attachment:read", [privateFile, 0])).status, 409, "downloads enforce the same access check");
  session.turnActive = false;
  session.emit({ type: "turn-completed" });
  let saved;
  for (let i = 0; i < 100; i++) {
    const messages = await desktop.call("chat:all-messages", [project]);
    saved = messages.find((message) => message.role === "assistant");
    if (saved) break;
    await delay(10);
  }
  assert.ok(saved, "reply is saved before previewing it again");
  assert.equal((await preview(file)).result.text, "Shared report contents");
  assert.equal((await desktop.call("attachment:preview", [file])).text, "Shared report contents");
});

function openLive(bridge, projectPath, headers, options = {}) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${bridge.url.replace(/^http/, "ws")}/live?projectPath=${encodeURIComponent(projectPath)}`, { headers, ...options });
    const messages = [];
    socket.on("message", (data) => messages.push(JSON.parse(String(data)).type));
    socket.once("open", () =>
      resolve({ socket, messages, closed: new Promise((done) => socket.once("close", (code, reason) => done({ code, reason: String(reason) }))) }),
    );
    socket.once("unexpected-response", (_req, res) => {
      res.resume();
      resolve({ status: res.statusCode });
    });
    socket.once("error", reject);
  });
}
async function until(check, ms = 3000) {
  for (const start = Date.now(); Date.now() - start < ms; await delay(10)) if (check()) return;
  throw new Error("Timed out");
}

test("the live socket checks the token, Host, Origin and path before upgrading", async (t) => {
  const { project, bridge, token } = await fixture(t);
  const auth = { authorization: `Bearer ${token}` };
  assert.equal((await openLive(bridge, project, {})).status, 401);
  assert.equal((await openLive(bridge, project, { authorization: "Bearer wrong" })).status, 401);
  assert.equal((await openLive(bridge, project, { ...auth, origin: "https://evil.example" })).status, 403);
  assert.equal((await openLive(bridge, project, { ...auth, host: "evil.example" })).status, 403);
  assert.equal((await openLive(bridge, "relative/path", auth)).status, 400);
  const elsewhere = await new Promise((resolve) => {
    const socket = new WebSocket(`${bridge.url.replace(/^http/, "ws")}/snapshot`, { headers: auth });
    socket.once("unexpected-response", (_req, res) => {
      res.resume();
      resolve(res.statusCode);
    });
  });
  assert.equal(elsewhere, 404);
  // React Native always sends an Origin; the app's own is the one accepted.
  const phone = await openLive(bridge, project, { ...auth, origin: "milagre-app://phone" });
  assert.equal(phone.socket.readyState, WebSocket.OPEN);
  const bare = await openLive(bridge, project, auth);
  assert.equal(bare.socket.readyState, WebSocket.OPEN);
  // A plain request to the socket's path is not an endpoint.
  assert.equal((await fetch(bridge.url + "/live?projectPath=" + encodeURIComponent(project), { headers: auth })).status, 404);
  await bridge.close();
  assert.equal((await phone.closed).code, 1001);
  assert.equal((await bare.closed).code, 1001);
});

test("a live socket signals runs and state changes of its Project only, and /runs returns that Project's turns", async (t) => {
  const agent = scriptedAgent();
  const { project, bridge, rpc, request, token } = await fixture(t, { runtimeOptions: agent.runtimeOptions });
  const other = project + "-other";
  await fs.mkdir(other);
  execFileSync("git", ["init", "-b", "main", other], { stdio: "ignore" });
  const chatOf = async (path) => {
    await rpc("project:open", [path]);
    return Object.values((await (await request("/snapshot?projectPath=" + encodeURIComponent(path))).json()).result.project.state.sessions)[0].id;
  };
  const [chat, otherChat] = [await chatOf(project), await chatOf(other)];
  const auth = { authorization: `Bearer ${token}` };
  const mine = await openLive(bridge, project, auth);
  const theirs = await openLive(bridge, other, auth);

  // A state change elsewhere reaches only that Project's socket.
  await rpc("chat:patch", [other, otherChat, { title: "Elsewhere" }]);
  await until(() => theirs.messages.includes("project"));
  await delay(500);
  assert.deepEqual(mine.messages, []);
  await rpc("chat:patch", [project, chat, { title: "Here" }]);
  await until(() => mine.messages.length);
  assert.deepEqual(mine.messages, ["project"]);

  // Sending saves the user's message (a Project change) and starts a run.
  const send = (path, sessionId) => rpc("chat:send", [{ projectPath: path, sessionId, body: "hello", provider: "codex", model: "m", permissionMode: "ask" }]);
  assert.equal((await send(project, chat)).status, 200);
  await until(() => mine.messages.length >= 2);
  await delay(500);
  const sent = mine.messages.length;
  assert.ok(mine.messages.every((type) => type === "project"));
  // Streamed text is a burst of run events: one "runs" signal per window, and nothing for the other Project.
  const theirCount = theirs.messages.length;
  const session = agent.sessions[0];
  for (let i = 0; i < 5; i++) session.emit({ type: "text-delta", text: `part ${i} ` });
  await until(() => mine.messages.length === sent + 1);
  await delay(300);
  assert.deepEqual(mine.messages.slice(sent), ["runs"]);
  assert.equal(theirs.messages.length, theirCount);

  const runs = await (await request("/runs?projectPath=" + encodeURIComponent(project))).json();
  assert.match(runs.result.runs[`${project}#${chat}`].text, /part 4/);
  assert.ok(Number.isInteger(runs.result.seq));
  assert.deepEqual((await (await request("/runs?projectPath=" + encodeURIComponent(other))).json()).result.runs, {});
  assert.deepEqual(
    Object.keys((await (await request("/snapshot?projectPath=" + encodeURIComponent(other))).json()).result.runs.runs),
    [],
    "snapshots carry their own Project's turns only",
  );
  assert.equal((await request("/runs?projectPath=relative")).status, 400);
  assert.equal((await fetch(bridge.url + "/runs?projectPath=" + encodeURIComponent(project))).status, 401);
  // A question puts the chat on the attention list every Project's phone view polls.
  assert.deepEqual((await (await request("/attention")).json()).result, []);
  session.emit({ type: "question-request", requestId: "question-1", questions: [{ question: "Which branch?" }] });
  let attention = [];
  for (const start = Date.now(); !attention.length && Date.now() - start < 3000; await delay(10))
    attention = (await (await request("/attention")).json()).result;
  assert.deepEqual(attention, [`${project}#${chat}`]);

  // The turn's end saves its reply: one prompt "project" signal, so the reply never disappears between fetches.
  const started = Date.now();
  session.turnActive = false;
  session.emit({ type: "turn-completed" });
  await until(() => mine.messages.length === sent + 2);
  assert.equal(mine.messages[sent + 1], "project");
  assert.ok(Date.now() - started < 400, "a turn's end is not held back like other Project changes");
  assert.deepEqual((await (await request("/runs?projectPath=" + encodeURIComponent(project))).json()).result.runs, {});
  assert.equal((await rpc("chat:btw", [{ chatId: `${project}#${chat}`, prompt: "A side question", provider: "codex", model: "m" }])).status, 200);
  await until(() => mine.messages.includes("btw"));
  assert.equal(theirs.messages.includes("btw"), false);
  await rpc("chat:btw-stop", [`${project}#${chat}`, { clear: true }]);
  assert.deepEqual((await (await request("/runs?projectPath=" + encodeURIComponent(project))).json()).result.runs, {});
});

test("live sockets are pinged, capped, and the oldest gives way to a new one", async (t) => {
  const { project, bridge, token } = await fixture(t, { bridgeOptions: { pingMs: 40 } });
  const auth = { authorization: `Bearer ${token}` };
  const sockets = [];
  for (let i = 0; i < 8; i++) sockets.push(await openLive(bridge, project, auth));
  await until(() => sockets[0].messages.includes("ping"));
  // A socket that stops answering pings is ended.
  const silent = await openLive(bridge, project, auth, { autoPong: false });
  assert.equal((await sockets[0].closed).code, 1013, "the oldest socket made room");
  assert.equal(sockets[1].socket.readyState, WebSocket.OPEN);
  assert.equal((await silent.closed).code, 1006);
  assert.equal(sockets[1].socket.readyState, WebSocket.OPEN);
});

test("a Project over 16 MB reaches the phone: its snapshot, tool output on demand, and the signal at a turn's end", async (t) => {
  const agent = scriptedAgent();
  const { project, bridge, rpc, request, token } = await fixture(t, { runtimeOptions: agent.runtimeOptions });
  const messages = Array.from({ length: 900 }, (_, index) => ({
    id: 10 + index,
    session_id: 2,
    body: `Reply ${index}`,
    context: null,
    role: "assistant",
    steps: [{ id: `step-${index}`, kind: "shell", title: "Ran `npm test`", status: "done", detail: `${index} `.padEnd(20_000, "output line\n") }],
  }));
  await fs.mkdir(path.join(project, ".milagre"));
  await fs.writeFile(
    path.join(project, ".milagre/coordination.json"),
    JSON.stringify({
      next_id: 5000,
      projects: { 1: { id: 1, name: "project" } },
      worktrees: { 1: { id: 1, project_id: 1, path: project, name: "main" } },
      sessions: { 2: { id: 2, worktree_id: 1, agent_name: "main", status: "Created", provider: "codex", title: "Long chat" } },
      messages,
      tasks: {},
    }),
  );
  assert.equal((await rpc("project:open", [project])).status, 200);
  // The daemon moves the long tool output to sidecars; the phone gets the state without it, and asks for one message's.
  const snapshot = (await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result;
  assert.equal(snapshot.project.state.messages.length, 900);
  assert.equal(snapshot.project.state.messages[0].steps[0].hasDetail, true);
  const message = (await (await request(`/message?projectPath=${encodeURIComponent(project)}&id=10`)).json()).result;
  assert.equal(message.steps[0].detail.length, 20_000);
  // The daemon leaves a state this size out of agent events; a turn's end still signals a prompt snapshot.
  const live = await openLive(bridge, project, { authorization: `Bearer ${token}` });
  assert.equal(
    (await rpc("chat:send", [{ projectPath: project, sessionId: 2, body: "one more", provider: "codex", model: "m", permissionMode: "ask" }])).status,
    200,
  );
  await until(() => live.messages.includes("project"));
  await delay(500);
  const before = live.messages.length;
  agent.sessions[0].turnActive = false;
  agent.sessions[0].emit({ type: "turn-completed" });
  await until(() => live.messages.length > before);
  assert.equal(live.messages.at(-1), "project");
});

test("push registration is authenticated, validated and removable through mobile RPC", async (t) => {
  const { rpc, bridge } = await fixture(t);
  const device = {
    deviceId: "b6e2df4b-972b-4e7b-bc65-6cda0a173798",
    token: "ExpoPushToken[test]",
    hostId: bridge.url,
    notifyWhenWaiting: true,
    notifyOnCompletion: true,
  };
  assert.equal((await rpc("push:register", [device])).status, 200);
  assert.equal((await rpc("push:register", [{ ...device, token: "secret" }])).status, 409);
  assert.equal((await rpc("push:focus", [{ deviceId: device.deviceId, chatId: "/project#1" }])).status, 200);
  assert.equal((await rpc("push:unregister", [{ deviceId: device.deviceId }])).status, 200);
  assert.equal((await rpc("push:focus", [{ deviceId: device.deviceId, chatId: null }])).status, 409);
  assert.equal(
    (
      await fetch(bridge.url + "/rpc", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ v: 1, method: "push:register", args: [device] }),
      })
    ).status,
    401,
  );
});

test("drawer projection preserves listing metadata and pending-send identity without transcript bodies", () => {
  const { forChatList } = require("./mobile-bridge.cjs");
  const messages = Array.from({ length: 1000 }, (_, id) => ({
    id,
    session_id: 2,
    role: id % 2 ? "assistant" : "user",
    context: null,
    body: `Message ${id}\n` + "Long transcript ".repeat(500),
    ...(id === 998 ? { clientMessageId: "pending-input" } : id === 500 ? { clientMessageId: "earlier-pending-input" } : {}),
    ...(id === 999 ? { outcome: "failed" } : {}),
    steps: [{ id: "step", detail: "Output".repeat(100) }],
  }));
  const project = {
    path: "/p",
    name: "p",
    state: {
      next_id: 1000,
      projects: {},
      worktrees: { 1: { id: 1, name: "main", path: "/p" } },
      sessions: {
        2: {
          id: 2,
          worktree_id: 1,
          agent_name: "Fallback",
          status: "Idle",
          unread: true,
          subagents: [{ transcript: ["large"] }],
          handoverDraft: "A long brief",
        },
      },
      messages,
      tasks: {},
    },
  };
  const runs = {
    seq: 3,
    runs: {
      "/p#2": {
        text: "Streaming".repeat(1000),
        steps: [{ detail: "large" }],
        approvals: [{ requestId: "approve" }],
        questions: [],
        model: "model",
        startedAt: 1,
        answered: {},
      },
    },
  };
  const copy = forChatList(project, runs);
  assert.equal(copy.previewOnly, true);
  assert.equal(copy.project.state.sessions[2].generatedTitle, undefined, "compact snapshots preserve the full snapshot title fields");
  assert.equal(copy.project.state.sessions[2].unread, true);
  assert.equal(copy.project.state.sessions[2].handoverDraft, "A long brief", "the phone gets the session as it is, minus subagents");
  assert.equal(copy.project.state.sessions[2].subagents, undefined);
  assert.deepEqual(
    copy.project.state.messages.map((message) => message.id),
    [0, 500, 998, 999],
  );
  assert.equal(
    copy.project.state.messages[1].clientMessageId,
    "earlier-pending-input",
    "another input arriving later must not hide an outstanding acknowledgement",
  );
  assert.equal(copy.project.state.messages[2].clientMessageId, "pending-input");
  assert.equal(copy.project.state.messages.at(-1).outcome, "failed");
  assert.ok(copy.project.state.messages.every((message) => !message.body && !message.steps));
  assert.equal(copy.runs.runs["/p#2"].approvals.length, 1);
  assert.equal(copy.runs.runs["/p#2"].text, "");
  assert.deepEqual(copy.runs.runs["/p#2"].steps, []);
  assert.equal(copy.runs.seq, 3);
  assert.ok(JSON.stringify(copy).length < 2000);
  assert.equal(project.state.messages.length, 1000, "the projection does not mutate the transcript");
  assert.equal(project.state.sessions[2].handoverDraft, "A long brief");
});

test("drawer projection does not turn an empty input or handover into an agent-name title", () => {
  const { forChatList } = require("./mobile-bridge.cjs");
  for (const extra of [{}, { handoverDraft: "Brief" }, { generatedTitle: "   " }]) {
    const session = { id: 2, worktree_id: 1, agent_name: "main", ...extra };
    const project = { state: { sessions: { 2: session }, messages: [{ id: 3, session_id: 2, role: "user", body: "" }], tasks: {} } };
    const copy = forChatList(project, { runs: {} });
    assert.equal(copy.project.state.sessions[2].generatedTitle?.trim() || "", "");
  }
});

test("drawer snapshots are marked and cached separately from full snapshots", async (t) => {
  const { project, request, rpc } = await fixture(t);
  await rpc("project:open", [project]);
  const route = "/snapshot?projectPath=" + encodeURIComponent(project);
  const original = (await (await request(route)).json()).result;
  const chat = Object.values(original.project.state.sessions)[0];
  await rpc("chat:patch", [project, chat.id, { title: "Drawer chat" }]);
  const response = await request(route + "&view=chats");
  const preview = (await response.json()).result;
  assert.equal(preview.previewOnly, true);
  assert.equal(preview.project.state.sessions[chat.id].title, "Drawer chat");
  assert.equal((await (await request(route)).json()).result.previewOnly, undefined);
  assert.equal((await request(route + "&view=chats", { headers: { "if-none-match": response.headers.get("etag") } })).status, 304);
});

test("chat-lists reads several Projects in one request without opening them or touching their recent order", async (t) => {
  const { project, request, rpc, dataDir } = await fixture(t);
  const other = path.join(path.dirname(project), "other");
  await fs.mkdir(other);
  execFileSync("git", ["init", "-b", "main", other], { stdio: "ignore" });
  await rpc("project:open", [project]);
  await rpc("project:open", [other]);
  const unopened = path.join(path.dirname(project), "unopened");
  await fs.mkdir(unopened);
  const desktop = await connect({ dataDir });
  t.after(() => desktop.close());
  const recent = async () => (await desktop.call("project:recent")).map((entry) => entry.path);
  const before = await recent();
  const route = (paths) => "/chat-lists?paths=" + encodeURIComponent(JSON.stringify(paths));
  const response = await request(route([project, other, "link:missing", "relative", unopened]));
  assert.equal(response.status, 200);
  const { result } = await response.json();
  assert.deepEqual(Object.keys(result).sort(), [other, project, "link:missing", "relative", unopened].sort());
  for (const owner of [project, other]) {
    assert.equal(result[owner].previewOnly, true);
    assert.equal(result[owner].project.path, owner);
  }
  const single = (await (await request("/snapshot?projectPath=" + encodeURIComponent(project) + "&view=chats")).json()).result;
  const { tag, ...listed } = result[project];
  assert.deepEqual(listed, single);
  assert.equal(typeof tag, "string");
  for (const owner of ["link:missing", "relative"]) assert.equal(typeof result[owner].error, "string");
  assert.deepEqual(result[unopened], { error: "Open the project before reading its snapshot." });
  assert.deepEqual(await recent(), before, "reading the lists leaves the recent Projects as they were");
  assert.equal(
    (await request(route([project, other]), { headers: { "if-none-match": (await request(route([project, other]))).headers.get("etag") } })).status,
    304,
  );
});

test("chat-lists sends only the Projects whose list changed since the tags a phone holds", async (t) => {
  const { project, request, rpc } = await fixture(t);
  const other = path.join(path.dirname(project), "other");
  await fs.mkdir(other);
  execFileSync("git", ["init", "-b", "main", other], { stdio: "ignore" });
  await rpc("project:open", [project]);
  await rpc("project:open", [other]);
  const route = "/chat-lists?paths=" + encodeURIComponent(JSON.stringify([project, other]));
  const lists = async (tags) => (await (await request(route, tags && { headers: { "x-milagre-chat-list-tags": tags.join(",") } })).json()).result;
  const held = await lists();
  const unchanged = { unchanged: true, seq: held[project].runs.seq };
  assert.deepEqual(await lists([held[project].tag, held[other].tag]), { [project]: unchanged, [other]: unchanged });
  assert.deepEqual(await lists(["", held[other].tag]), { [project]: held[project], [other]: unchanged }, "a Project the phone holds no tag for is sent");
  const chat = Object.values(held[project].project.state.sessions)[0];
  await rpc("chat:patch", [project, chat.id, { title: "Renamed" }]);
  const next = await lists([held[project].tag, held[other].tag]);
  assert.equal(next[project].project.state.sessions[chat.id].title, "Renamed");
  assert.notEqual(next[project].tag, held[project].tag);
  assert.deepEqual(next[other], unchanged);
});

test("chat-lists refuses more than 20 Projects, and a list that is not a JSON list of paths", async (t) => {
  const { project, request } = await fixture(t);
  const route = (paths) => "/chat-lists?paths=" + encodeURIComponent(paths);
  const twenty = Array.from({ length: 20 }, (_, index) => path.join(project, String(index)));
  assert.equal((await request(route(JSON.stringify(twenty)))).status, 200);
  for (const paths of [JSON.stringify([...twenty, project]), "not json", JSON.stringify({ a: 1 }), JSON.stringify([project, 3]), JSON.stringify([])])
    assert.equal((await request(route(paths))).status, 400, paths);
  assert.equal((await request("/chat-lists")).status, 400);
});

test("a confined phone gets an error, never data, for a Project outside its folder in chat-lists", async (t) => {
  const { project, dataDir, rpc, token } = await fixture(t);
  await rpc("project:open", [project]);
  const outside = path.join(path.dirname(project), "outside");
  await fs.mkdir(outside);
  const bridge = await startMobileBridge({ dataDir, port: 0, token, allowedRoot: project });
  t.after(() => bridge.close());
  const response = await fetch(bridge.url + "/chat-lists?paths=" + encodeURIComponent(JSON.stringify([project, outside])), {
    headers: { authorization: "Bearer " + token },
  });
  assert.equal(response.status, 200);
  const { result } = await response.json();
  assert.equal(result[project].previewOnly, true);
  assert.deepEqual(Object.keys(result[outside]), ["error"]);
});

test("chat-lists reads an unchanged batch once, and leaves the Projects a snapshot holds warm", async (t) => {
  // A bridge whose host connection counts what it reads, built from its own copy of the module (it takes `connect` at load).
  const { project, dataDir, token, rpc } = await fixture(t);
  const clientModule = require("./client.cjs");
  const realConnect = clientModule.connect;
  const reads = { "state:read": 0, "chat:all-messages": 0 };
  clientModule.connect = async (options) => {
    const connection = await realConnect(options);
    const call = connection.call.bind(connection);
    connection.call = async (method, args) => {
      if (method in reads) reads[method]++;
      return call(method, args);
    };
    return connection;
  };
  const bridgePath = require.resolve("./mobile-bridge.cjs");
  const kept = require.cache[bridgePath];
  delete require.cache[bridgePath];
  const { startMobileBridge: startCountingBridge } = require("./mobile-bridge.cjs");
  require.cache[bridgePath] = kept;
  clientModule.connect = realConnect;
  t.after(() => {
    clientModule.connect = realConnect;
  });
  const bridge = await startCountingBridge({ dataDir, port: 0, token });
  t.after(() => bridge.close());
  const get = (route) => fetch(bridge.url + route, { headers: { authorization: `Bearer ${token}` } });
  const projects = [project];
  for (let index = 1; index < 20; index++) {
    const other = path.join(path.dirname(project), `batch-${index}`);
    await fs.mkdir(other);
    execFileSync("git", ["init", "-q", "-b", "main", other], { stdio: "ignore" });
    projects.push(other);
  }
  for (const item of projects) assert.equal((await rpc("project:open", [item])).status, 200);
  const list = "/chat-lists?paths=" + encodeURIComponent(JSON.stringify(projects));
  const snapshot = (owner) => get("/snapshot?projectPath=" + encodeURIComponent(owner));
  const spent = async (run) => {
    const before = { ...reads };
    await run();
    return { stateReads: reads["state:read"] - before["state:read"], messageReads: reads["chat:all-messages"] - before["chat:all-messages"] };
  };

  // The Project a phone has open is held by its snapshot, and a 20-Project list neither reads it again nor evicts it.
  assert.deepEqual(await spent(async () => assert.equal((await snapshot(project)).status, 200)), { stateReads: 1, messageReads: 1 });
  const first = await spent(async () => assert.equal((await get(list)).status, 200));
  assert.deepEqual(first, { stateReads: 19, messageReads: 20 }, "the held Project is borrowed; the other 19 are read without being held");
  assert.deepEqual(
    await spent(async () => assert.equal((await snapshot(project)).status, 200)),
    { stateReads: 0, messageReads: 1 },
    "the snapshot's Project stayed held",
  );

  // The same batch again, with nothing changed: no Project is read.
  const response = await get(list);
  assert.deepEqual(await spent(async () => assert.equal((await get(list)).status, 200)), { stateReads: 0, messageReads: 0 });
  assert.equal((await get(list)).headers.get("etag"), response.headers.get("etag"));

  // A change to one Project lists that Project again, and only it.
  const chat = Object.values((await (await snapshot(project)).json()).result.project.state.sessions)[0];
  const host = await connect({ dataDir });
  t.after(() => host.close());
  await host.call("chat:git-note", [`${project}#${chat.id}`, "A note"]);
  let again;
  for (let attempt = 0; attempt < 50; attempt++) {
    again = await spent(async () => assert.equal((await get(list)).status, 200));
    if (again.messageReads) break;
    await delay(20);
  }
  assert.equal(again.messageReads, 1, "only the Project that changed is read again");
  assert.deepEqual(await spent(async () => assert.equal((await get(list)).status, 200)), { stateReads: 0, messageReads: 0 });
});

test("phone:routes is answered by the phone hook, never forwarded to the daemon", async (t) => {
  const asked = [];
  const answer = { hostId: "h".repeat(22), key: "k".repeat(43), lan: ["ws://192.168.1.20:8798"] };
  const { rpc } = await fixture(t, { bridgeOptions: { phoneRoutes: async (key) => (asked.push(key), answer) } });
  const response = await rpc("phone:routes", [{ phoneKey: "p".repeat(43) }]);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).result, answer);
  assert.deepEqual(asked, ["p".repeat(43)]);
  // A malformed call still reaches the hook, which owns the validation.
  assert.equal((await rpc("phone:routes", [])).status, 200);
  assert.deepEqual(asked, ["p".repeat(43), undefined]);
});

test("a failing phone:routes hook reports its own status", async (t) => {
  const { rpc } = await fixture(t, {
    bridgeOptions: {
      phoneRoutes: async () => {
        throw Object.assign(new Error("Expected this phone's key"), { status: 400 });
      },
    },
  });
  const response = await rpc("phone:routes", [{ phoneKey: "x" }]);
  assert.equal(response.status, 400);
  assert.match((await response.json()).error.message, /key/);
});

test("phone:routes is refused without a hook", async (t) => {
  const { rpc } = await fixture(t);
  assert.equal((await rpc("phone:routes", [{ phoneKey: "p".repeat(43) }])).status, 403);
});

test("phone port RPCs preserve Chat scope and cannot stop an unowned process", async (t) => {
  const f = await fixture(t);
  const chatId = f.project + "#1";
  const list = await f.rpc("chat:ports", [chatId]);
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).result, { chatId, ports: [] });
  const stop = await f.rpc("agent:stop-port", [chatId, process.pid]);
  assert.equal(stop.status, 200);
  assert.equal((await stop.json()).result, false);
});

test("account assignment changes notify live phones independently of Project state signals", async (t) => {
  const { project, bridge, rpc, request, token } = await fixture(t);
  await rpc("project:open", [project]);
  const chat = Object.values((await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result.project.state.sessions)[0].id;
  const phone = await openLive(bridge, project, { authorization: `Bearer ${token}` });
  await rpc("chat:patch", [project, chat, { title: "Changed while assigning" }]);
  const result = await rpc("accounts:assign", [project, "claude", null]);
  assert.equal(result.status, 200);
  await until(() => phone.messages.includes("accounts") && phone.messages.includes("project"));
  assert.equal(phone.messages.filter((type) => type === "accounts").length, 1);
});

test("older phones can still read and save the Designs setting, and both answer that Designs are on", async (t) => {
  const { rpc } = await fixture(t);
  assert.deepEqual((await (await rpc("designs:enabled:read")).json()).result, { enabled: true });
  assert.deepEqual((await (await rpc("designs:enabled:save", [false])).json()).result, { enabled: true });
  assert.deepEqual((await (await rpc("designs:enabled:read")).json()).result, { enabled: true });
});

test("Routines changes reach every phone as a routines signal, Settings included", async (t) => {
  const { project, bridge, rpc, token } = await fixture(t);
  const auth = { authorization: `Bearer ${token}` };
  const projectPhone = await openLive(bridge, project, auth);
  const settingsPhone = await openLive(bridge, "", auth);
  assert.equal((await rpc("project:open", [project])).status, 200);
  const routine = {
    name: "Daily",
    prompt: "Look",
    trigger: { kind: "schedule", cron: "0 9 * * *", timezone: "UTC" },
    target: { kind: "new-chat", projectPath: project, workspace: "project" },
  };
  assert.equal((await rpc("routines:create", [routine])).status, 200);
  await until(() => projectPhone.messages.includes("routines") && settingsPhone.messages.includes("routines"));
  assert.equal(settingsPhone.messages.filter((type) => type === "routines").length, 1);
});

test("Orchestrator changes reach every live phone as an orchestrator signal", async (t) => {
  const { project, bridge, rpc, token } = await fixture(t);
  const auth = { authorization: `Bearer ${token}` };
  const projectPhone = await openLive(bridge, project, auth);
  const settingsPhone = await openLive(bridge, "", auth);
  assert.equal((await rpc("orchestrator:settings:save", [{ enabled: true }])).status, 200);
  await until(() => projectPhone.messages.includes("orchestrator") && settingsPhone.messages.includes("orchestrator"));
});

test("a Link made or removed on the computer tells live phones to read the Links again", async (t) => {
  const { project, bridge, rpc, token } = await fixture(t);
  const commit = (folder) =>
    execFileSync("git", ["-C", folder, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-m", "Initial"], {
      stdio: "ignore",
    });
  commit(project);
  const other = path.join(path.dirname(project), "other");
  await fs.mkdir(other);
  execFileSync("git", ["init", "-b", "main", other], { stdio: "ignore" });
  commit(other);
  assert.equal((await rpc("project:open", [project])).status, 200);
  assert.equal((await rpc("project:open", [other])).status, 200);
  const registry = (await (await rpc("project:registry")).json()).result;
  const id = (folder) => registry.find((entry) => entry.path === folder).id;
  const phone = await openLive(bridge, project, { authorization: `Bearer ${token}` });
  const added = await rpc("canvas:link-add", [{ project_id: id(project) }, { project_id: id(other) }]);
  assert.equal(added.status, 200);
  await until(() => phone.messages.includes("links"));
  const [link] = (await added.json()).result;
  assert.equal((await rpc("canvas:link-remove", [link.id])).status, 200);
  await until(() => phone.messages.filter((type) => type === "links").length === 2);
});

test("an app that says what snapshot it holds gets the next one as a patch, kept current from the host's patches", async (t) => {
  const { applyStatePatch } = require("@milagre/shared/state-patch");
  const { project, request, rpc } = await fixture(t);
  assert.equal((await rpc("project:open", [project])).status, 200);
  const snapshot = async (since) =>
    (await (await request("/snapshot?projectPath=" + encodeURIComponent(project), { headers: { "x-milagre-snapshot-since": since } })).json()).result;
  const first = await snapshot("none");
  assert.equal(typeof first.epoch, "string");
  const session = Object.values(first.snapshot.project.state.sessions)[0];
  assert.equal(first.snapshot.project.path, project);
  assert.equal(first.snapshot.project.state.sessions[session.id].id, session.id);

  assert.equal((await rpc("chat:patch", [project, session.id, { title: "From the phone" }])).status, 200);
  const deadline = Date.now() + 2000;
  let next;
  // The bridge follows the change from the host's patch; the phone's snapshot shows it once that arrives.
  do next = await snapshot(`${first.epoch}:${first.version}`);
  while (
    applyStatePatch(first.snapshot, next.patch).project.state.sessions[session.id].title !== "From the phone" &&
    Date.now() < deadline &&
    (await delay(20), true)
  );
  assert.equal(next.base, first.version);
  assert.equal("snapshot" in next, false);
  assert.ok(JSON.stringify(next).length < 2000, "a renamed chat is a small patch");
  const patched = applyStatePatch(first.snapshot, next.patch);
  assert.equal(patched.project.state.sessions[session.id].title, "From the phone");
  assert.deepEqual(patched.project, (await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result.project);

  // A number this bridge never gave, or no header at all, gets a whole snapshot.
  assert.ok("snapshot" in (await snapshot("another-bridge:3")));
  assert.equal("epoch" in (await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result, false);
});

test("the phone's copy of a state keeps what didn't change, so snapshots share it", () => {
  const message = { id: 1, session_id: 1, body: "x", steps: [{ id: "s", kind: "shell", title: "Ran", status: "done", detail: "$ ls" }] };
  const session = { id: 1, subagents: [{ id: "a", transcript: [{ id: "t", text: "hi" }] }] };
  const state = { sessions: { 1: session }, messages: [message] };
  const first = forPhone({ path: "/p", state });
  const second = forPhone({ path: "/p", state: { ...state, messages: [...state.messages, { id: 2, session_id: 1, body: "y" }] } });
  assert.equal(second.state.messages[0], first.state.messages[0]);
  assert.equal(second.state.sessions[1], first.state.sessions[1]);
  assert.equal(first.state.messages[0].steps[0].hasDetail, true, "tool output is still left out");
});

test("an app that reads Chats as pages gets snapshots without messages, a Chat's messages as pages, and search", async (t) => {
  const { project, request, rpc } = await fixture(t);
  await fs.mkdir(path.join(project, ".milagre"));
  await fs.writeFile(
    path.join(project, ".milagre/coordination.json"),
    JSON.stringify({
      next_id: 20,
      projects: { 1: { id: 1, name: "project" } },
      worktrees: { 1: { id: 1, project_id: 1, path: project, name: "main" } },
      sessions: { 2: { id: 2, worktree_id: 1, agent_name: "main", status: "Created", provider: "codex", title: "Notes" } },
      messages: [
        { id: 10, session_id: 2, role: "user", body: "First note", context: null },
        { id: 11, session_id: 2, role: "assistant", body: "Second note with output", context: null },
      ],
      tasks: {},
    }),
  );
  assert.equal((await rpc("project:open", [project])).status, 200);
  const snapshot = async () =>
    (
      await (
        await request("/snapshot?projectPath=" + encodeURIComponent(project), { headers: { "x-milagre-chat-pages": "1", "x-milagre-snapshot-since": "none" } })
      ).json()
    ).result;
  const lean = await snapshot();
  const session = lean.snapshot.project.state.sessions[2];
  assert.deepEqual([lean.snapshot.project.state.messages, lean.snapshot.project.state.messagesInChats], [[], true]);
  assert.equal(lean.snapshot.project.state.sessions[session.id].summary.count, 2);
  const read = async (query) => (await (await request(`/chat-messages?projectPath=${encodeURIComponent(project)}&chatId=${session.id}${query}`)).json()).result;
  const latest = await read("&turns=1");
  assert.deepEqual(
    latest.messages.map((message) => message.body),
    ["First note", "Second note with output"],
  );
  assert.equal(latest.total, 2);
  const found = (await (await request(`/search?projectPath=${encodeURIComponent(project)}&q=${encodeURIComponent("second note")}`)).json()).result;
  assert.deepEqual(found[0].message, { id: latest.messages[1].id, session_id: session.id });
  const searchAll = async (query) => (await (await request(`/search-all?q=${encodeURIComponent("second note")}${query}`)).json()).result;
  const across = await searchAll("");
  assert.deepEqual(
    across.matches.map((match) => [match.projectPath, match.chat.title, match.chat.archived, match.message.id]),
    [[project, "Notes", false, latest.messages[1].id]],
  );
  assert.deepEqual(across.failed, []);
  assert.equal((await rpc("chat:patch", [project, session.id, { archived: true }])).status, 200);
  assert.deepEqual((await searchAll("")).matches, [], "an archived Chat stays out unless asked for");
  assert.equal((await searchAll("&archived=1")).matches[0].chat.archived, true);
  // Without the header, the snapshot is whole, as an older app expects.
  const whole = (await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result;
  assert.equal(whole.project.state.messages.length, 2);
});

// Lazy message memory (#321): the bridge holds no messages, and the host can unload a Chat's; the phone sees no change.
test("a phone reads a Chat the host unloaded: snapshots old and new, the chat list, pages, search, one message, PR refs", async (t) => {
  const { savedRows } = require("@milagre/core/message-store");
  const { daemon, dataDir, project, request, rpc } = await fixture(t, { runtimeOptions: { lazyMessages: { idleMs: 0, sweepMs: 0 } } });
  const url = "https://github.com/example/project/pull/7";
  await fs.mkdir(path.join(project, ".milagre"));
  await fs.writeFile(
    path.join(project, ".milagre/coordination.json"),
    JSON.stringify({
      next_id: 20,
      projects: { 1: { id: 1, name: "project" } },
      worktrees: { 1: { id: 1, project_id: 1, path: project, name: "main" } },
      sessions: { 2: { id: 2, worktree_id: 1, agent_name: "main", status: "Created", provider: "codex", title: "Notes" } },
      messages: [
        { id: 10, session_id: 2, role: "user", body: "Open a PR", context: null, clientMessageId: "client-10" },
        {
          id: 11,
          session_id: 2,
          role: "assistant",
          body: "Opened it, needle",
          context: null,
          outcome: "completed",
          steps: [{ id: "s1", kind: "shell", title: "Ran `gh pr create`", status: "done", detail: `$ gh pr create --fill\n${url}` }],
        },
      ],
      tasks: {},
    }),
  );
  assert.equal((await rpc("project:open", [project])).status, 200);
  const client = await connect({ dataDir });
  t.after(() => client.close());
  // Nothing leaves memory before chats.db holds it: the first save moves the messages out of coordination.json.
  const loaded = () => [...savedRows(project).values()].some((row) => row.chat === 2);
  await daemon.unloadIdle();
  assert.equal(savedRows(project), null, "no rows saved yet, so nothing was unloaded");
  await client.call("chat:patch", [project, 2, { title: "Notes again" }]);
  await client.call("daemon:flush");
  assert.equal(loaded(), true);
  await daemon.unloadIdle();
  assert.equal(loaded(), false, "the Chat left the host's memory");
  const json = async (route, headers = {}) => (await (await request(route, { headers })).json()).result;
  const at = encodeURIComponent(project);

  // An older app's snapshot has every message, as it had them, and no "read by Chat" flag.
  const older = await json(`/snapshot?projectPath=${at}`);
  assert.deepEqual(
    older.project.state.messages.map((message) => [message.id, message.body]),
    [
      [10, "Open a PR"],
      [11, "Opened it, needle"],
    ],
  );
  assert.equal(older.project.state.messagesInChats, undefined);
  assert.deepEqual(older.project.pullRequestRefs, { 2: [url] });
  // The bridge holds lean states, yet phones still get the Project's path and name, which key it on the phone.
  assert.deepEqual([older.project.path, older.project.name], [project, path.basename(project)]);
  // The chat list: each Chat's boundary messages and send identities, without bodies.
  const list = await json(`/snapshot?projectPath=${at}&view=chats`);
  assert.deepEqual(
    list.project.state.messages.map(({ id, role, body, clientMessageId }) => [id, role, body, clientMessageId]),
    [
      [10, "user", "", "client-10"],
      [11, "assistant", "", undefined],
    ],
  );
  assert.deepEqual(list.project.pullRequestRefs, { 2: [url] });
  // An app that reads pages: no messages in the snapshot, the PR refs from the Chat's summary.
  const paged = await json(`/snapshot?projectPath=${at}`, { "x-milagre-chat-pages": "1" });
  assert.deepEqual(paged.project.state.messages, []);
  assert.deepEqual([list.project.path, paged.project.path, paged.project.name], [project, project, path.basename(project)]);
  assert.deepEqual(paged.project.pullRequestRefs, { 2: [url] });
  const found = await json(`/search?projectPath=${at}&q=needle`);
  assert.deepEqual(found[0].message, { id: 11, session_id: 2 });
  const one = await json(`/message?projectPath=${at}&id=11`);
  assert.equal(one.steps[0].detail, `$ gh pr create --fill\n${url}`);
  assert.equal(loaded(), false, "none of that loaded it");
  const page = await json(`/chat-messages?projectPath=${at}&chatId=2&turns=5`);
  assert.deepEqual(
    page.messages.map((message) => message.id),
    [10, 11],
  );
  assert.equal(loaded(), false, "reading its page came from chats.db without loading it");
});

test("a phone snapshot's Chats and messages come from one state, even when a Chat goes while the bridge reads", async (t) => {
  // A bridge whose host connection runs a change just before each read of every message: the Worktree of one Chat
  // goes away in between, so a bridge that put fresh messages into the state it held would mix the two.
  const clientModule = require("./client.cjs");
  const realConnect = clientModule.connect;
  let beforeRead = async () => {};
  clientModule.connect = async (options) => {
    const connection = await realConnect(options);
    const call = connection.call.bind(connection);
    connection.call = async (method, args) => {
      if (method === "chat:all-messages") await beforeRead();
      return call(method, args);
    };
    return connection;
  };
  const bridgePath = require.resolve("./mobile-bridge.cjs");
  const kept = require.cache[bridgePath];
  delete require.cache[bridgePath];
  const { startMobileBridge: startRacingBridge } = require("./mobile-bridge.cjs");
  require.cache[bridgePath] = kept;
  clientModule.connect = realConnect;
  t.after(() => {
    clientModule.connect = realConnect;
  });

  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-mobile-race-")));
  const dataDir = path.join(root, "profile");
  const project = path.join(root, "project");
  const side = path.join(root, "side");
  await fs.mkdir(project);
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "-C", project, ...args], { stdio: "ignore" });
  execFileSync("git", ["init", "-q", "-b", "main", project]);
  git("commit", "-q", "--allow-empty", "-m", "start");
  git("worktree", "add", "-q", "-b", "side", side);
  const daemon = await startDaemon({
    dataDir,
    homeDir: dataDir,
    version: "test",
    runtimeOptions: {
      environmentReady: Promise.resolve(),
      titleModels: {},
      worktreeRoot: path.join(root, "worktrees"),
      agentCli: Object.assign(async () => ({ command: null, problem: "Test has no provider" }), { invalidate() {} }),
    },
  });
  const token = randomBytes(32).toString("hex");
  const bridge = await startRacingBridge({ dataDir, port: 0, token });
  const host = await connect({ dataDir });
  t.after(async () => {
    host.close();
    await bridge.close();
    await daemon.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const opened = await host.call("project:open", [project]);
  const sideChat = Object.values(opened.state.sessions).find((session) => opened.state.worktrees[session.worktree_id]?.path === side);
  const mainChat = Object.values(opened.state.sessions).find((session) => session !== sideChat);
  await host.call("chat:git-note", [`${project}#${sideChat.id}`, "On the side"]);
  await host.call("chat:git-note", [`${project}#${mainChat.id}`, "On main"]);
  await host.call("daemon:flush");
  const json = async (route) => (await (await fetch(bridge.url + route, { headers: { authorization: `Bearer ${token}` } })).json()).result;
  const at = encodeURIComponent(project);
  // The bridge holds the state now, with both Chats.
  const before = await json(`/snapshot?projectPath=${at}`);
  assert.ok(before.project.state.sessions[sideChat.id]);
  const consistent = (state) => {
    for (const message of state.messages) assert.ok(state.sessions[message.session_id], `message ${message.id} has its Chat`);
    for (const [id, session] of Object.entries(state.sessions))
      if (session.summary?.count)
        assert.ok(
          state.messages.some((message) => String(message.session_id) === id),
          `Chat ${id} has its messages`,
        );
  };
  let removed = false;
  beforeRead = async () => {
    if (removed) return;
    removed = true;
    git("worktree", "remove", "--force", side);
    await host.call("project:open", [project]);
  };
  consistent((await json(`/snapshot?projectPath=${at}`)).project.state);
  // The same for the chat list: the Worktree comes back with a Chat that has a message, and goes again mid-read.
  git("worktree", "add", "-q", side, "side");
  const reopened = await host.call("project:open", [project]);
  const again = Object.values(reopened.state.sessions).find((session) => reopened.state.worktrees[session.worktree_id]?.path === side);
  await host.call("chat:git-note", [`${project}#${again.id}`, "Back on the side"]);
  await host.call("daemon:flush");
  assert.ok((await json(`/snapshot?projectPath=${at}`)).project.state.sessions[again.id]);
  removed = false;
  consistent((await json(`/snapshot?projectPath=${at}&view=chats`)).project.state);
  assert.equal(removed, true, "the Worktree went during the chat list's read");
});

test("phone checkpoint RPCs preview and restore a task with explicit confirmation", async (t) => {
  const { project, rpc, request, dataDir } = await fixture(t, { runtimeOptions: demoRuntimeOptions() });
  await fs.writeFile(path.join(project, "draft.txt"), "before task");
  await rpc("project:open", [project]);
  const state = (await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result.project.state;
  const sessionId = Object.values(state.sessions)[0].id,
    chatId = `${project}#${sessionId}`;
  await rpc("chat:send", [{ projectPath: project, sessionId, body: "hello", provider: "codex", model: "demo", permissionMode: "ask" }]);
  let items;
  for (let i = 0; i < 150 && !items?.length; i++) {
    items = (await (await rpc("checkpoint:list", [{ chatId }])).json()).result;
    if (!items?.length) await delay(20);
  }
  await fs.writeFile(path.join(project, "draft.txt"), "agent");
  for (let i = 0; i < 150; i++) {
    items = (await (await rpc("checkpoint:list", [{ chatId }])).json()).result;
    if (items?.[0]?.completedAt) break;
    await delay(20);
  }
  assert.ok(items[0].completedAt);
  await fs.writeFile(path.join(project, "draft.txt"), "manual later");
  const preview = (await (await rpc("checkpoint:preview", [{ chatId, id: items[0].id }])).json()).result;
  assert.equal(preview.files[0].conflict, true);
  const payload = { chatId, token: preview.token, decisions: { [preview.files[0].key]: "restore" } };
  assert.equal((await rpc("checkpoint:restore", [payload])).status, 409);
  assert.equal(await fs.readFile(path.join(project, "draft.txt"), "utf8"), "manual later");
  const restored = await rpc("checkpoint:restore", [{ ...payload, approved: true }]);
  assert.equal(restored.status, 200);
  assert.equal(await fs.readFile(path.join(project, "draft.txt"), "utf8"), "before task");
  const desktop = await connect({ dataDir });
  try {
    assert.equal((await desktop.call("checkpoint:list", [{ chatId }])).length, 2);
  } finally {
    desktop.close();
  }
});

test("a phone may read a webhook Routine's URL and rotate it", () => {
  for (const method of ["routines:hook", "routines:rotate-hook"]) assert.ok(METHODS.has(method), method);
});

test("completed usage reads notify Project and Project-less phone views", async (t) => {
  const unavailable = (provider) => async () => ({ provider, status: "unavailable", windows: [] });
  const { project, bridge, rpc, token, dataDir } = await fixture(t, {
    runtimeOptions: { usageReaders: { claude: unavailable("claude"), codex: unavailable("codex"), antigravity: unavailable("antigravity") } },
  });
  await rpc("project:open", [project]);
  const auth = { authorization: `Bearer ${token}` };
  const projectPhone = await openLive(bridge, project, auth);
  const settingsPhone = await openLive(bridge, "", auth);
  assert.equal((await rpc("usage:read", [project])).status, 200);
  await until(() => projectPhone.messages.includes("usage") && settingsPhone.messages.includes("usage"));
  const desktop = await connect({ dataDir });
  t.after(() => desktop.close());
  await desktop.call("usage:cached", [project]);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(projectPhone.messages.filter((type) => type === "usage").length, 1);
});

test("a phone uploads a large picture to a known but unopened Project and sends it by reference", async (t) => {
  const { project, dataDir, request, rpc } = await fixture(t);
  await fs.writeFile(path.join(dataDir, "recent-projects.json"), JSON.stringify([{ path: project, name: "project" }]));
  const { uploadAttachment } = require("@milagre/shared/attachment-upload");
  const bytes = Buffer.alloc(6 * 1024 * 1024, 0);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  const file = await uploadAttachment(
    async (part) => {
      const response = await request("/attachments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(part) });
      assert.equal(response.status, 200);
      return (await response.json()).result;
    },
    { projectPath: project, name: "large.png", base64: bytes.toString("base64") },
  );
  assert.deepEqual(await fs.readFile(file.path), bytes);
  const sent = await rpc("chat:send", [
    {
      projectPath: project,
      worktreeId: 1,
      body: "Review images",
      images: Array.from({ length: 6 }, (_, i) => ({ id: String(i), name: "large.png", path: file.path })),
      files: [],
      provider: "claude",
      model: "test",
    },
  ]);
  assert.equal(sent.status, 200, await sent.text());
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "milagre-outside-"));
  t.after(() => fs.rm(outside, { recursive: true, force: true }));
  await fs.writeFile(path.join(outside, "id_rsa"), "private");
  await fs.symlink(path.join(outside, "id_rsa"), path.join(project, "escape"));
  for (const files of [[path.join(outside, "id_rsa")], [path.join(project, "escape")]]) {
    const planted = await rpc("chat:send", [{ projectPath: project, worktreeId: 1, body: "Read this", files, provider: "claude", model: "test" }]);
    assert.equal(planted.status, 403, "a phone attaches only files in the Chat's Worktrees or its uploads");
  }
  const forged = await rpc("chat:send", [
    {
      projectPath: project,
      worktreeId: 1,
      body: "Look",
      images: [{ id: "x", name: "k.png", path: path.join(outside, "id_rsa") }],
      provider: "claude",
      model: "test",
    },
  ]);
  assert.equal(forged.status, 403);
  await fs.writeFile(path.join(project, "notes.txt"), "notes");
  await fs.symlink(path.join(project, "notes.txt"), path.join(project, "alias.txt"));
  const aliased = await rpc("chat:send", [
    { projectPath: project, worktreeId: 1, body: "Read the alias", files: [path.join(project, "alias.txt")], provider: "claude", model: "test" },
  ]);
  assert.equal(aliased.status, 200, await aliased.text());
  const state = (await (await request("/snapshot?projectPath=" + encodeURIComponent(project))).json()).result.project.state;
  assert.deepEqual(
    state.messages.find((message) => message.body === "Read the alias").files,
    [path.join(project, "notes.txt")],
    "the Chat keeps the file that passed the check, not a link that can be pointed elsewhere later",
  );
});

test("a phone's retry of an accepted send answers after its managed upload is removed", async (t) => {
  const { project, request, rpc } = await fixture(t);
  await rpc("project:open", [project]);
  const uploaded = await request("/attachments", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ projectPath: project, name: "notes.txt", base64: Buffer.from("notes").toString("base64") }),
  });
  const file = (await uploaded.json()).result;
  const send = { projectPath: project, worktreeId: 1, body: "read", files: [file.path], clientMessageId: "managed-retry", provider: "claude", model: "test" };
  const first = await rpc("chat:send", [send]);
  assert.equal(first.status, 200);
  const sessionId = (await first.json()).result.sessionId;
  await fs.rm(file.path);
  const retry = await rpc("chat:send", [send]);
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).result.sessionId, sessionId);
  const fresh = await rpc("chat:send", [{ ...send, clientMessageId: "managed-new" }]);
  assert.equal(fresh.status, 403, "a new send is still checked");
});

test("each phone on the sealed channel has its own share of unfinished uploads", async (t) => {
  const { SEALED_HEADER, SEALED_VALUE, PHONE_HEADER } = require("./sealed-channel.cjs");
  const { project, request, rpc } = await fixture(t);
  await rpc("project:open", [project]);
  const start = (headers) =>
    request("/attachments", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ projectPath: project, name: "clip.mov", transferId: randomUUID(), offset: 0, totalBytes: 64, base64: "AAAA" }),
    });
  const phone = (key) => ({ [SEALED_HEADER]: SEALED_VALUE, [PHONE_HEADER]: key });
  for (let i = 0; i < 16; i++) assert.equal((await start(phone("first-phone"))).status, 200);
  assert.equal((await start(phone("first-phone"))).status, 429, "one phone's stalled uploads stop at its own share");
  assert.equal((await start(phone("second-phone"))).status, 200, "and leave room for another phone");
});

test("raw attachment parts, two at a time, land byte for byte, and a malformed part is refused", async (t) => {
  const { project, request, rpc } = await fixture(t);
  await rpc("project:open", [project]);
  const { uploadAttachment, attachmentPartBody, ATTACHMENT_PART_TYPE } = require("@milagre/shared/attachment-upload");
  const bytes = Buffer.from(Array.from({ length: 2 * 1024 * 1024 + 5 }, (_, i) => (i * 7) % 256));
  const raw = (body) => request("/attachments", { method: "POST", headers: { "content-type": ATTACHMENT_PART_TYPE }, body });
  const file = await uploadAttachment(
    async (part) => {
      const response = await raw(attachmentPartBody(part));
      assert.equal(response.status, 200);
      return (await response.json()).result;
    },
    { projectPath: project, name: "clip.mov", base64: bytes.toString("base64") },
    undefined,
    undefined,
    2,
  );
  assert.deepEqual(await fs.readFile(file.path), bytes);
  assert.equal((await raw(new Uint8Array([0, 0, 0, 200, 1]))).status, 400);
});

test("the host's PR poll finding a change tells live phones to read their PR rows again", async (t) => {
  const { project, bridge, rpc, token } = await fixture(t);
  execFileSync("git", ["-C", project, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-m", "Initial"], {
    stdio: "ignore",
  });
  assert.equal((await rpc("project:open", [project])).status, 200);
  const phone = await openLive(bridge, project, { authorization: `Bearer ${token}` });
  // No GitHub remote here: the first read settles as "no PR", which is still news to a phone showing the row.
  assert.equal((await rpc("worktree:pull-request", [project])).status, 200);
  await until(() => phone.messages.includes("pulls"));
});

test("phone runs projection partitions detail and summaries without copying another Project", () => {
  const { projectRunsForPhone, projectRuns } = require("./mobile-bridge.cjs");
  const run = { ...longTurn(), model: "m", approvals: [{ id: "approval" }], questions: [], answered: {}, startedAt: 123 };
  const all = { seq: 42, runs: { "/p#1": run, "/p#3": run, "/p#4": run, "/elsewhere#1": run } };
  const projected = projectRunsForPhone(all, "/p", [3, 1, 3]);
  assert.deepEqual(projected.detailChats, [1, 3]);
  assert.deepEqual(Object.keys(projected.runs), ["/p#1", "/p#3"]);
  assert.deepEqual(projected.runs["/p#1"], runsForPhone({ runs: { k: run } }).runs.k);
  const { text: _text, steps: _steps, ...summary } = run;
  assert.deepEqual(projected.summaries, { "/p#4": summary });
  assert.equal(projected.seq, 42);
  assert.deepEqual(projectRunsForPhone(all, "/p"), runsForPhone(projectRuns(all, "/p")), "missing selection is exactly legacy");
  const empty = projectRunsForPhone(all, "/p", []);
  assert.deepEqual(empty.runs, {});
  assert.deepEqual(Object.keys(empty.summaries), ["/p#1", "/p#3", "/p#4"]);
  assert.ok(!("text" in empty.summaries["/p#1"]) && !("steps" in empty.summaries["/p#1"]));
  assert.equal(all.runs["/p#1"], run);
});

test("/runs validates Chat selections, keeps legacy responses, and preserves scope authorization", async (t) => {
  const { project, dataDir, request, rpc, token, bridge } = await fixture(t);
  await rpc("project:open", [project]);
  const route = "/runs?projectPath=" + encodeURIComponent(project);
  const legacy = (await (await request(route)).json()).result;
  assert.deepEqual(Object.keys(legacy).sort(), ["runs", "seq"]);
  const read = async (chats) => (await (await request(route + "&chats=" + encodeURIComponent(chats))).json()).result;
  assert.deepEqual(await read("[]"), { ...legacy, summaries: {}, detailChats: [] });
  assert.deepEqual((await read("[3,1,3,9007199254740991]")).detailChats, [1, 3, Number.MAX_SAFE_INTEGER]);
  for (const chats of ["", "[", "null", "{}", "1", '["1"]', "[0]", "[-1]", "[1.5]", "[9007199254740992]", "[true]", "[null]", "[[1]]", "[1e999]"]) {
    assert.equal((await request(route + "&chats=" + encodeURIComponent(chats))).status, 400, chats);
  }
  assert.equal((await request(route + "&chats=[]&chats=[1]")).status, 400);
  assert.equal((await request("/runs?projectPath=relative&chats=[]")).status, 400);
  assert.equal((await fetch(bridge.url + route + "&chats=[]")).status, 401);
  const confined = await startMobileBridge({ dataDir, port: 0, token, allowedRoot: project });
  t.after(() => confined.close());
  for (const chats of [undefined, [], [1]]) {
    const suffix = chats === undefined ? "" : "&chats=" + encodeURIComponent(JSON.stringify(chats));
    const get = (owner) => fetch(confined.url + "/runs?projectPath=" + encodeURIComponent(owner) + suffix, { headers: { authorization: `Bearer ${token}` } });
    assert.equal((await get(project)).status, 200);
    assert.equal((await get(path.join(path.dirname(project), "outside"))).status, 403);
  }
});

test("a provider's masked question counts as a secret by the question this computer holds, not by the phone's flag", async () => {
  const { carriesSecret } = require("./mobile-routes.cjs");
  const masked = { requestId: "q-1", questions: [{ question: "API key?", secret: true }] };
  const plain = { requestId: "q-2", questions: [{ question: "Which branch?" }] };
  const hostRuns = { read: async () => ({ runs: { "/p#1": { questions: [masked, plain] } } }) };
  const answer = (requestId, extra = {}) => ({ method: "agent:answer-question", args: [{ chatId: "/p#1", requestId, answers: {}, ...extra }] });
  assert.equal(await carriesSecret(answer("q-1", { chatId: "/p#2" }), hostRuns), false, "a question is looked up in its own Chat");
  assert.equal(await carriesSecret({ method: "babysit:act", args: ["/p#1", "answer", { requestId: "q-1" }] }, hostRuns), true);
  assert.equal(await carriesSecret({ method: "babysit:act", args: ["/p#1", "resume"] }, hostRuns), false);
  assert.equal(await carriesSecret(answer("q-1"), hostRuns), true, "an older phone that sends no flag still goes through the sealed check");
  assert.equal(await carriesSecret(answer("q-2"), hostRuns), false);
  assert.equal(await carriesSecret(answer("q-2", { secretAnswer: true }), hostRuns), true);
  assert.equal(await carriesSecret({ method: "secrets:list", args: [] }, hostRuns), false);
});

test("off the sealed channel a phone never sees a question whose answer is a secret, so it can't send one through a tunnel", () => {
  const { runsFor } = require("./mobile-routes.cjs");
  const { SEALED_HEADER, SEALED_VALUE } = require("./sealed-channel.cjs");
  const plain = { requestId: "q-2", questions: [{ question: "Which branch?" }] };
  const all = {
    seq: 3,
    runs: {
      "/p#1": { questions: [{ requestId: "q-1", questions: [{ question: "API key?", secret: true }] }, plain] },
      "/p#2": { questions: [{ requestId: "milagre-secret-x", questions: [{ question: "Token" }] }] },
    },
  };
  const tunneled = runsFor({ headers: {} }, all);
  assert.deepEqual(tunneled.runs["/p#1"].questions, [plain]);
  assert.deepEqual(tunneled.runs["/p#2"].questions, []);
  assert.equal(tunneled.seq, 3);
  assert.equal(runsFor({ headers: { [SEALED_HEADER]: SEALED_VALUE } }, all), all);
});

test("the Inbox and chat:runs leave out secret questions off the sealed channel too, by route and by RPC", () => {
  const { forChannel } = require("./mobile-routes.cjs");
  const { SEALED_HEADER, SEALED_VALUE } = require("./sealed-channel.cjs");
  const secretQuestion = { requestId: "q-1", questions: [{ question: "API key?", secret: true }] };
  const plainQuestion = { requestId: "q-2", questions: [{ question: "Which branch?" }] };
  const inbox = {
    agents: [
      { key: "/p#1", status: "question", question: secretQuestion },
      { key: "/p#2", status: "question", question: plainQuestion },
    ],
    items: [{ key: "/p#1", status: "question", question: secretQuestion }],
  };
  const tunneled = forChannel({ headers: {} }, "chat:inbox", inbox);
  assert.deepEqual(tunneled.agents, [{ key: "/p#1", status: "question" }, inbox.agents[1]]);
  assert.deepEqual(tunneled.items, [{ key: "/p#1", status: "question" }]);
  assert.equal(forChannel({ headers: { [SEALED_HEADER]: SEALED_VALUE } }, "chat:inbox", inbox), inbox);
  assert.deepEqual(forChannel({ headers: {} }, "chat:runs", { seq: 1, runs: { "/p#1": { questions: [secretQuestion] } } }).runs["/p#1"].questions, []);
});

test("babysitting replies keep masked requests on the sealed channel", () => {
  const { forChannel } = require("./mobile-routes.cjs");
  const { SEALED_HEADER, SEALED_VALUE } = require("./sealed-channel.cjs");
  const sealed = { headers: { [SEALED_HEADER]: SEALED_VALUE } };
  const tunnel = { headers: {} };
  const plain = { kind: "question", requestId: "q", questions: [{ id: "branch", question: "Which branch?" }] };
  const approval = { kind: "approval", requestId: "approve", title: "Proceed?" };
  const status = { routineId: "r", state: "needs-you", items: [] };
  for (const method of ["babysit:status", "babysit:act"]) {
    for (const attention of [
      { ...plain, questions: [...plain.questions, { id: "token", question: "API key?", secret: true }] },
      { ...plain, requestId: "milagre-secret-x" },
    ]) {
      const value = { ...status, attention };
      assert.deepEqual(forChannel(tunnel, method, value), { ...status, state: "waiting", attention: null });
      assert.deepEqual(forChannel(tunnel, method, { ...value, state: "held" }), { ...status, state: "held", attention: null });
      assert.equal(forChannel(sealed, method, value), value);
      assert.equal(value.attention, attention);
    }
    for (const attention of [plain, approval, null]) {
      const value = { ...status, attention };
      assert.equal(forChannel(tunnel, method, value), value);
    }
  }
});

test("every bridge takes a secret value only through the sealed channel, never through a tunnel or proxy", async (t) => {
  const { SEALED_HEADER, SEALED_VALUE } = require("./sealed-channel.cjs");
  const keys = await fs.mkdtemp(path.join(os.tmpdir(), "milagre-sealed-key-"));
  await fs.chmod(keys, 0o700);
  const keyFile = path.join(keys, "computer.key");
  await fs.writeFile(keyFile, randomBytes(32), { mode: 0o600 });
  const before = process.env.MILAGRE_COMPUTER_KEY_FILE;
  process.env.MILAGRE_COMPUTER_KEY_FILE = keyFile;
  t.after(async () => {
    if (before === undefined) delete process.env.MILAGRE_COMPUTER_KEY_FILE;
    else process.env.MILAGRE_COMPUTER_KEY_FILE = before;
    await fs.rm(keys, { recursive: true, force: true });
  });
  const { request } = await fixture(t);
  const call = (method, args, headers = {}) =>
    request("/rpc", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ v: 1, method, args }) });
  const secret = { name: "DEPLOY_TOKEN", value: "tunnel-value-123456", projects: "all" };
  const tunneled = await call("secrets:set", [secret]);
  assert.equal(tunneled.status, 403);
  assert.match(JSON.stringify(await tunneled.json()), /encrypted connection/);
  const answer = await call("agent:answer-question", [{ chatId: "/p#1", requestId: "milagre-secret-x", answers: { secret: ["v"] } }]);
  assert.equal(answer.status, 403);
  const watch = { routineId: "r1" };
  assert.equal((await call("babysit:act", ["/p#1", "answer", watch])).status, 403);
  for (const action of [null, ["resume"], {}, "unknown"]) {
    const invalid = await call("babysit:act", ["/p#1", action, watch]);
    assert.equal(invalid.status, 400);
    assert.match(JSON.stringify(await invalid.json()), /Invalid PR watch action/);
  }
  assert.equal((await call("secrets:set", [secret], { [SEALED_HEADER]: "forged" })).status, 403);
  const sealed = await call("secrets:set", [secret], { [SEALED_HEADER]: SEALED_VALUE });
  assert.equal(sealed.status, 200);
  const listed = await call("secrets:list", []);
  assert.equal(listed.status, 200, "reading names needs no sealed channel");
  assert.deepEqual(
    (await listed.json()).result.map((item) => [item.name, item.hint]),
    [["DEPLOY_TOKEN", null]],
    "a phone never gets part of a value",
  );
});
