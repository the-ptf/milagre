const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { boxKeyPair, b64url } = require("@milagre/shared/relay-crypto");
const { createFleetClient, fleetId, FLEET_CHANNEL_TOKEN, FLEET_LEASE_MS } = require("@milagre/shared/fleet");
const { startTestMac, connectPhone, random, until } = require("./relay-test-kit.cjs");
const { fleetCommand } = require("../../relay/src/fleet.mjs");
test("one approval admits a phone to Studio with the approving Mac offline, until removal or lease expiry", async (t) => {
  const directory = new Map();
  let time = Date.now();
  const request = async (fleet, secret, command) => {
    const { state, result } = fleetCommand({
      fleet,
      actor: fleetId(secret),
      state: structuredClone(directory.get(fleet)),
      command,
      now: time,
      allowLocalRelay: true,
    });
    directory.set(fleet, state);
    return structuredClone(result);
  };
  const options = {
    fleetOptions: { request, now: () => time },
    computerOptions: { allowLocalRelay: true },
  };
  const owner = await startTestMac(t, options),
    studio = await startTestMac(t, { ...options, runtime: require("./demo-agent.cjs").demoRuntimeOptions() });
  for (const mac of [owner, studio]) await mac.client.call("computers:setup-key", [{ file: path.join(mac.home, "key") }]);
  const action = (mac, input) => mac.client.call("fleet:command", [input]);
  assert.equal(await owner.client.call("fleet:setting", []), false);
  await assert.rejects(action(owner, { op: "create" }), /Settings › Church/);
  await assert.rejects(owner.client.call("fleet:connect", ["studio"]), /Settings › Church/);
  for (const mac of [owner, studio]) assert.equal(await mac.client.call("fleet:setting", [true]), true);
  await action(owner, { op: "create" });
  const macInvite = await action(owner, { op: "invite" });
  const joining = await action(studio, { op: "join", link: macInvite.link });
  const allow = async (mac, join, role, access) => {
    const view = await action(mac, { op: "read" });
    const pending = view.snapshot.requests.find((p) => p.code === join.snapshot.code);
    assert.ok(pending);
    await action(mac, {
      op: "allow",
      id: pending.member.id,
      code: pending.code,
      scope: "all",
      access,
      role,
    });
    return pending.member.id;
  };
  await allow(owner, joining, "admin", "full");
  await action(studio, { op: "read" });
  const openedProject = await studio.client.call("project:open", [studio.project]);
  const worktreeId = Object.values(openedProject.state.worktrees)[0].id;
  const { sessionId } = await studio.client.call("chat:send", [
    { projectPath: studio.project, worktreeId, body: "Fleet transcript", provider: "codex", model: "demo", permissionMode: "ask" },
  ]);
  await action(studio, { op: "read" });
  const key = boxKeyPair(random);
  await studio.client.call("phone:open-pairing", []);
  const independent = studio.dial(connectPhone, { key, token: studio.token });
  assert.ok((await independent.hello()).channel);
  const phone = createFleetClient({
    identity: async () => ({
      kind: "phone",
      name: "Phone",
      key: b64url(key.publicKey),
    }),
    keys: async () => key,
    read: async () => null,
    write: async () => {},
    random,
    request,
    now: () => time,
  });
  const invite = await action(owner, { op: "invite" });
  const phoneId = await allow(owner, await phone.command({ op: "join", link: invite.link }), "member", "chats");
  const bookState = await action(owner, { op: "read" });
  const studioMember = bookState.snapshot.members.find((m) => m.host);
  await owner.client.call("fleet:connect", [studioMember.id]);
  const peer = await until(
    async () => (await owner.client.call("computers:list")).computers.find((c) => c.state === "online"),
    "desktop to connect directly to Studio",
  );
  const opened = await owner.client.call("computers:invoke", [peer.id, "project:open-at", [studio.project]]);
  assert.ok(opened.path.endsWith(studio.project));
  await owner.stop();
  await action(studio, { op: "read" });
  assert.ok((await studio.client.call("devices:list")).some((d) => d.key === b64url(key.publicKey)));
  await studio.client.call("fleet:setting", [false]);
  independent.request(91, { path: "/snapshot?projectPath=" + encodeURIComponent(studio.project) });
  assert.equal((await independent.response(91)).status, 200);
  await studio.client.call("fleet:setting", [true]);
  await action(studio, { op: "read" });
  await action(studio, { op: "migrate", keys: [b64url(key.publicKey)] });
  await independent.closed;
  const dial = () => studio.dial(connectPhone, { key, token: FLEET_CHANNEL_TOKEN });
  let device = dial();
  assert.ok((await device.hello()).channel);
  let id = 0;
  async function rpc(input, method, args) {
    input.request(++id, {
      method: "POST",
      path: "/rpc",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ v: 1, method, args }),
    });
    const result = await input.response(id);
    return {
      status: result.status,
      body: JSON.parse(new TextDecoder().decode(result.body)),
    };
  }
  const recent = await rpc(device, "project:recent", []);
  assert.equal(recent.status, 200, recent.body.error?.message);
  assert.equal(recent.body.result[0].path, studio.project);
  await action(studio, { op: "exclude", excluded: [studio.project] });
  await device.closed;
  assert.equal((await dial().hello()).error.code, "bad-token");
  await action(studio, { op: "exclude", excluded: [] });
  device = dial();
  assert.ok((await device.hello()).channel);
  assert.equal((await rpc(device, "project:recent", [])).body.result[0].path, studio.project);
  device.request(++id, {
    path: "/snapshot?projectPath=" + encodeURIComponent(studio.project),
  });
  assert.equal((await device.response(id)).status, 200);
  assert.equal((await rpc(device, "agent:respond-permission", [{}])).status, 403);
  assert.equal((await rpc(device, "project:open", [owner.project])).status, 403);
  device.request(++id, { path: "/chat-messages?projectPath=" + encodeURIComponent(studio.project) + "&chatId=" + sessionId });
  const transcript = await device.response(id);
  assert.equal(transcript.status, 200);
  assert.match(new TextDecoder().decode(transcript.body), /Fleet transcript/);
  const reply = { projectPath: studio.project, sessionId, worktreeId, body: "Reply from phone", provider: "codex", model: "demo" };
  const sent = await rpc(device, "chat:send", [reply]);
  assert.equal(sent.status, 200, sent.body.error?.message);
  assert.equal((await rpc(device, "chat:send", [{ ...reply, sessionId: null }])).status, 403);
  for (const method of ["terminal:list", "browser:list", "media:read", "fleet:command", "fleet:setting"])
    assert.ok((await rpc(device, method, [{}])).status >= 400, method);
  const routes = await rpc(device, "phone:routes", [{ phoneKey: b64url(boxKeyPair(random).publicKey) }]);
  assert.equal(routes.status, 200);
  assert.deepEqual(await studio.client.call("devices:list"), []);
  assert.equal(await studio.client.call("fleet:setting", [false]), false);
  await device.closed;
  assert.equal((await dial().hello()).error.code, "bad-token");
  assert.equal(await studio.client.call("fleet:setting", [true]), true);
  await action(studio, { op: "read" });
  assert.ok((await dial().hello()).channel);
  time += FLEET_LEASE_MS;
  assert.equal((await dial().hello()).error.code, "bad-token");
  await action(studio, { op: "read" });
  const live = dial();
  assert.ok((await live.hello()).channel);
  await action(studio, { op: "remove", id: phoneId });
  await live.closed;
  assert.equal((await dial().hello()).error.code, "bad-token");
  assert.equal((await studio.dial(connectPhone, { key, token: studio.token }).hello()).error.code, "bad-token");
});

