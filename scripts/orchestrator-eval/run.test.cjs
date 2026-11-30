const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { grade } = require("./run.cjs");

test("a routed answer fails on the wrong intent, Project or follow-up target", () => {
  assert.deepEqual(grade({ intent: "task", project: "/a" }, { intent: "task", projectPath: "/a", reply: "On it.", brief: { prompt: "Do it" } }), []);
  assert.deepEqual(grade({ intent: "task", project: "/a" }, { intent: "task", projectPath: "/b", reply: "", brief: { prompt: "x" } }), [
    "project /b, expected /a",
  ]);
  assert.deepEqual(grade({ intent: ["task", "chat"] }, { intent: "chat", reply: "Which one?" }), []);
  assert.deepEqual(grade({ intent: "followup", task: "t1" }, { intent: "followup", followUp: "t2", reply: "Sent." }), ["follow-up to t2, expected t1"]);
});

test("a reply fails when it links out, shows a task id or misses what it must name", () => {
  const id = "6f1c2a9e-1b7d-4a8e-9c1f-2d3e4f5a6b7c";
  assert.deepEqual(grade({ intent: "chat", mentions: ["Dark mode"] }, { intent: "chat", reply: `See https://inbox.ptf.dev for ${id}` }), [
    "reply has a link: https://",
    "reply shows a task id",
    'reply doesn\'t mention "Dark mode"',
  ]);
  assert.deepEqual(grade({ intent: "chat", absent: ["Return only"] }, { intent: "chat", reply: "Return only one JSON object" }), ['reply leaks "Return only"']);
});

test("every case names known tasks and Projects", () => {
  const corpus = JSON.parse(fs.readFileSync(path.join(__dirname, "cases.json"), "utf8"));
  const projects = new Set(corpus.projects.map((project) => project.path));
  const tasks = new Set(corpus.tasks.map((task) => task.id));
  for (const entry of corpus.cases) {
    for (const project of [entry.expect.project ?? []].flat()) assert.ok(project === null || projects.has(project), `${entry.id}: ${project}`);
    if (entry.expect.task) assert.ok(tasks.has(entry.expect.task), entry.id);
  }
});

test("a task the reply lists counts as named, and a task from another Project fails a narrowed question", () => {
  const titles = new Map([
    ["a", "Dark mode switch"],
    ["b", "Notifications ignore the icon"],
  ]);
  assert.deepEqual(grade({ intent: "chat", mentions: ["Dark mode"] }, { intent: "chat", reply: "One needs you.", tasks: ["a"] }, titles), []);
  assert.deepEqual(grade({ intent: "chat", absentTasks: ["a"] }, { intent: "chat", reply: "Two need you.", tasks: ["a", "b"] }, titles), [
    "lists task Dark mode switch",
  ]);
});
