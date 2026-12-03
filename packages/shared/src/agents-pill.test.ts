import assert from "node:assert/strict";
import test from "node:test";
import {
  agentStartProvider,
  agentStartProviders,
  agentChildren,
  agentRowAction,
  stopAgents,
  agentEntries,
  agentByline,
  agentKindWord,
  agentsList,
  agentsPillFaces,
  agentsPillLabel,
  agentsSummary,
  subagentKind,
} from "./agents-pill.ts";
import type { Subagent } from "./model.ts";
import type { SubchatState } from "./subchat-states.ts";

const subchat = (key: string, kind: SubchatState["kind"]): SubchatState => ({ key, title: key, kind, label: kind, detail: "" });
const agent = (id: string, status: Subagent["status"], extra: Partial<Subagent> = {}): Subagent => ({
  id,
  title: id,
  status,
  startedAt: 0,
  updatedAt: 0,
  transcript: [],
  ...extra,
});
const approval = { requestId: "r1", toolName: "Bash", input: {} } as unknown as NonNullable<Subagent["approvals"]>[number];

test("subagents speak the Subchats' words", () => {
  assert.equal(subagentKind(agent("a", "running")), "working");
  assert.equal(subagentKind(agent("a", "initializing")), "working");
  assert.equal(subagentKind(agent("a", "running", { approvals: [approval] })), "needs-you");
  assert.equal(subagentKind(agent("a", "failed")), "failed");
  assert.equal(subagentKind(agent("a", "cancelled")), "stopped");
  assert.equal(subagentKind(agent("a", "completed")), "done");
});

test("one summary counts Subchats and subagents together, loudest first", () => {
  const entries = agentEntries(
    [subchat("p#2", "needs-you"), subchat("p#3", "working"), subchat("p#4", "done")],
    [agent("a", "running", { approvals: [approval] }), agent("b", "running"), agent("c", "cancelled"), agent("d", "completed", { archived: true })],
  );
  const summary = agentsSummary(entries);
  assert.deepEqual(
    summary.parts.map((part) => part.text),
    ["2 need you", "2 working", "2 done"],
  );
  assert.equal(summary.lead, "needs-you");
  assert.equal(summary.live, 4);
  assert.equal(summary.finished, 2);
  assert.equal(agentsPillLabel(summary), "2 need you · 2 working");
  assert.equal(agentsPillLabel(agentsSummary(agentEntries([subchat("p#2", "done")], [agent("x", "failed")]))), "1 failed · 1 done");
});

test("the pill's faces are what is still live, loudest first, at most three", () => {
  const entries = agentEntries(
    [subchat("p#2", "working"), subchat("p#3", "done")],
    [agent("a", "running"), agent("b", "running", { approvals: [approval] }), agent("c", "running")],
  );
  assert.deepEqual(
    agentsPillFaces(entries).map((entry) => entry.key),
    ["b", "p#2", "a"],
  );
  const ended = agentEntries([subchat("p#3", "done")], [agent("a", "completed")]);
  assert.deepEqual(
    agentsPillFaces(ended).map((entry) => entry.key),
    [],
  );
});

test("the list lifts what needs you, then sorts the rest by state with nested subagents under their parent", () => {
  const entries = agentEntries(
    [subchat("p#2", "done"), subchat("p#3", "needs-you"), subchat("p#4", "working")],
    [
      agent("a", "running"),
      agent("a1", "running", { parentId: "a" }),
      agent("b", "failed"),
      agent("q", "running", { approvals: [approval] }),
      agent("q1", "running", { parentId: "q" }),
    ],
  );
  const list = agentsList(entries);
  assert.deepEqual(
    list.needsYou.map((entry) => entry.key),
    ["p#3", "q"],
  );
  assert.deepEqual(
    list.rest.map((entry) => entry.key),
    ["b", "p#4", "a", "q1", "p#2"],
  );
  assert.deepEqual(
    [...agentChildren(entries)].map(([parent, children]) => [parent, children.map((entry) => entry.key)]),
    [["a", ["a1"]]],
  );
});

