import { test } from "node:test";
import assert from "node:assert/strict";
import type { OrchestratorMessage, OrchestratorTask } from "@milagre/shared/orchestrator";
import { draftKey, dropEndedDrafts, readDraft, writeDraft } from "./orchestrator-drafts.ts";

const asking = { id: "t1", state: "needs-answer" } as OrchestratorTask;
const cancelled = { id: "m9", role: "event", kind: "cancelled", taskId: "t1" } as OrchestratorMessage;

test("an Other draft survives a cancel that is only in flight and goes once the computer confirms it", () => {
  const key = draftKey("mac", asking, "Settings or the top bar?");
  writeDraft(key, "In the account menu");
  dropEndedDrafts("mac", [], []);
  assert.equal(readDraft(key), "In the account menu");
  dropEndedDrafts("mac", [], [asking]);
  assert.equal(readDraft(key), "In the account menu");
  dropEndedDrafts("other-mac", [cancelled], []);
  assert.equal(readDraft(key), "In the account menu");
  dropEndedDrafts("mac", [cancelled], []);
  assert.equal(readDraft(key), "");
});

test("an Other draft goes once its task stops asking", () => {
  const key = draftKey("mac", asking, "Which languages?");
  writeDraft(key, "English and Portuguese");
  dropEndedDrafts("mac", [], [{ ...asking, state: "waiting" }]);
  assert.equal(readDraft(key), "");
});
