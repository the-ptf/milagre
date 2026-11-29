import assert from "node:assert/strict";
import test from "node:test";
import type { AgentSession } from "../model";
import type { AgentRun } from "./agent-runs.ts";
import { subchatsNeedingYou } from "./subchat-track.ts";

const session = (id: number, extra: Partial<AgentSession> = {}) => ({ id, parent: 1, title: `Chat ${id}`, ...extra }) as AgentSession;
const sessions = (...list: AgentSession[]) => Object.fromEntries(list.map((item) => [item.id, item])) as unknown as Record<string, AgentSession>;

test("subchatsNeedingYou counts waiting Subchats at any depth", () => {
  const asking = {
    startedAt: 1,
    approvals: [],
    answered: {},
    questions: [{ requestId: "q", questions: [{ id: "a", header: "", question: "Which?", options: [], multiSelect: false, allowOther: true, secret: false }] }],
  } as unknown as AgentRun;
  const all = sessions(session(1, { parent: undefined }), session(2), session(3, { parent: 2 }));
  assert.equal(subchatsNeedingYou(all, { "/web#3": asking }, "/web#1"), 1);
  assert.equal(subchatsNeedingYou(all, {}, "/web#1"), 0);
  assert.equal(subchatsNeedingYou(undefined, {}, "/web#1"), 0);
});
