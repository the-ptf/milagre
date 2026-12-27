import assert from "node:assert/strict";
import test from "node:test";
import type { FleetMember, FleetSnapshot } from "./fleet.mjs";
import {
  answeredElsewhere,
  answeredTitle,
  canAllow,
  computerChoiceLabel,
  fleetAdminsLine,
  fleetAllowCommand,
  fleetCountdown,
  fleetDenyCommand,
  fleetDirectPairings,
  fleetMapMachines,
  fleetMembership,
  fleetProtectionLine,
  toggleAllComputers,
  toggleComputer,
  type FleetRequest,
} from "./fleet-devices.ts";

const host = (hostId: string) => ({ v: 1, hostId, key: "k", url: "wss://relay.milagre.cloud" }) as unknown as FleetMember["host"];
const member = (id: string, patch: Partial<FleetMember> = {}): FleetMember => ({
  id,
  name: id,
  key: `key-${id}`,
  kind: "computer",
  host: null,
  role: "member",
  access: "full",
  scope: "all",
  ...patch,
});
const request = (id: string, until = 10_000): FleetRequest => ({
  member: { id, name: `${id}'s iPhone`, key: `key-${id}`, kind: "phone", host: null },
  code: "482913",
  until,
});
const snapshot = (members: FleetMember[], requests: FleetRequest[] = []): FleetSnapshot => ({ me: "mbp", revision: 4, members, requests });

test("fleetMembership tells no fleet, a pending join, an unavailable directory and a member apart", () => {
  assert.equal(fleetMembership(null).status, "none");
  assert.equal(fleetMembership({ fleet: null, snapshot: null, checked: 0, excluded: [], migrated: [] }).status, "none");
  const pending = fleetMembership({ fleet: "f", snapshot: { pending: true, code: "651208", until: 9 }, checked: 0, excluded: [], migrated: [] });
  assert.deepEqual(pending, { status: "pending", code: "651208", until: 9 });
  assert.equal(fleetMembership({ fleet: "f", snapshot: null, checked: 0, excluded: [], migrated: [] }).status, "unavailable");
  const joined = fleetMembership({ fleet: "f", snapshot: snapshot([member("mbp", { role: "admin" })]), checked: 0, excluded: [], migrated: [] });
  assert.equal(joined.status, "member");
});

test("All computers toggles every computer at once and keeps computers that join later", () => {
  const ids = ["mbp", "studio", "mini"];
  assert.deepEqual(toggleAllComputers("all"), []);
  assert.equal(toggleAllComputers([]), "all");
  assert.equal(toggleAllComputers(["studio"]), "all");
  assert.deepEqual(toggleComputer("all", "studio", ids), ["mbp", "mini"]);
  assert.deepEqual(toggleComputer(["mbp"], "mini", ids), ["mbp", "mini"]);
  assert.deepEqual(toggleComputer(["mbp", "mini"], "mbp", ids), ["mini"]);
  assert.equal(canAllow("all"), true);
  assert.equal(canAllow(["mini"]), true);
  assert.equal(canAllow([]), false);
  const options = ids.map((id) => ({ id, name: id === "mbp" ? "Victor's MacBook Pro" : id }));
  assert.equal(computerChoiceLabel("all", options), "All computers");
  assert.equal(computerChoiceLabel(["mbp"], options), "Victor's MacBook Pro");
  assert.equal(computerChoiceLabel(["mbp", "mini"], options), "2 computers");
  assert.equal(computerChoiceLabel([], options), "No computers");
});

test("the request's choices become the fleet allow and deny commands", () => {
  const ana = request("ana");
  assert.deepEqual(fleetAllowCommand(ana, { access: "chats", computers: "all" }), {
    op: "allow",
    id: "ana",
    code: "482913",
    access: "chats",
    scope: "all",
    role: "member",
  });
  assert.deepEqual(fleetAllowCommand(ana, { access: "full", computers: ["studio"] }).scope, ["studio"]);
  assert.deepEqual(fleetDenyCommand(ana), { op: "deny", id: "ana", code: "482913" });
});

test("fleetCountdown reads m:ss and turns low under a minute", () => {
  assert.deepEqual(fleetCountdown(10 * 60_000, 0), { text: "10:00 left", low: false, expired: false });
  assert.deepEqual(fleetCountdown(59_000, 0), { text: "0:59 left", low: true, expired: false });
  assert.equal(fleetCountdown(0, 1).expired, true);
});

