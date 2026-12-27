const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { boxKeyPair, b64url } = require("@milagre/shared/relay-crypto");
const { createFleetClient, fleetId, fleetDestinations, parseFleetInvite, FLEET_INVITE_MS } = require("@milagre/shared/fleet");
const { changeRecord, extendChain, firstRecord, joinRequest, routeRecord, signKeyOf } = require("@milagre/shared/fleet-chain");
const { fleetCommand } = require("../../relay/src/fleet.mjs");

const seed = () => randomBytes(32).toString("hex");
const EVERYTHING = { role: "admin", access: "full", scope: "all" };
const last = (snapshot, name) => snapshot.members.find((m) => m.name === name);

/** The directory as the relay runs it. `tamper` is what someone who took it over would do to an answer. */
function relay() {
  const it = {
    state: undefined,
    time: 1_800_000_000_000,
    sent: [],
    tamper: null,
    old: false,
    async request(fleet, secret, command) {
      const actor = fleetId(secret);
      const text = JSON.stringify(command);
      it.sent.push(text);
      const { state, result } = fleetCommand({
        fleet,
        actor,
        command: JSON.parse(text),
        state: command.op === "create" ? undefined : structuredClone(it.state),
        now: it.time,
      });
      it.state = state;
      const answer = JSON.parse(JSON.stringify(result));
      return it.tamper ? it.tamper(answer, command, actor) : answer;
    },
  };
  return it;
}

function device(directory, name, kind = "computer", saved = null) {
  const pair = boxKeyPair(randomBytes);
  const own = { disk: saved };
  const start = () =>
    createFleetClient({
      identity: async () => ({ name, kind, key: b64url(pair.publicKey), host: null }),
      keys: async () => pair,
      read: async () => structuredClone(own.disk),
      write: async (state) => void (own.disk = JSON.parse(JSON.stringify(state))),
      random: randomBytes,
      request: directory.request,
      now: () => directory.time,
      shared: () => ["/a"],
    });
  Object.assign(own, { name, pair, client: start(), restart: () => (own.client = start()) });
  own.run = (op, rest = {}) => own.client.command({ op, ...rest });
  own.read = async () => (await own.run("read")).snapshot;
  own.id = () => fleetId(own.disk.secret);
  own.route = () => ({ url: "wss://relay.milagre.cloud", hostId: b64url(randomBytes(16)), key: b64url(boxKeyPair(randomBytes).publicKey) });
  return own;
}

async function admit(admin, joiner, permission = { role: "member", access: "full", scope: "all" }) {
  const { link } = await admin.run("invite");
  const { snapshot: waiting } = await joiner.run("join", { link });
  const { requests } = await admin.read();
  const asked = requests.find((r) => r.member.name === joiner.name);
  assert.equal(asked.code, waiting.code, "both screens show the same code");
  await admin.run("allow", { id: asked.member.id, code: asked.code, ...permission });
  await joiner.read();
  return link;
}

async function fleetOf(directory, ...joiners) {
  const owner = device(directory, "Owner");
  await owner.run("create");
  for (const joiner of joiners) await admit(owner, joiner);
  return owner;
}

const olderApp = (directory, own) => (command) => directory.request(own.fleet, own.secret, command);

/** A Fleet from before signing: the directory's own list, with members that never offered a signing key. */
async function unsignedFleet(directory, people) {
  const [owner, ...others] = people.map(({ name, kind = "computer", permission }) => {
    const own = device(directory, name, kind);
    own.permission = permission;
    own.secret = seed();
    return own;
  });
  const fleet = fleetId(owner.secret);
  const member = (own) => ({ name: own.name, kind: "computer", key: b64url(own.pair.publicKey), host: null });
  await directory.request(fleet, owner.secret, { op: "create", member: member(owner) });
  for (const own of others) {
    const invite = seed();
    await directory.request(fleet, owner.secret, { op: "invite", invite });
    const { code } = await directory.request(fleet, own.secret, { op: "join", invite, member: member(own) });
    await directory.request(fleet, owner.secret, { op: "allow", id: fleetId(own.secret), code, access: "full", scope: "all", ...own.permission });
  }
  for (const own of [owner, ...others]) {
    const snapshot = await directory.request(fleet, own.secret, { op: "read" });
    own.disk = { fleet, secret: own.secret, checked: directory.time, snapshot, excluded: [], migrated: [] };
  }
  return [owner, ...others];
}

