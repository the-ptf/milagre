import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentRun } from "@milagre/shared/agent-runs";
import type { AgentSession, Subagent } from "@milagre/shared/model";
test("chat marks follow the desktop sidebar precedence", async () => {
  const { chatMark } = await import("./indicators.ts");
  const run = { questions: [{}], approvals: [{}] } as AgentRun;
  assert.equal(chatMark({ unread: true } as AgentSession, run), "question");
  assert.equal(chatMark(undefined, { ...run, questions: [] }), "waiting");
  assert.equal(chatMark({ unread: true } as AgentSession, { questions: [], approvals: [] } as unknown as AgentRun), "running");
  assert.equal(chatMark({ unread: true } as AgentSession, undefined, [{ role: "assistant", outcome: "failed" }] as never), "unread");
  assert.equal(chatMark({} as AgentSession, undefined, [{ role: "assistant", outcome: "failed" }] as never), "failed");
  assert.equal(chatMark({} as AgentSession), "idle");
  const advisor = { id: "advisor:a", source: "milagre-advisor", status: "waiting", title: "Fix", approvals: [{ requestId: "advisor:a/edit" }] } as Subagent;
  assert.equal(chatMark({ unread: true, subagents: [advisor] } as AgentSession), "waiting");
});
