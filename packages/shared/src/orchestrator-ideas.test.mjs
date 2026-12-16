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
  takesIdeas,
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
  assert.equal(settings.ideasVoice, true);
  assert.equal(normalizeOrchestratorSettings({ ideasVoice: false }).ideasVoice, false);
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

test("a typed yes or no decides an idea only when it says nothing else", () => {
  for (const said of ["Yes", "yes please", "Ok!!", "go ahead", "Yes, do it", "Sim", "Pode fazer, obrigado", "Claro que sim", "sounds good, thanks"])
    assert.deepEqual(ideaReply(said), { action: "accept", rest: "" }, said);
  for (const said of ["not now", "No thanks", "Não", "não, obrigada", "Claro que não", "Don’t", "agora não"])
    assert.deepEqual(ideaReply(said), { action: "dismiss", rest: "" }, said);
  for (const said of [
    "Ok now fix the login bug in mila-site",
    "Pode verificar por que o CI falhou?",
    "Pode verificar o CI",
    "yes but not now",
    "yes, only on desktop",
    "No desktop, o botão de enviar sumiu, conserta",
    "Don't forget to bump the version",
    "ok?",
    "what does the race look like?",
    "nobody uses that sheet",
    "👍",
  ])
    assert.equal(ideaReply(said), null, said);
});

test("a reply that quotes the idea may add to a clear yes, and one with a doubt decides nothing", () => {
  const quoted = (said) => ideaReply(said, { quoted: true });
  assert.deepEqual(quoted("yes, but only on desktop"), { action: "accept", rest: "but only on desktop" });
  assert.deepEqual(quoted("yes but only on desktop"), { action: "accept", rest: "but only on desktop" });
  assert.deepEqual(quoted("Sim, só no desktop"), { action: "accept", rest: "só no desktop" });
  assert.deepEqual(quoted("Go … ahead, but use staging"), { action: "accept", rest: "but use staging" });
  assert.deepEqual(quoted("Ok!! only the tests"), { action: "accept", rest: "only the tests" });
  assert.deepEqual(quoted("não"), { action: "dismiss", rest: "" });
  for (const said of [
    "yes but not now",
    "yes, tomorrow",
    "sim, mas depois",
    "yes, but don’t start it yet",
    "ok, why?",
    "Ok now fix the login bug in mila-site",
    "Pode verificar por que o CI falhou",
    "No desktop, o botão de enviar sumiu, conserta",
    "Don't forget to bump the version",
  ])
    assert.equal(quoted(said), null, said);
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
    recent: [{ title: " Guard  the request ", projectPath: "/p", at: 7 }, { title: "No time" }],
  });
  assert.deepEqual(
    ideas.held.map((entry) => entry.id),
    ["a"],
  );
  assert.deepEqual(ideas.recent, [{ title: "Guard the request", projectPath: "/p", at: 7 }]);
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

test("the same idea matches without case, accents or punctuation, in its own Project only", () => {
  const idea = (title, projectPath = "/p") => ({ title, projectPath });
  assert.equal(sameIdea(idea("Fix the sign-in race"), idea("fix the sign in race")), true);
  assert.equal(sameIdea(idea("Add a smoke test"), idea("Add a unit test")), false);
  assert.equal(sameIdea(idea("Add a smoke test"), idea("Add a smoke test", "/q")), false);
});

test("Angelo takes a source's ideas only while it and that source's setting are on", () => {
  const settings = (patch) => normalizeOrchestratorSettings({ enabled: true, ...patch });
  assert.equal(takesIdeas(settings({ ideasFollowUps: true }), "follow-up"), true);
  assert.equal(takesIdeas(settings({}), "follow-up"), false);
  assert.equal(takesIdeas(settings({ enabled: false, ideasFollowUps: true }), "follow-up"), false);
});