test("a signed Fleet admits a computer and a phone, shares a route, and removes a member everywhere", async () => {
  const directory = relay();
  const studio = device(directory, "Studio");
  const phone = device(directory, "Phone", "phone");
  const owner = await fleetOf(directory, studio, phone);
  const host = studio.route();
  assert.deepEqual(last((await studio.run("host", { host })).snapshot, "Studio").host, host);
  const seen = await phone.read();
  assert.equal(seen.signed, true);
  assert.deepEqual(
    fleetDestinations(phone.client.view(), directory.time).map((m) => m.host),
    [host],
  );
  assert.ok(studio.client.access(b64url(phone.pair.publicKey), "phone"));

  await owner.run("edit", { id: phone.id(), access: "chats", scope: [studio.id()], role: "member" });
  await studio.read();
  assert.equal(studio.client.access(b64url(phone.pair.publicKey), "phone").access, "chats");

  await owner.run("remove", { id: phone.id() });
  await studio.read();
  assert.equal(studio.client.access(b64url(phone.pair.publicKey), "phone"), null);
  await assert.rejects(phone.read(), { status: 403 });
  await studio.run("leave");
  assert.equal(studio.client.view().fleet, null);
  assert.deepEqual(
    (await owner.read()).members.map((m) => m.name),
    ["Owner"],
  );
});

test("a restarted device continues from the list it saved and only downloads what is new", async () => {
  const directory = relay();
  const studio = device(directory, "Studio");
  const owner = await fleetOf(directory, studio);
  studio.restart();
  let records;
  directory.tamper = (answer) => ((records = answer.chain.records.length), answer);
  assert.equal((await studio.read()).members.length, 2);
  assert.equal(records, 0);
  directory.tamper = null;
  await admit(owner, device(directory, "Phone", "phone"));
  assert.equal((await studio.read()).members.length, 3);
});

test("the relay never sees an invitation's secret, a signing seed or the code", async () => {
  const directory = relay();
  const studio = device(directory, "Studio");
  const owner = await fleetOf(directory);
  const link = await admit(owner, studio);
  const { invite } = parseFleetInvite(link);
  const everything = directory.sent.join("\n") + JSON.stringify(directory.state);
  for (const secret of [invite, owner.disk.signer, studio.disk.signer]) assert.equal(everything.includes(secret), false);
  assert.equal(/"code":/.test(directory.sent.filter((s) => s.includes('"join"')).join()), false);
});

const strangerFor = () => {
  const signer = seed();
  const pair = boxKeyPair(randomBytes);
  return { signer, listed: { id: fleetId(seed()), name: "Stranger", kind: "phone", key: b64url(pair.publicKey), sign: signKeyOf(signer) } };
};

const attacks = {
  "adds a member to the plain list": ({ answer, stranger }) => ({ ...answer, members: [...answer.members, { ...stranger.listed, ...EVERYTHING, host: null }] }),
  "sends a list with no signatures": ({ answer, stranger }) => ({
    ...answer,
    chain: undefined,
    members: [...answer.members, { ...stranger.listed, ...EVERYTHING, host: null }],
  }),
  "signs a new member with its own key": ({ answer, stranger, chain, owner }) => {
    const { sign, ...member } = stranger.listed;
    answer.chain.records.push(
      changeRecord(chain, owner.id(), { op: "allow", member: { ...member, sign }, access: "full", scope: "all", role: "member" }, stranger.signer),
    );
    return answer;
  },
  "names itself as the one making the change": ({ answer, stranger, chain }) => {
    answer.chain.records.push(
      changeRecord(chain, stranger.listed.id, { op: "allow", member: stranger.listed, access: "full", scope: "all", role: "member" }, stranger.signer),
    );
    return answer;
  },
  "starts another list": ({ answer, stranger }) => {
    answer.chain = { from: 0, routes: [], records: [firstRecord(stranger.listed.id, [{ ...stranger.listed, ...EVERYTHING }], stranger.signer)] };
    return answer;
  },
  "edits a signed change": ({ answer, directory }) => {
    const { body, sig } = directory.state.signed.records.at(-1);
    answer.chain.records.push({ body: body.replace('"access":"full"', '"access":"chats"'), sig });
    return answer;
  },
  "replays an earlier change": ({ answer, directory }) => {
    answer.chain.records.push(directory.state.signed.records.at(-1));
    return answer;
  },
};
for (const [name, attack] of Object.entries(attacks))
  test(`a hijacked relay that ${name} lets nobody in`, async () => {
    const directory = relay();
    const studio = device(directory, "Studio");
    const owner = await fleetOf(directory, studio);
    const stranger = strangerFor();
    const before = structuredClone(studio.client.view().snapshot.members.map((m) => m.id));
    const chain = structuredClone(directory.state.signed.chain);
    directory.tamper = (answer) => attack({ answer, stranger, chain, owner, directory });
    for (const restart of [false, true]) {
      if (restart) studio.restart();
      await studio.read().catch((error) => assert.equal(error.status, undefined, "a made-up answer never reads as removed"));
      assert.equal(studio.client.access(stranger.listed.key, "phone"), null);
      assert.deepEqual(
        studio.client.view().snapshot.members.map((m) => m.id),
        before,
      );
    }
    directory.tamper = null;
    assert.equal((await studio.read()).members.length, 2, "it recovers when the relay is honest again");
  });

