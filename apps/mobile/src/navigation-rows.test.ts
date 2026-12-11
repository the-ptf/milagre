import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentSession } from "@milagre/shared/model";
import type { ProjectCopy } from "./all-computers-store";
import type { ChatEntry, HostBuild, ProjectBuild, Row } from "./navigation-build.ts";
import { computeRows, searchRows, type RowsInput } from "./navigation-rows.ts";

const entry = (id: number, title: string, chat: Partial<AgentSession> = {}): ChatEntry => ({
  chat: { id, worktree_id: 1, ...chat } as AgentSession,
  title,
  sortId: id,
  mark: "idle",
  background: 0,
  worktree: "main",
  prRefs: [],
});

const project = (path: string, chats: ChatEntry[], extra: Partial<ProjectBuild> = {}): ProjectBuild => ({
  path,
  name: path.split("/").at(-1)!,
  link: false,
  copy: { project: { state: { messages: [] } } } as unknown as ProjectCopy,
  all: chats,
  chats,
  done: [],
  snoozed: [],
  ...extra,
});

const host = (projects: ProjectBuild[], extra: Partial<HostBuild> = {}): HostBuild => ({
  hostId: "mac",
  hostName: "MacBook",
  reach: "local" as HostBuild["reach"],
  projects,
  loaded: true,
  ...extra,
});

const input = (builds: HostBuild[], extra: Partial<RowsInput> = {}): RowsInput => ({
  builds,
  chatList: "grouped",
  needle: "",
  show: "all",
  manyHosts: builds.length > 1,
  folds: new Map(),
  chatsFolded: false,
  doneOpen: false,
  snoozedOpen: false,
  subchatFolds: { has: () => true },
  ...extra,
});

const keys = (rows: Row[]) => rows.map((row) => row.key);

test("grouped: each Project's header, then its Chats; a folded Project shows only its header", () => {
  const builds = [host([project("/a", [entry(2, "Second"), entry(1, "First")]), project("/b", [entry(3, "Third")])])];
  assert.deepEqual(keys(computeRows(input(builds)).rows), ["mac|/a", "mac|/a#2", "mac|/a#1", "mac|/b", "mac|/b#3"]);
  const folded = computeRows(input(builds, { folds: new Map([["mac", new Set(["/a"])]]) })).rows;
  assert.deepEqual(keys(folded), ["mac|/a", "mac|/b", "mac|/b#3"]);
  assert.equal(folded[0]!.kind === "project" && folded[0]!.count, 2);
});

test("a Project with no Chats yet says so, and a computer still loading has its notice", () => {
  const rows = computeRows(input([host([project("/empty", [])]), host([], { hostId: "studio", hostName: "Studio", loaded: false })])).rows;
  const notices = rows.filter((row) => row.kind === "notice").map((row) => row.kind === "notice" && row.message);
  assert.deepEqual(notices, ["No Chats yet. Start one with +.", "Loading chats from Studio..."]);
});

test("a search lists matching Chats under one heading and the Projects whose name matches", () => {
  const builds = [host([project("/alpha", [entry(1, "Fix login")]), project("/beta", [])])];
  const { rows, projectHits, searchable } = computeRows(input(builds, { needle: "alpha" }));
  assert.deepEqual(keys(rows), ["section:Chats", "mac|/alpha#1"]);
  assert.deepEqual(keys(projectHits), ["mac|/alpha:hit"]);
  assert.deepEqual(
    searchable.map((scope) => scope.path),
    ["/alpha", "/beta"],
  );
});

test("Snoozed and Done sit under the list, folded to a header with their count until opened", () => {
  const done = [entry(5, "Shipped", { done_at: 10 }), entry(6, "Merged", { done_at: 20 })];
  const builds = [host([project("/a", [entry(1, "Open")], { done, snoozed: [entry(7, "Later", { snoozed_until: 99 })] })])];
  const folded = computeRows(input(builds)).rows;
  assert.deepEqual(keys(folded).slice(-2), ["snoozed-header", "done-header"]);
  const open = computeRows(input(builds, { doneOpen: true, snoozedOpen: true })).rows;
  assert.deepEqual(keys(open).slice(-5), ["snoozed-header", "snoozed:mac|/a#7", "done-header", "done:mac|/a#6", "done:mac|/a#5"]);
});