test("a row names what it is", () => {
  const [chat, explore, plain, advisor] = agentEntries(
    [subchat("p#2", "working")],
    [
      agent("e", "running", { agentType: "Explore" }),
      agent("g", "running", { agentType: "general-purpose" }),
      agent("v", "running", { source: "milagre-advisor", mode: "analysis" }),
    ],
  );
  assert.equal(agentKindWord(chat!), "Subchat");
  assert.equal(agentKindWord(explore!), "Explore");
  assert.equal(agentKindWord(plain!), "Subagent");
  assert.equal(agentKindWord(advisor!), "Advisor");
  assert.equal(
    agentByline(chat!, "claude", { provider: "codex", summary: { lastModel: "gpt-5.5" } })
      .split(" · ")
      .slice(0, 2)
      .join(" · "),
    "Subchat · Codex",
  );
  assert.equal(agentByline(chat!, "claude", {}), "Subchat");
  assert.equal(agentByline(explore!, "claude"), "Explore · Claude");
  assert.equal(agentByline(plain!, "claude"), "Subagent · Claude");
  assert.equal(agentByline(advisor!, "codex"), "Advisor · Codex");
});

test("a row stops what is live, archives a finished subagent, and Stop all asks once, then stops the turn through a subagent still running", async () => {
  const entries = agentEntries(
    [subchat("p#2", "working"), subchat("p#3", "done")],
    [agent("a", "running"), agent("b", "running"), agent("v", "running", { source: "milagre-advisor", mode: "analysis" }), agent("d", "completed")],
  );
  assert.deepEqual(
    entries.map((entry) => agentRowAction(entry)),
    ["stop", null, "stop", "stop", "stop", "archive"],
  );
  const calls: string[] = [];
  await stopAgents(entries, {
    interrupt: async (key) => calls.push(`interrupt ${key}`),
    stopAdvisor: async (id) => calls.push(`advisor ${id}`),
    stopSubagent: async (id, session) => {
      calls.push(`subagent ${id}${session ? " session" : ""}`);
      return { requiresSessionStop: !session };
    },
    confirmSessionStop: async () => (calls.push("confirm"), true),
  });
  assert.deepEqual(calls, ["interrupt p#2", "subagent a", "subagent b", "advisor v", "confirm", "subagent a session"]);
  const declined: string[] = [];
  await stopAgents(entries.slice(2, 3), {
    interrupt: async () => undefined,
    stopAdvisor: async () => undefined,
    stopSubagent: async (id, session) => (declined.push(`${id}${session ? " session" : ""}`), { requiresSessionStop: true }),
    confirmSessionStop: async () => false,
  });
  assert.deepEqual(declined, ["a"]);
  const ended: string[] = [];
  await stopAgents(entries.slice(2, 4), {
    interrupt: async () => undefined,
    stopAdvisor: async () => undefined,
    stopSubagent: async (id, session) => {
      ended.push(`${id}${session ? " session" : ""}`);
      if (session && id === "a") throw new Error("That subagent is no longer running.");
      return { requiresSessionStop: !session };
    },
    confirmSessionStop: async () => true,
  });
  assert.deepEqual(ended, ["a", "b", "a session", "b session"]);
});

test("the + menu offers providers with models, advisors only where a read-only analysis runs, and picks the other provider for an advisor", () => {
  const model = [{ id: "m", name: "M" }] as never;
  const models = { claude: model, codex: model, kiro: model, grok: null, antigravity: [] } as never;
  const subchat = agentStartProviders("subchat", models);
  assert.deepEqual(subchat, ["codex", "claude", "kiro"]);
  assert.deepEqual(agentStartProviders("advisor", models), ["codex", "claude"]);
  assert.equal(agentStartProvider("subchat", "claude", subchat), "claude");
  assert.equal(agentStartProvider("advisor", "claude", ["claude", "codex"]), "codex");
  assert.equal(agentStartProvider("advisor", "codex", ["codex"]), "codex");
  assert.equal(agentStartProvider("subchat", "grok", ["claude"]), "claude");
});