test("a hijacked relay can't point a computer at another key, or bring back an old route", async () => {
  const directory = relay();
  const studio = device(directory, "Studio");
  const phone = device(directory, "Phone", "phone");
  await fleetOf(directory, studio, phone);
  const host = studio.route();
  await studio.run("host", { host });
  const oldRoute = directory.state.signed.routes[studio.id()];
  const theirs = studio.route();
  const { chain } = directory.state.signed;
  const forged = routeRecord(chain.root, studio.id(), theirs, directory.time + 5, seed());
  directory.tamper = (answer) => {
    last(answer, "Studio").host = theirs;
    answer.chain.routes = [forged];
    return answer;
  };
  assert.equal(last(await phone.read(), "Studio").host, null);
  directory.tamper = null;
  const moved = studio.route();
  await studio.run("host", { host: moved });
  assert.deepEqual(last(await phone.read(), "Studio").host, moved);
  directory.tamper = (answer) => {
    last(answer, "Studio").host = host;
    answer.chain.routes = [oldRoute];
    return answer;
  };
  assert.equal(last(await phone.read(), "Studio").host, null);
});

test("a removed member stays removed for a device that saw it, and for one whose invitation came after", async () => {
  const directory = relay();
  const studio = device(directory, "Studio");
  const phone = device(directory, "Phone", "phone");
  const owner = await fleetOf(directory, studio, phone);
  const before = structuredClone(directory.state);
  await owner.run("remove", { id: phone.id() });
  await studio.read();
  const after = directory.state;
  directory.state = before;
  await studio.read().catch(() => {});
  assert.equal(studio.client.access(b64url(phone.pair.publicKey), "phone"), null);
  studio.disk = { ...studio.disk, chain: null, snapshot: null };
  studio.restart();
  await assert.rejects(studio.read(), /didn't sign/, "also after losing its saved list, because it kept the newest change's hash");

  directory.state = after;
  const { link } = await owner.run("invite");
  const late = device(directory, "Late");
  await late.run("join", { link });
  directory.tamper = () => ({ me: late.id(), members: before.signed.chain.members, chain: { from: 0, records: before.signed.records, routes: [] } });
  await assert.rejects(late.read(), /didn't sign/);
  assert.equal(late.client.view().snapshot.members, undefined);
});

test("a hijacked relay can't swap the device that is asking to join, or its code", async () => {
  const directory = relay();
  const owner = await fleetOf(directory);
  const { link } = await owner.run("invite");
  const joiner = device(directory, "Phone", "phone");
  const { snapshot } = await joiner.run("join", { link });
  const ticket = JSON.parse(directory.sent.at(-1)).invite;
  const stranger = strangerFor();
  const swap = (request) => (answer) => {
    answer.requests = answer.requests.map((r) => ({ ...r, ...request(r), code: snapshot.code }));
    return answer;
  };
  directory.tamper = swap(() => ({ request: joinRequest(stranger.listed, seed()) }));
  assert.deepEqual((await owner.read()).requests, []);
  directory.tamper = swap((r) => ({ request: { body: r.request.body.replace("Phone", "Owner"), mac: r.request.mac } }));
  assert.deepEqual((await owner.read()).requests, []);
  directory.tamper = swap(() => ({ request: joinRequest(stranger.listed, ticket) }));
  assert.deepEqual((await owner.read()).requests, []);
  directory.tamper = null;
  assert.equal((await owner.read()).requests[0].member.name, "Phone");
});

test("a member can only make the changes it is allowed to, whatever the relay accepts", async () => {
  const directory = relay();
  const member = device(directory, "Member");
  const approver = device(directory, "Approver");
  const owner = await fleetOf(directory, member);
  await admit(owner, approver, { role: "approver", access: "chats", scope: "all" });
  const { chain } = directory.state.signed;
  const { listed } = strangerFor();
  const as = (own, change) => () => extendChain(chain, changeRecord(chain, own.id(), change, own.disk.signer));
  const grant = { op: "allow", member: listed, access: "chats", scope: "all", role: "member" };
  assert.throws(as(member, grant), /authorized approver/);
  assert.throws(as(approver, { ...grant, access: "full" }), /access level/);
  assert.throws(as(approver, { ...grant, role: "admin" }), /administrator/);
  assert.throws(as(approver, { op: "remove", id: member.id() }), /administrator/);
  assert.throws(as(member, { op: "edit", id: member.id(), ...EVERYTHING }), /administrator/);
  assert.throws(as(owner, { op: "remove", id: owner.id() }), /another administrator/);
  assert.equal(as(approver, grant)().members.length, 4);
  await assert.rejects(member.run("invite"), /authorized approver/);
});

test("two admins changing at once both land, and an edit made on an outdated list asks for a review", async () => {
  const directory = relay();
  const second = device(directory, "Second");
  const phone = device(directory, "Phone", "phone");
  const owner = await fleetOf(directory);
  await admit(owner, second, EVERYTHING);
  await admit(owner, phone);
  const { revision } = await second.read();
  await owner.run("edit", { id: phone.id(), access: "chats", scope: "all", role: "member" });
  await assert.rejects(second.run("edit", { id: phone.id(), access: "full", scope: "all", role: "member", revision }), { status: 409 });
  await owner.run("edit", { id: phone.id(), access: "full", scope: "all", role: "member" });
  await second.run("remove", { id: phone.id() });
  assert.equal((await owner.read()).members.length, 2);
});

test("a create or a join whose answer was lost can be sent again", async () => {
  const directory = relay();
  const owner = device(directory, "Owner");
  const lose = () => {
    directory.tamper = () => {
      directory.tamper = null;
      throw new Error("offline");
    };
  };
  lose();
  await assert.rejects(owner.run("create"), /offline/);
  owner.restart();
  assert.equal((await owner.run("create")).snapshot.signed, true);
  const { link } = await owner.run("invite");
  const phone = device(directory, "Phone", "phone");
  lose();
  await assert.rejects(phone.run("join", { link }), /offline/);
  phone.restart();
  const { snapshot } = await phone.run("join", { link });
  assert.equal((await owner.read()).requests[0].code, snapshot.code);
  directory.time += FLEET_INVITE_MS + 1;
  assert.deepEqual((await owner.read()).requests, []);
  await assert.rejects(phone.read(), { status: 403 });
});

test("an existing Fleet gets signed on its own once every admin and approver can, and keeps everyone's access", async () => {
  const directory = relay();
  const [owner, approver, studio, phone] = await unsignedFleet(directory, [
    { name: "Owner" },
    { name: "Approver", permission: { role: "approver" } },
    { name: "Studio" },
    { name: "Phone", permission: { access: "chats" } },
  ]);
  assert.deepEqual((await owner.read()).unsigned, ["Approver"]);
  await studio.read();
  assert.equal(directory.state.signed, undefined);
  await approver.read();
  await owner.read();
  assert.equal(owner.client.view().snapshot.signed, true);
  assert.deepEqual(
    owner.client.view().snapshot.members.map((m) => [m.name, m.role, m.access]),
    [
      ["Owner", "admin", "full"],
      ["Approver", "approver", "full"],
      ["Studio", "member", "full"],
      ["Phone", "member", "chats"],
    ],
  );
  for (const own of [approver, studio, phone]) assert.equal((await own.read()).signed, true);
  await owner.read();
  assert.ok(
    directory.state.signed.chain.members.every((m) => m.sign),
    "a phone that updated later got its signing key added",
  );
  const host = studio.route();
  await studio.run("host", { host });
  assert.deepEqual(last(await phone.read(), "Studio").host, host);
  await admit(approver, device(directory, "New", "phone"));
  await phone.run("leave");
  assert.deepEqual(
    (await owner.read()).members.map((m) => m.name),
    ["Owner", "Approver", "Studio", "New"],
  );
});

test("a hijacked relay can't give an older member a signing key of its own", async () => {
  const directory = relay();
  const [owner, studio] = await unsignedFleet(directory, [{ name: "Owner" }, { name: "Studio" }]);
  await owner.read();
  assert.equal(owner.client.view().snapshot.signed, true);
  directory.tamper = (answer) => {
    answer.signers = { ...answer.signers, [fleetId(studio.secret)]: { sign: signKeyOf(seed()), proof: b64url(randomBytes(120)) } };
    return answer;
  };
  await owner.read();
  assert.equal(directory.state.signed.chain.members.find((m) => m.name === "Studio").sign, null);
  directory.tamper = null;
  await studio.read();
  await owner.read();
  assert.equal(directory.state.signed.chain.members.find((m) => m.name === "Studio").sign, signKeyOf(studio.disk.signer));
});

test("a device on an older Milagre still sees a signed Fleet, and is told to update before changing it", async () => {
  const directory = relay();
  const [owner, studio] = await unsignedFleet(directory, [{ name: "Owner" }, { name: "Studio" }]);
  await owner.read();
  const old = olderApp(directory, studio.disk);
  const answer = await old({ op: "read" });
  assert.deepEqual(
    answer.members.map((m) => [m.name, m.role]),
    [
      ["Owner", "admin"],
      ["Studio", "member"],
    ],
  );
  const host = studio.route();
  assert.deepEqual(last(await old({ op: "host", host }), "Studio").host, host);
  await assert.rejects(old({ op: "leave" }), /Update Milagre/);
  const admin = olderApp(directory, owner.disk);
  await assert.rejects(admin({ op: "invite", invite: seed() }), /Update Milagre/);
  await assert.rejects(admin({ op: "remove", id: studio.id() }), /Update Milagre/);
});

test("an old Fleet whose other members haven't updated can still remove a device and admit another", async () => {
  const directory = relay();
  const [owner, phone] = await unsignedFleet(directory, [{ name: "Owner" }, { name: "Lost phone" }]);
  await owner.read();
  await owner.run("remove", { id: fleetId(phone.secret) });
  await admit(owner, device(directory, "Studio"));
  assert.deepEqual(
    (await owner.read()).members.map((m) => m.name),
    ["Owner", "Studio"],
  );
});

test("an approver can't read an administrator's invitation, so it can't make up a request with the same code", async () => {
  const directory = relay();
  const approver = device(directory, "Approver");
  const second = device(directory, "Second");
  const owner = await fleetOf(directory);
  await admit(owner, approver, { role: "approver", access: "chats", scope: "all" });
  await admit(owner, second, EVERYTHING);
  const { link } = await owner.run("invite");
  await device(directory, "Phone", "phone").run("join", { link });
  assert.equal((await owner.read()).requests.length, 1);
  assert.equal((await second.read()).requests.length, 1);
  assert.equal((await approver.read()).requests.length, 0);
  assert.deepEqual(Object.keys(directory.state.invites[0].keys).sort(), [owner.id(), second.id()].sort());
});

test("a hijacked relay can't show an old request again after its invitation ran out", async () => {
  const directory = relay();
  const owner = await fleetOf(directory);
  const { link } = await owner.run("invite");
  await device(directory, "Phone", "phone").run("join", { link });
  let kept;
  directory.tamper = (answer) => ((kept = answer.requests), answer);
  assert.equal((await owner.read()).requests.length, 1);
  directory.time += FLEET_INVITE_MS + 1;
  directory.tamper = (answer) => ({ ...answer, requests: kept.map((r) => ({ ...r, until: directory.time + FLEET_INVITE_MS })) });
  assert.deepEqual((await owner.read()).requests, []);
});

test("a device that can't sign yet can't become an admin or approver", async () => {
  const directory = relay();
  const [owner, studio] = await unsignedFleet(directory, [{ name: "Owner" }, { name: "Studio" }]);
  await owner.read();
  const promote = () => owner.run("edit", { id: fleetId(studio.secret), ...EVERYTHING });
  await assert.rejects(promote(), /Update Milagre on that device/);
  await studio.read();
  await owner.read();
  await promote();
  await owner.run("leave");
  assert.equal((await studio.read()).members[0].role, "admin");
});

test("a member that offers someone else's signing key doesn't hold up the members after it", async () => {
  const directory = relay();
  const [owner, copycat, studio] = await unsignedFleet(directory, [{ name: "Owner" }, { name: "Copycat" }, { name: "Studio" }]);
  await owner.read();
  copycat.disk = { ...copycat.disk, signer: owner.disk.signer };
  copycat.restart();
  await copycat.read();
  await studio.read();
  await owner.read();
  const keyOf = (name) => directory.state.signed.chain.members.find((m) => m.name === name).sign;
  assert.equal(keyOf("Copycat"), null);
  assert.equal(keyOf("Studio"), signKeyOf(studio.disk.signer));
});

test("a change with padding, or with ids that only look like ids, is refused", async () => {
  const directory = relay();
  const approver = device(directory, "Approver");
  const owner = await fleetOf(directory);
  await admit(owner, approver, { role: "approver", access: "full", scope: "all" });
  const { chain } = directory.state.signed;
  const { listed } = strangerFor();
  const allow = (member, rest) => changeRecord(chain, approver.id(), { op: "allow", member, access: "chats", scope: "all", ...rest }, approver.disk.signer);
  const send = (record) => directory.request(owner.disk.fleet, approver.disk.secret, { op: "change", record });
  await assert.rejects(send(allow(listed, { padding: "x".repeat(5000) })), /Invalid Fleet record/);
  for (const field of ["id", "key", "sign"]) assert.throws(() => extendChain(chain, allow({ ...listed, [field]: [listed[field]] })), /Invalid Fleet member/);
});

test("a device that lost its saved list invites with a signed link, never an unsigned one", async () => {
  const directory = relay();
  const owner = await fleetOf(directory);
  owner.disk = { ...owner.disk, chain: null, routes: {}, snapshot: null };
  owner.restart();
  const { link } = await owner.run("invite");
  assert.equal(parseFleetInvite(link).head, directory.state.signed.chain.head);
});

test("a request that ran out or was denied can't be let in by an approval already on its way", async () => {
  const directory = relay();
  const second = device(directory, "Second");
  const owner = await fleetOf(directory);
  await admit(owner, second, EVERYTHING);
  const ask = async () => {
    const phone = device(directory, "Phone", "phone");
    await phone.run("join", { link: (await owner.run("invite")).link });
    const [{ member, code }] = (await second.read()).requests;
    await owner.read();
    return { id: member.id, code };
  };
  const grant = { access: "full", scope: "all", role: "member" };
  const denied = await ask();
  await owner.run("deny", denied);
  await assert.rejects(second.run("allow", { ...denied, ...grant }), /changed or expired/);
  const late = await ask();
  directory.time += FLEET_INVITE_MS - 1;
  await second.read();
  directory.time += 2;
  await assert.rejects(second.run("allow", { ...late, ...grant }), /changed or expired/);
  assert.equal((await owner.read()).members.length, 2);
});

test("denying an old request leaves the same device's new one alone", async () => {
  const directory = relay();
  const second = device(directory, "Second");
  const owner = await fleetOf(directory);
  await admit(owner, second, EVERYTHING);
  const phone = device(directory, "Phone", "phone");
  await phone.run("join", { link: (await owner.run("invite")).link });
  const [old] = (await second.read()).requests;
  await owner.read();
  await owner.run("deny", { id: phone.id(), code: old.code });
  const { snapshot } = await phone.run("join", { link: (await owner.run("invite")).link });
  await assert.rejects(second.run("deny", { id: phone.id(), code: old.code }), { status: 409 });
  assert.equal((await owner.read()).requests[0].code, snapshot.code);
});

test("a second invitation the directory refuses keeps the code of the request still waiting", async () => {
  const directory = relay();
  const owner = await fleetOf(directory);
  const phone = device(directory, "Phone", "phone");
  const [first, second] = [await owner.run("invite"), await owner.run("invite")];
  const { snapshot } = await phone.run("join", { link: first.link });
  await assert.rejects(phone.run("join", { link: second.link }), /Invitation unavailable/);
  assert.equal((await phone.read()).code, snapshot.code);
  assert.equal((await owner.read()).requests[0].code, snapshot.code);
});

test("signing an old Fleet waits for its open invitations, so nobody loses a join", async () => {
  const directory = relay();
  const [owner] = await unsignedFleet(directory, [{ name: "Owner" }]);
  const older = olderApp(directory, owner.disk);
  const [invite, secret] = [seed(), seed()];
  await older({ op: "invite", invite });
  const key = b64url(boxKeyPair(randomBytes).publicKey);
  const { code } = await directory.request(owner.disk.fleet, secret, { op: "join", invite, member: { name: "Phone", kind: "phone", key, host: null } });
  assert.equal((await owner.read()).signed, false);
  await owner.run("allow", { id: fleetId(secret), code, access: "full", scope: "all", role: "member" });
  await owner.read();
  assert.equal(owner.client.view().snapshot.signed, true);
  assert.equal(owner.client.view().snapshot.members.length, 2);
});