test("a request gone from the directory was answered elsewhere: allowed when its device is a member, denied otherwise", () => {
  const ana = request("ana");
  const air = request("air");
  const old = request("old", 5);
  const now = snapshot([member("mbp"), member("ana", { kind: "phone", access: "chats" })]);
  const answers = answeredElsewhere([ana, air, old], now, new Set(), 100);
  assert.deepEqual(
    answers.map((answer) => [answer.request.member.id, answer.outcome]),
    [
      ["ana", "allowed"],
      ["air", "denied"],
    ],
  );
  assert.equal(answeredTitle(answers[0]!), "Allowed on another computer");
  assert.equal(answeredTitle(answers[1]!), "Denied on another computer");
  assert.deepEqual(answeredElsewhere([ana], now, new Set(["ana"]), 100), []);
  assert.deepEqual(answeredElsewhere([ana], snapshot([member("mbp")], [ana]), new Set(), 100), []);
});

test("fleetMapMachines puts a pending request on the left as Waiting and joins fleet computers by host", () => {
  const me = member("mbp", { role: "admin", host: host("h-mbp") });
  const studio = member("studio", { name: "Studio", host: host("h-studio") });
  const rafa = member("rafa", { name: "Rafa's iPhone", kind: "phone", access: "chats", scope: ["mbp"] });
  const elsewhere = member("pixel", { name: "Pixel", kind: "phone", scope: ["studio"] });
  const machines = fleetMapMachines({
    snapshot: snapshot([me, studio, rafa, elsewhere], [request("ana")]),
    computers: [
      { id: "c1", hostId: "h-studio", name: "Studio", state: "online", route: "lan", address: "100.101.4.2", relayHost: "", lastSeen: 1, message: null },
    ],
    devices: [{ key: "key-rafa", kind: "phone", name: "Rafa's iPhone", lastSeen: 1, route: null }],
    others: [],
    now: 1_000_000,
  });
  const byId = new Map(machines.map((machine) => [machine.id, machine]));
  assert.equal(byId.get("request:ana")?.state, "waiting");
  assert.equal(byId.get("request:ana")?.direction, "in");
  assert.equal(byId.get("member:studio")?.direction, "both");
  assert.equal(byId.get("member:studio")?.state, "active");
  assert.equal(byId.get("member:studio")?.route, "Tailscale");
  assert.equal(byId.get("member:studio")?.computerId, "c1");
  assert.equal(byId.get("member:rafa")?.state, "standby");
  assert.match(byId.get("member:rafa")?.detail ?? "", /^Chats only · /);
  assert.equal(byId.get("member:pixel")?.related, false);
  assert.equal(byId.get("member:rafa")?.deviceKey, "key-rafa", "a member also paired directly keeps its pairing to remove");
});

test("a fleet computer that refused this one reads as access removed, not offline", () => {
  const me = member("mbp", { host: host("h-mbp") });
  const studio = member("studio", { host: host("h-studio") });
  const [machine] = fleetMapMachines({
    snapshot: snapshot([me, studio]),
    computers: [{ id: "c1", hostId: "h-studio", name: "Studio", state: "refused", route: null, relayHost: "", lastSeen: 1, message: null }],
    devices: [],
    others: [],
    now: 1_000_000,
  });
  assert.equal(machine?.state, "degraded");
});

test("fleetDirectPairings keeps only pairings and computers that aren't fleet members", () => {
  const studio = member("studio", { host: host("h-studio") });
  const out = fleetDirectPairings({
    snapshot: snapshot([member("mbp"), studio]),
    computers: [
      { id: "c1", hostId: "h-studio", name: "Studio", state: "online", route: "lan", relayHost: "", lastSeen: 1, message: null },
      { id: "c2", hostId: "h-old", name: "Old Mac", state: "offline", route: null, relayHost: "", lastSeen: 1, message: null },
    ],
    devices: [
      { key: "key-studio", kind: "computer", name: "Studio", lastSeen: 1, route: null },
      { key: "direct", kind: "phone", name: "Phone", lastSeen: 1, route: null },
    ],
  });
  assert.deepEqual(
    out.computers.map((c) => c.id),
    ["c2"],
  );
  assert.deepEqual(
    out.devices.map((d) => d.key),
    ["direct"],
  );
});

test("fleetProtectionLine says when only the devices can change the fleet, and what an admin must update first", () => {
  const unsigned = (names?: string[]) => fleetProtectionLine({ ...snapshot([member("mbp")]), signed: false, unsigned: names });
  assert.match(fleetProtectionLine({ ...snapshot([member("mbp")]), signed: true }) ?? "", /only your devices/);
  assert.equal(unsigned(["Studio", "Marcos"]), "Update Milagre on Studio and Marcos to protect this fleet.");
  assert.equal(unsigned([]), null);
  assert.equal(unsigned(), null);
});

test("fleetAdminsLine counts members and names the admins, you first", () => {
  assert.equal(fleetAdminsLine(snapshot([member("mbp", { role: "admin" })])), "1 member · you are the admin");
  assert.equal(
    fleetAdminsLine(snapshot([member("mbp", { role: "admin" }), member("marcos", { name: "Marcos", role: "admin" }), member("x")])),
    "3 members · you and Marcos are admins",
  );
});
