import assert from "node:assert/strict";
import test from "node:test";
import {
  ideaLabel,
  ideaReply,
  ideaShowAt,
  ideaTomorrow,
  inQuietHours,
  normalizeIdeaSettings,
  normalizeOrchestratorIdeas,
  sameIdea,
  startOfDay,
} from "./orchestrator-ideas.mjs";
import { normalizeOrchestratorMessage, normalizeOrchestratorSettings } from "./orchestrator.mjs";

const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();

test("ideas are off until the owner turns them on, ten a day, quiet from ten to eight", () => {
  const settings = normalizeOrchestratorSettings(null);
  assert.equal(settings.ideasFollowUps, false);
  assert.equal(settings.ideasScout, false);
  assert.equal(settings.ideasPerDay, 10);
  assert.deepEqual(settings.ideasQuiet, { from: 22, to: 8 });
  assert.equal(settings.ideasNotify, true);
});

test("the daily scout is on only when the owner turned it on", () => {
  assert.equal(normalizeOrchestratorSettings({ ideasScout: true }).ideasScout, true);
  assert.equal(normalizeOrchestratorSettings({ ideasScout: "yes" }).ideasScout, false);
});

test("the label says where an idea came from", () => {
  assert.equal(ideaLabel({ source: "scout", after: null }), "Idea · from the morning scout");
  assert.equal(ideaLabel({ source: "follow-up", after: "#1702" }), "Idea · after #1702");
  assert.equal(ideaLabel({ source: "follow-up", after: null }), "Idea");
});

test("quiet hours can be off, and a day cap outside the choices falls back", () => {
  assert.equal(normalizeIdeaSettings({ ideasQuiet: null }).ideasQuiet, null);
  assert.deepEqual(normalizeIdeaSettings({ ideasQuiet: { from: 9, to: 9 } }).ideasQuiet, { from: 22, to: 8 });
  assert.deepEqual(normalizeIdeaSettings({ ideasQuiet: { from: 1, to: 6 } }).ideasQuiet, { from: 1, to: 6 });
  assert.equal(normalizeIdeaSettings({ ideasPerDay: 7 }).ideasPerDay, 10);
  assert.equal(normalizeIdeaSettings({ ideasPerDay: 30 }).ideasPerDay, 30);
});

test("quiet hours run past midnight and hold an idea until they end", () => {
  const quiet = { from: 22, to: 8 };
  assert.equal(inQuietHours(quiet, at(14, 23)), true);
  assert.equal(inQuietHours(quiet, at(14, 7, 59)), true);
  assert.equal(inQuietHours(quiet, at(14, 8)), false);
  assert.equal(ideaShowAt(quiet, at(14, 23)), at(15, 8));
  assert.equal(ideaShowAt(quiet, at(15, 3)), at(15, 8));
  assert.equal(ideaShowAt(quiet, at(15, 12)), at(15, 12));
  assert.equal(ideaShowAt(null, at(15, 3)), at(15, 3));
});

test("Ask me tomorrow asks when tomorrow's quiet hours end, or at nine", () => {
  assert.equal(ideaTomorrow({ from: 22, to: 8 }, at(14, 15)), at(15, 8));
  assert.equal(ideaTomorrow(null, at(14, 15)), at(15, 9));
});

test("a typed yes or no decides an idea, and what follows a yes goes with it", () => {
  assert.deepEqual(ideaReply("Yes"), { action: "accept", rest: "" });
  assert.deepEqual(ideaReply("yes, but only on desktop"), { action: "accept", rest: "but only on desktop" });
  assert.deepEqual(ideaReply("Sim, faça só no desktop"), { action: "accept", rest: "faça só no desktop" });
  assert.deepEqual(ideaReply("go ahead"), { action: "accept", rest: "" });
  assert.deepEqual(ideaReply("Go … ahead, but use staging"), { action: "accept", rest: "but use staging" });
  assert.deepEqual(ideaReply("Ok!! only the tests"), { action: "accept", rest: "only the tests" });
  assert.deepEqual(ideaReply("not now"), { action: "dismiss", rest: "" });
  assert.deepEqual(ideaReply("Não"), { action: "dismiss", rest: "" });
  assert.equal(ideaReply("what does the race look like?"), null);
  assert.equal(ideaReply("nobody uses that sheet"), null);
});

test("an idea message keeps its idea; other messages carry none", () => {
  const idea = { id: "i1", title: "Fix the sign-in race on desktop", brief: "Same race as #1702 in SignInSheet.tsx:88.", projectPath: "/p" };
  const message = normalizeOrchestratorMessage({ id: "m1", role: "bot", kind: "idea", text: "Want me to fix it there too?", idea });
  assert.equal(message.kind, "idea");
  assert.deepEqual(message.idea, { ...idea, detail: null, after: null, status: "open", source: "follow-up", fromTaskId: null, taskId: null, askAt: null });
  const labelled = normalizeOrchestratorMessage({
    id: "m3",
    role: "bot",
    kind: "idea",
    text: "x",
    idea: { ...idea, detail: " failing\nsince 07:12 ", after: "#1702" },
  });
  assert.deepEqual([labelled.idea.detail, labelled.idea.after], ["failing since 07:12", "#1702"]);
  assert.equal("idea" in normalizeOrchestratorMessage({ id: "m2", role: "bot", text: "hi", idea }), false);
});

test("held ideas need their text and when to show; recent ones their title and time", () => {
  const ideas = normalizeOrchestratorIdeas({
    held: [
      { id: "a", title: "A", brief: "b", text: "Want me to?", showAt: 5 },
      { id: "b", title: "B", brief: "b", showAt: 5 },
    ],
    recent: [{ title: " Guard  the request ", at: 7 }, { title: "No time" }],
  });
  assert.deepEqual(
    ideas.held.map((entry) => entry.id),
    ["a"],
  );
  assert.deepEqual(ideas.recent, [{ title: "Guard the request", at: 7 }]);
  assert.deepEqual(normalizeOrchestratorIdeas(null), { held: [], recent: [], scoutRoutineId: null });
  assert.equal(normalizeOrchestratorIdeas({ scoutRoutineId: "r1" }).scoutRoutineId, "r1");
  assert.equal(normalizeOrchestratorIdeas({ scoutRoutineId: 4 }).scoutRoutineId, null);
});

test("tomorrow is the next calendar day, also across a clock change", () => {
  assert.equal(startOfDay(at(14, 15)), at(14, 0));
  assert.equal(startOfDay(at(14, 15), 1), at(15, 0));
  assert.equal(startOfDay(new Date(2026, 2, 7, 23).getTime(), 1), new Date(2026, 2, 8).getTime());
  assert.equal(startOfDay(new Date(2026, 9, 31, 23).getTime(), 1), new Date(2026, 10, 1).getTime());
});

test("the same idea matches without case, accents or punctuation", () => {
  assert.equal(sameIdea("Fix the sign-in race", "fix the sign in race"), true);
  assert.equal(sameIdea("Add a smoke test", "Add a unit test"), false);
});
