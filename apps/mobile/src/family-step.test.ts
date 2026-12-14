import { test } from "node:test";
import assert from "node:assert/strict";
import { familyStep } from "./family-step.ts";

const chat = (id: string, projectPath = "/p") => ({ name: "chat", params: { id, projectPath } });

test("a Subchat opens on top of its parent, and the parent below goes back instead of stacking again", () => {
  const target = { projectPath: "/p", id: "2" };
  assert.equal(familyStep({ index: 0, routes: [chat("1")] }, target), "push");
  assert.equal(familyStep({ index: 1, routes: [chat("2"), chat("1")] }, target), "back");
  assert.equal(familyStep({ index: 1, routes: [chat("2", "/q"), chat("1")] }, target), "push");
  assert.equal(familyStep({ index: 1, routes: [{ name: "projects" }, chat("1")] }, target), "push");
  assert.equal(familyStep(undefined, target), "push");
});