test("Fleet invitations expire, bind one identity and delegate only the approver's own access", () => {
  const { fleetSecret, FLEET_INVITE_MS } = require("@milagre/shared/fleet");
  const token = () => fleetSecret(random);
  const owner = fleetId(token()),
    helper = fleetId(token()),
    guest = fleetId(token());
  const identity = (name, kind = "phone") => ({ name, kind, key: b64url(boxKeyPair(random).publicKey) });
  let state,
    now = 1;
  function call(actor, command) {
    const next = fleetCommand({ fleet: owner, actor, command, state: structuredClone(state), now });
    state = next.state;
    return next.result;
  }
  function request(actor, member) {
    const invite = token();
    call(owner, { op: "invite", invite });
    return { invite, ...call(actor, { op: "join", member, invite }) };
  }
  call(owner, { op: "create", member: identity("Studio", "computer") });
  const first = request(helper, identity("Helper"));
  call(owner, { op: "allow", id: helper, code: first.code, role: "approver", access: "chats", scope: [owner] });
  const expired = request(guest, identity("Guest"));
  now += FLEET_INVITE_MS;
  assert.throws(() => call(helper, { op: "allow", id: guest, code: expired.code, scope: [owner], access: "chats" }), /expired/);
  const member = identity("Guest"),
    pending = request(guest, member);
  assert.throws(() => call(guest, { op: "join", member: identity("Substitute"), invite: pending.invite }), /identity changed/);
  const approval = { op: "allow", id: guest, code: pending.code, access: "chats", scope: [owner] };
  for (const forbidden of [{ scope: "all" }, { access: "full" }, { role: "admin" }, { role: "approver" }])
    assert.throws(() => call(helper, { ...approval, ...forbidden }));
  assert.throws(() => call(helper, { ...approval, code: "wrong" }), /changed/);
  call(helper, approval);
  assert.throws(() => call(helper, approval), /changed/);
  assert.throws(() => call(guest, { op: "invite", invite: token() }), /approver/);
  assert.throws(() => call(helper, { op: "remove", id: guest }), /administrator/);
  assert.throws(() => call(owner, { op: "leave" }), /another administrator/);
  const revision = call(owner, { op: "read" }).revision;
  call(owner, { op: "edit", id: guest, scope: "all", access: "full", role: "admin", revision });
  assert.throws(() => call(owner, { op: "edit", id: guest, scope: [], access: "chats", revision }), /changed/);
  const host = { url: "wss://relay.milagre.cloud/", hostId: b64url(random(16)).slice(0, 22), key: b64url(boxKeyPair(random).publicKey) };
  call(owner, { op: "host", host });
  const impostor = fleetId(token());
  assert.throws(() => request(impostor, { ...identity("Impostor", "computer"), host }), /already shares/);
  call(owner, { op: "leave" });
  assert.equal(
    call(guest, { op: "read" }).members.some((m) => m.id === owner),
    false,
  );
});

