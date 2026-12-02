import assert from "node:assert/strict";
import test from "node:test";
import type { Subagent } from "./model.ts";
import {
  subagentsStarted,
  stepSubagent,
  subagentByline,
  subagentIdentity,
  subagentModel,
  subagentPillLabel,
  subagentState,
  subagentTally,
} from "./subagent-identity.ts";

const agent = (change: Partial<Subagent>): Subagent => ({ id: "a", title: "a", status: "running", startedAt: 0, updatedAt: 0, transcript: [], ...change });

test("a native subagent wears the Chat's provider and its agent type as the role", () => {
  const identity = subagentIdentity(agent({ agentType: "Explore", model: "claude-opus-5-5" }), "claude");
  assert.equal(subagentByline(identity), "Claude · Explore · Opus 5.5");
  assert.equal(identity.provider, "claude");
});

test("an advisor names its own provider and mode", () => {
  assert.equal(subagentByline(subagentIdentity(agent({ source: "milagre-advisor", provider: "codex", mode: "analysis" }), "claude")), "Codex · Advisor");
  assert.equal(subagentIdentity(agent({ source: "milagre-advisor", provider: "antigravity", mode: "execution" })).role, "Execution");
});

test("a model routed through a host says where it runs", () => {
  assert.deepEqual(subagentModel("pi:ollama/qwen3-coder:32b"), { model: "qwen3-coder:32b", host: "Ollama" });
  assert.deepEqual(subagentModel("openrouter/deepseek/deepseek-v4"), { model: "deepseek/deepseek-v4", host: "OpenRouter" });
  assert.deepEqual(subagentModel("hermes-4"), { model: "hermes-4" });
});

test("a subagent with no provider gets a monogram and a hue that stays with its agent type", () => {
  const one = subagentIdentity(agent({ agentType: "hermes-docs" }));
  assert.equal(one.provider, undefined);
  assert.equal(one.name, "Hermes docs");
  assert.equal(one.monogram, "H");
  assert.equal(subagentIdentity(agent({ agentType: "hermes-docs", model: "other" })).hue, one.hue);
});

test("a general-purpose subagent has no role", () => {
  assert.equal(subagentIdentity(agent({ agentType: "general-purpose" }), "claude").role, undefined);
});

test("a pending approval outranks running, and the pill says what's left", () => {
  const approval = { requestId: "r" } as NonNullable<Subagent["approvals"]>[number];
  assert.equal(subagentState(agent({ status: "waiting", approvals: [approval] })), "needs");
  const tally = subagentTally([agent({ approvals: [approval] }), agent({}), agent({}), agent({ status: "completed" }), agent({ status: "failed" })]);
  assert.deepEqual(tally, { needs: 1, running: 2, failed: 1, done: 1 });
  assert.equal(subagentPillLabel(tally), "1 needs you · 2 running");
  assert.equal(subagentPillLabel({ needs: 0, running: 0, failed: 1, done: 3 }), "1 failed · 3 done");
});

test("launch rows match the actual subagent by ID", () => {
  const explore = agent({ id: "toolu_1", agentType: "Explore" });
  const advisor = agent({ id: "advisor:9", source: "milagre-advisor", title: "Review refresh" });
  const agents = [explore, advisor];
  assert.equal(stepSubagent({ id: "toolu_1", status: "done" }, agents), explore);
  const source = { name: "create_advisor", server: "milagre" };
  const detail = '{"id":"advisor:9","title":"Review refresh"}';
  assert.equal(stepSubagent({ id: "call_2", source, detail, status: "done" }, agents), advisor);
  assert.equal(stepSubagent({ id: "call_2", source, detail, status: "failed" }, agents), undefined);
  assert.equal(stepSubagent({ id: "call_2", source, status: "running" }, agents), undefined);
  assert.equal(stepSubagent({ id: "call_3", source: { name: "advisor_read", server: "milagre" }, detail, status: "done" }, agents), undefined);
  assert.equal(stepSubagent({ id: "call_4", status: "done" }, agents), undefined);
});

test("counts individual and batched subagent launches", () => {
  assert.equal(subagentsStarted({ title: "Ran an agent: Map the auth code", status: "done" }), 1);
  assert.equal(subagentsStarted({ title: "Started a subagent: `Reviewer`", status: "done" }), 1);
  assert.equal(subagentsStarted({ title: "Started 3 subagents: a, b, c", status: "done" }), 3);
  const source = { name: "create_advisor", server: "milagre" };
  assert.equal(subagentsStarted({ title: "Used `create_advisor` from milagre", status: "done", source }), 1);
  assert.equal(subagentsStarted({ title: "Used `create_advisor` from milagre", status: "failed", source }), 0);
  assert.equal(subagentsStarted({ title: "Used `advisor_read` from milagre", status: "done", source: { name: "advisor_read", server: "milagre" } }), 0);
  assert.equal(subagentsStarted({ title: "Ran `npm test`", status: "done" }), 0);
});