test("a Show filter that leaves nothing says so", () => {
  const builds = [host([project("/a", [], { all: [entry(1, "Idle")] })])];
  const rows = computeRows(input(builds, { show: "needs" })).rows;
  assert.deepEqual(rows[0], { key: "filter-empty", path: "", kind: "section", name: "No Chats match this filter." });
});

test("a search that finds nothing offers to start a Chat with it, then the Settings it matches", () => {
  const rows = searchRows({
    rows: [],
    needle: "appearance",
    query: "Appearance",
    searchable: [],
    hostMatches: { query: "", matches: {} },
    projectHits: [],
    manyHosts: false,
    connected: true,
    ipad: false,
  });
  assert.deepEqual(rows[0], { key: "start", path: "", kind: "start", query: "Appearance" });
  assert.equal(rows[1]?.key, "section:Settings");
  assert.ok(rows.slice(2).every((row) => row.kind === "settingHit"));
});

test("one answer per computer lists every Project's hits, marks archived Chats, and names what it couldn't read", () => {
  const tag = { hostId: "mac", hostName: "Studio", reach: "online" as const };
  const hit = (id: number, archived: boolean) => ({
    projectPath: "/elsewhere",
    projectName: "elsewhere",
    chat: { id, title: `Chat ${id}`, archived, lastAt: 1 },
    message: { id: 100 + id, session_id: id },
    score: 4,
    snippet: "wrangler deploy",
    highlight: [0, 8] as [number, number],
    term: "wrangler",
  });
  const legacyScope = { ...tag, path: "/old", project: "old", messages: null, chats: new Map() };
  const rows = searchRows({
    rows: [],
    needle: "wrangler",
    query: "wrangler",
    searchable: [legacyScope],
    hostMatches: { query: "wrangler", matches: { "mac\t/old": [{ message: { id: 1, session_id: 1 }, score: 1, snippet: "x", highlight: [0, 1], term: "x" }] } },
    hostHits: {
      query: "wrangler",
      archived: true,
      byHost: { mac: { result: { matches: [hit(1, false), hit(2, true)], failed: [{ projectPath: "/q", projectName: "q", error: "Gone." }], searched: 2 } } },
    },
    hosts: [tag],
    archived: true,
    now: 1 + 2 * 3_600_000,
    projectHits: [],
    manyHosts: false,
    connected: true,
    ipad: false,
  });
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["searchFilters", "section", "message", "message", "notice"],
    "a computer that answered isn't asked per Project too",
  );
  const archived = rows[3] as Extract<(typeof rows)[number], { kind: "message" }>;
  assert.deepEqual([archived.chatId, archived.archived, archived.ago, archived.path], [2, true, "2h", "/elsewhere"]);
  assert.equal((rows[4] as Extract<(typeof rows)[number], { kind: "notice" }>).message, "Couldn't search q: Gone.");
});

test("a search with no hits keeps the archived filter, so the user can widen it", () => {
  const rows = searchRows({
    rows: [],
    needle: "nothing",
    query: "nothing",
    searchable: [],
    hostMatches: { query: "", matches: {} },
    hostHits: { query: "nothing", archived: false, byHost: { mac: { result: { matches: [], failed: [], searched: 3 } } } },
    hosts: [{ hostId: "mac", hostName: "Studio", reach: "online" }],
    projectHits: [],
    manyHosts: false,
    connected: true,
    ipad: false,
  });
  assert.deepEqual(
    rows.slice(0, 2).map((row) => row.kind),
    ["searchFilters", "start"],
  );
});

test("a search opened from Settings lists the Settings it matches first", () => {
  const chat: Row = { key: "section:Chats", path: "", kind: "section", name: "Chats" };
  const base = {
    rows: [chat],
    needle: "appearance",
    query: "Appearance",
    searchable: [],
    hostMatches: { query: "", matches: {} },
    projectHits: [{ key: "project", path: "/a", kind: "projectHit" } as Row],
    manyHosts: false,
    connected: true,
    ipad: false,
  };
  assert.equal(searchRows(base)[0]?.key, "section:Chats");
  const rows = searchRows({ ...base, settingsFirst: true });
  assert.equal(rows[0]?.key, "section:Settings");
  assert.ok(rows.findIndex((row) => row.key === "section:Chats") > rows.findIndex((row) => row.kind === "settingHit"));
});