test("Fleet checks all-Projects access again before delivering Today assignments", async () => {
  const permission = { access: "full", projects: ["/shared"], allProjects: true };
  const policy = require("./fleet-policy.cjs").createFleetPolicy(() => permission);
  const pages = require("./daemon-connection.cjs").createResultPages(8192);
  const { pageId } = await pages.capture("x".repeat(12000), policy.pageAccess("linear:issues", [{ today: true }]));
  assert.ok(pages.page(pageId, 0));
  await assert.rejects(
    policy.call("linear:issues", [{ today: true }], () => {
      permission.allProjects = false;
      return { issues: [{ title: "Private" }] };
    }),
    { status: 403 },
  );
  assert.throws(() => pages.page(pageId, 1), { status: 403 });
  assert.equal(pages.usage().slots, 0);
});

test("Fleet refreshes and signals only PR readers with a matching live grant", async () => {
  const { createFleetPolicy, createFleetPullRequests } = require("./fleet-policy.cjs");
  const readers = createFleetPullRequests();
  const events = [];
  const permission = { access: "full", projects: ["/a"] };
  const a = createFleetPolicy(
    () => permission,
    readers,
    (state) => events.push(["a", state]),
  );
  const b = createFleetPolicy(
    () => ({ access: "full", projects: ["/b"] }),
    readers,
    (state) => events.push(["b", state]),
  );
  const paths = new Set(["/a"]);
  for (const policy of [a, b]) {
    await policy.call("pull-requests:list", [{}], async () => ({ items: [] }));
    assert.equal(policy.event("pull-requests:list-changed", { state: "merged" }), false);
  }
  assert.equal(readers.active(paths), true);
  readers.changed(paths, "merged");
  permission.projects = [];
  assert.equal(readers.active(paths), false);
  readers.changed(paths, "open");
  b.close();
  assert.equal(readers.active(new Set(["/b"])), false);
  readers.changed(new Set(["/b"]), "open");
  assert.deepEqual(events, [["a", "merged"]]);
  a.close();
});

test("Fleet supplies the PR scope and rechecks it before returning a list", async () => {
  let projects = ["/shared"];
  const full = require("./fleet-policy.cjs").createFleetPolicy(() => ({ access: "full", projects }));
  const request = { state: "merged", updatedSince: 100, projectPaths: ["/private"] };
  const read = (invoke) => full.call("pull-requests:list", [request], invoke);
  assert.deepEqual(await read((_, args) => args[0]), { ...request, projectPaths: ["/shared"] });
  await assert.rejects(
    read(() => {
      projects = [];
      return { items: [] };
    }),
    { status: 403 },
  );
});

test("a picture sends through Fleet even when a different shared Project is unopened", async (t) => {
  const fs = require("node:fs/promises");
  const project = await fs.mkdtemp(path.join(require("node:os").tmpdir(), "milagre-fleet-picture-"));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const closed = project + "-closed";
  const policy = require("./fleet-policy.cjs").createFleetPolicy(() => ({ access: "full", projects: [project, closed] }));
  const reads = [];
  const invoke = async (method, [arg]) => {
    if (method === "attachment:upload") return { file: { path: project + "-" + arg.name } };
    if (method === "project:worktree-paths") {
      reads.push(arg);
      if (arg === closed) throw new Error("Open the project before reading its worktrees.");
      return [project];
    }
    assert.ok(["chat:send", "link:send", "chat:edit"].includes(method));
    return arg;
  };
  const upload = { projectPath: project, name: "picture.png", base64: "AAAA" };
  const image = (await policy.upload(upload, invoke)).file;
  const send = (files) => policy.call("chat:send", [{ projectPath: project, sessionId: 1, body: "", images: [image], files }], invoke);
  assert.deepEqual((await send([])).images, [image]);
  const desktop = (await policy.call("attachment:upload", [{ ...upload, name: "desktop.png" }], invoke)).file;
  const angelo = await policy.call("attachment:upload", [{ ...upload, projectPath: "angelo" }], invoke);
  assert.ok(angelo.file);
  const edit = { projectPath: project, sessionId: 1, images: [desktop] };
  assert.deepEqual((await policy.call("chat:edit", [edit], invoke)).images, [desktop]);
  const linkId = "11111111-1111-1111-1111-111111111111";
  const linked = (await policy.upload({ ...upload, projectPath: "milagre-link:" + linkId, name: "link.png" }, invoke)).file;
  const link = (images) => policy.call("link:send", [{ linkId, images }], invoke);
  assert.deepEqual((await link([linked])).images, [linked]);
  assert.deepEqual(reads, []);
  await assert.rejects(link([image]), { status: 403 });
  const file = path.join(project, "notes.txt");
  await fs.writeFile(file, "notes");
  assert.deepEqual((await send([file])).files, [file]);
  await assert.rejects(send([__filename]), { status: 403 });
  await assert.rejects(policy.call("project:files", [project], invoke), /Open the project before reading its worktrees/);
});

for (const action of ["attachment:preview", "attachment:read"]) {
  test(`${action} serves a file in an open shared Project while another shared Project is unopened`, async (t) => {
    const fs = require("node:fs/promises");
    const home = await fs.mkdtemp(path.join(require("node:os").tmpdir(), "milagre-fleet-attachment-"));
    t.after(() => fs.rm(home, { recursive: true, force: true }));
    const open = path.join(home, "open"),
      closed = path.join(home, "closed"),
      outside = path.join(home, "outside.txt"),
      file = path.join(open, "notes.txt");
    await fs.mkdir(open);
    await fs.mkdir(closed);
    await fs.writeFile(outside, "private");
    await fs.writeFile(file, "shared");
    await fs.writeFile(path.join(closed, "notes.txt"), "closed");
    await fs.symlink(outside, path.join(open, "shortcut.txt"));
    const served = [];
    const invoke = async (method, [arg]) => {
      if (method === "project:worktree-paths") {
        if (arg === closed) throw new Error("Open the project before reading its worktrees.");
        return [arg];
      }
      assert.equal(method, action);
      served.push(arg);
      return fs.readFile(arg, "utf8");
    };
    const policy = (projects) => require("./fleet-policy.cjs").createFleetPolicy(() => ({ access: "full", projects }));
    const both = policy([open, closed]);
    assert.equal(await both.call(action, [file], invoke), "shared");
    await assert.rejects(both.call(action, [outside], invoke), { status: 403 });
    await assert.rejects(both.call(action, [path.join(open, "shortcut.txt")], invoke), { status: 403 });
    await assert.rejects(both.call(action, [path.join(closed, "notes.txt")], invoke), /Open the project before reading its worktrees/);
    await assert.rejects(policy([closed]).call(action, [outside], invoke), /Open the project before reading its worktrees/);
    assert.deepEqual(served, [await fs.realpath(file)]);
  });
}

test("a reconnected Fleet desktop can confirm a saved Link picture without authorizing a new send", async () => {
  const linkId = "11111111-1111-1111-1111-111111111111";
  const policy = require("./fleet-policy.cjs").createFleetPolicy(() => ({ access: "full", projects: [] }));
  const retry = (clientMessageId) =>
    policy.call("link:send", [{ linkId, clientMessageId, images: [{ path: __filename }] }], async (method, [scope, id]) => {
      assert.equal(method, "chat:send-status");
      assert.equal(scope, "milagre-link:" + linkId);
      return id === "saved" ? { sessionId: 4 } : null;
    });
  assert.deepEqual(await retry("saved"), { sessionId: 4 });
  await assert.rejects(retry("new"), { status: 403 });
});

test("full Fleet access matches a direct pairing outside the Projects a computer keeps; chats-only stays limited", async (t) => {
  const fs = require("node:fs/promises");
  const home = await fs.mkdtemp(path.join(require("node:os").tmpdir(), "milagre-fleet-files-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const project = path.join(home, "shared"),
    other = path.join(home, "other.txt"),
    file = path.join(project, "notes.txt");
  await fs.mkdir(project);
  await fs.writeFile(other, "private");
  await fs.writeFile(file, "shared");
  await fs.symlink(other, path.join(project, "shortcut.txt"));
  const policy = require("./fleet-policy.cjs").createFleetPolicy(() => ({ access: "full", projects: [project] }));
  const calls = [];
  async function invoke(method, args) {
    calls.push(method);
    if (method === "project:worktree-paths") return [project];
    if (method === "attachment:read") return fs.readFile(args[0], "utf8");
    if (method === "browser:list") return { targets: [{ url: "http://localhost:4070/" }], others: [{ title: "Unshared" }] };
    if (method === "chat:ports") return { ports: [] };
    if (method === "browser:page-url") return { id: "lease" };
    return true;
  }
  const call = (method, ...args) => policy.call(method, args, invoke);
  await assert.rejects(call("linear:issues", { today: true, workspace: "other" }), { status: 403 });
  assert.ok(!calls.includes("linear:issues"));
  assert.equal(await call("linear:issues", { query: "ENG" }), true);
  const all = require("./fleet-policy.cjs").createFleetPolicy(() => ({ access: "full", projects: [project], allProjects: true }));
  assert.equal(await all.call("linear:issues", [{ today: true }], invoke), true);
  const permission = { chatId: project + "#1", requestId: "merge:1" };
  for (const decision of ["approve-merge", "deny"]) assert.equal(await call("agent:respond-permission", { ...permission, decision }), true);
  await assert.rejects(call("agent:respond-permission", { ...permission, chatId: path.join(home, "private") + "#1", decision: "approve-merge" }), {
    status: 403,
  });
  assert.equal(calls.filter((method) => method === "agent:respond-permission").length, 2);
  assert.equal(await call("agent:respond-permission", { ...permission, requestId: "edit:1", decision: "allow" }), true);
  assert.equal(await call("attachment:read", file), "shared");
  await assert.rejects(call("attachment:read", other), /Outside/);
  await assert.rejects(call("attachment:read", path.join(project, "shortcut.txt")), /Outside/);
  assert.deepEqual((await call("browser:list", { chatId: project + "#1" })).others, []);
  const direct = [
    "terminal:open",
    "terminal:list",
    "orchestrator:read",
    "orchestrator:send",
    "accounts:list",
    "accounts:select",
    "agent:set-permission-mode",
    "chats:home",
    "link:list",
    "canvas:links",
    "agent:ports",
    "daemon:status",
  ];
  for (const method of direct) assert.equal(await call(method, { chatId: project + "#1" }), true, method);
  assert.deepEqual(calls.slice(-direct.length), direct);
  const keptHere = path.join(home, "kept-here");
  await assert.rejects(call("project:snapshot", keptHere), /Outside/);
  assert.deepEqual(
    (await policy.call("project:recent", [], async () => [{ path: project }, { path: keptHere }])).map((p) => p.path),
    [project],
  );
  assert.deepEqual(
    Object.keys(
      policy.snapshot({
        projects: [{ path: project }, { path: keptHere }],
        links: [],
        ports: {},
        runs: { runs: { [keptHere + "#1"]: {}, [project + "#1"]: {} } },
      }).runs.runs,
    ),
    [project + "#1"],
  );
  assert.equal(policy.event("agent:event", { chatId: keptHere + "#1" }), false);
  assert.equal(policy.event("orchestrator:changed", {}), true);
  assert.doesNotThrow(() => policy.route("GET", new URL("http://bridge/inbox")));
  assert.throws(() => policy.route("GET", new URL("http://bridge/snapshot?projectPath=" + encodeURIComponent(keptHere))), /Outside/);
  assert.equal(policy.streams(), true);
  await assert.rejects(call("browser:page-url", { chatId: project + "#1", url: "http://localhost:4071/" }), /Outside/);
  await call("browser:page-url", { chatId: project + "#1", url: "http://localhost:4070/" });
  await assert.rejects(call("browser:keep-page-url", { id: "another-device" }), /Outside/);
  const sent = [];
  const sending = async (method, args) => {
    if (method === "chat:send") sent.push(args[0]);
    if (method === "attachment:upload") return { file: { path: path.join(home, "upload.png") } };
    if (method === "worktree:create") return { worktreeId: 7, args };
    return invoke(method, args);
  };
  const send = (request) => policy.call("chat:send", [{ projectPath: project, sessionId: 1, body: "hi", ...request }], sending);
  await assert.rejects(policy.upload({ projectPath: home, name: "x.png", base64: "" }, sending), /Outside/);
  const uploaded = (await policy.upload({ projectPath: project, name: "x.png", base64: "" }, sending)).file.path;
  await send({ files: [file], images: [{ id: "i", name: "x.png", path: uploaded }], prompt: "with files", delivery: "queue" });
  assert.deepEqual(
    { files: sent[0].files, images: sent[0].images.map((i) => i.path), prompt: sent[0].prompt, delivery: sent[0].delivery },
    { files: [file], images: [uploaded], prompt: "with files", delivery: "queue" },
  );
  await assert.rejects(send({ files: [other] }), /Outside/);
  await assert.rejects(send({ delivery: "later" }), /Outside/);
  assert.deepEqual((await policy.call("worktree:create", [{ projectPath: project, baseBranch: "main", cwd: "/" }], sending)).args, [
    {
      projectPath: project,
      baseBranch: "main",
      useProjectBase: undefined,
      prompt: undefined,
      issueKey: undefined,
      issueWorkspace: undefined,
      githubIssue: undefined,
    },
  ]);
  await assert.rejects(policy.call("worktree:create", [{ projectPath: home }], sending), /Outside/);
  const image = path.join(project, "shot.png"),
    unshared = path.join(home, "unshared.png"),
    generated = path.join(home, "generated.png");
  await fs.writeFile(image, "");
  await fs.writeFile(unshared, "");
  const stored = path.join(project, ".milagre", "images", "generated.png");
  const media = (file) =>
    policy.call("media:read", [{ scope: project, path: file }], async (method, args) =>
      method === "project:chat-image" ? (args[1] === generated ? stored : null) : method === "media:read" ? args[0].path : sending(method, args),
    );
  assert.deepEqual([await media(image), await media(uploaded), await media(generated)], [image, uploaded, stored]);
  await assert.rejects(media(unshared), /Outside/);
  await assert.rejects(policy.media(home, unshared, sending), /Outside/);
  const chatsOnly = require("./fleet-policy.cjs").createFleetPolicy(() => ({ access: "chats", projects: [project] }));
  for (const access of [chatsOnly, policy]) {
    const target = [project, 1, "task"];
    const verify = async (method, args) => {
      assert.equal(method, "chat:task-target");
      assert.deepEqual(args, target);
      return true;
    };
    assert.equal(await access.call("chat:task-target", target, verify), true);
    await assert.rejects(access.call("chat:task-target", [home, 1, "task"], verify), /Outside/);
    const reply = { projectPath: project, sessionId: 1, body: "reply", expectedTaskId: "task" };
    await access.call("chat:send", [reply], sending);
    assert.equal(sent.at(-1).expectedTaskId, "task");
    await assert.rejects(access.call("chat:send", [{ ...reply, expectedTaskId: 1 }], sending), /Outside/);
  }
  await assert.rejects(chatsOnly.upload({ projectPath: project }, sending), /Outside/);
  for (const method of ["orchestrator:read", "accounts:list", "agent:set-permission-mode", "agent:respond-permission", "terminal:open"])
    await assert.rejects(chatsOnly.call(method, [{ chatId: project + "#1" }], invoke), /Outside|Terminals need full/, method);
  assert.equal(await chatsOnly.call("chats:home", [], invoke), null);
  assert.deepEqual(await chatsOnly.call("link:list", [], invoke), []);
  assert.equal(chatsOnly.event("orchestrator:changed", {}), false);
  assert.throws(() => chatsOnly.route("GET", new URL("http://bridge/inbox")), /Outside/);
  assert.equal(chatsOnly.streams(), false);
  await chatsOnly.call("chat:send", [{ projectPath: project, sessionId: 1, body: "ask", permissionMode: "full" }], sending);
  assert.equal(sent.at(-1).permissionMode, "ask");
  await policy.call("chat:send", [{ projectPath: project, sessionId: 1, body: "auto", permissionMode: "auto", effort: "high" }], sending);
  assert.deepEqual([sent.at(-1).permissionMode, sent.at(-1).effort], ["auto", "high"]);
  await chatsOnly.call("chat:send", [{ projectPath: project, sessionId: 1, body: "hi", files: [file], prompt: "other" }], sending);
  assert.deepEqual({ files: sent.at(-1).files, prompt: sent.at(-1).prompt }, { files: [], prompt: "hi" });
  policy.close();
  assert.equal(calls.at(-1), "browser:release-page-url");
});

test("full control answers a secret request in a shared Project's Chat; chats-only and other Projects can't", async () => {
  const project = "/shared";
  const answer = { chatId: `${project}#1`, requestId: "milagre-secret-1", answers: { secret: ["value"], save: ["none"] } };
  const answered = [];
  const invoke = async (method, args) => {
    if (method === "chat:runs") return { runs: {} };
    answered.push([method, args[0]]);
    return true;
  };
  const full = require("./fleet-policy.cjs").createFleetPolicy(() => ({ access: "full", projects: [project] }));
  assert.equal(await full.call("agent:answer-question", [answer], invoke), true);
  assert.deepEqual(answered, [["agent:answer-question", answer]]);
  await assert.rejects(full.call("agent:answer-question", [{ ...answer, chatId: "/other#1" }], invoke), /Outside/);
  const chatsOnly = require("./fleet-policy.cjs").createFleetPolicy(() => ({ access: "chats", projects: [project] }));
  await assert.rejects(chatsOnly.call("agent:answer-question", [answer], invoke), /Outside/);
  assert.equal(answered.length, 1);
});

test("through Fleet full control saves a secret answer like a direct pairing: replacing one or for every Project", async () => {
  const project = "/shared";
  const chatId = `${project}#1`;
  const answered = [];
  const invoke = async (_method, args) => {
    answered.push(args[0].requestId + ":" + (args[0].answers?.save?.[0] ?? "declined"));
    return true;
  };
  const full = require("./fleet-policy.cjs").createFleetPolicy(() => ({ access: "full", projects: [project] }));
  const answer = (requestId, save) => full.call("agent:answer-question", [{ chatId, requestId, answers: { secret: ["value"], save: [save] } }], invoke);
  for (const save of ["project", "all", "none"]) assert.equal(await answer("milagre-secret-old", save), true);
  await full.call("agent:answer-question", [{ chatId, requestId: "milagre-secret-old", answers: null }], invoke);
  assert.deepEqual(answered, ["milagre-secret-old:project", "milagre-secret-old:all", "milagre-secret-old:none", "milagre-secret-old:declined"]);
});
