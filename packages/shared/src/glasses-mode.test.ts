import assert from "node:assert/strict";
import test from "node:test";
import {
  glassesDialogReduce,
  isGlassesAffirmative,
  isGlassesNegative,
  isGlassesStatusQuery,
  matchGlassesOption,
  normalizeGlassesSpeech,
  parseGlassesApprovalIntent,
  spokenGlassesConfirmPrompt,
  spokenGlassesListening,
  spokenGlassesPromptSummary,
  spokenGlassesProblem,
  spokenGlassesStatusSummary,
} from "./glasses-mode.ts";

test("normalizeGlassesSpeech strips accents and punctuation", () => {
  assert.equal(normalizeGlassesSpeech("  Confirma?  "), "confirma");
  assert.equal(normalizeGlassesSpeech("Não, obrigado."), "nao obrigado");
});

test("status queries in Portuguese and English", () => {
  assert.equal(isGlassesStatusQuery("O que o Milagre está fazendo?"), true);
  assert.equal(isGlassesStatusQuery("what is running"), true);
  assert.equal(isGlassesStatusQuery("cria um PR"), false);
});

test("affirmative and negative replies", () => {
  assert.equal(isGlassesAffirmative("sim por favor"), true);
  assert.equal(isGlassesAffirmative("não, sim"), false);
  assert.equal(isGlassesNegative("não vale"), true);
});

test("approval intent parsing", () => {
  assert.equal(parseGlassesApprovalIntent("pode mandar"), "allow");
  assert.equal(parseGlassesApprovalIntent("negar"), "deny");
  assert.equal(parseGlassesApprovalIntent("talvez"), null);
});

test("spoken summaries in Portuguese when the call language is Portuguese", () => {
  const line = spokenGlassesPromptSummary({ key: "a", kind: "question", title: "Pagamentos", text: "Qual gateway usamos?" }, "pt");
  assert.equal(line, "Pagamentos pergunta: Qual gateway usamos?");
  assert.equal(
    spokenGlassesStatusSummary({ running: 2, waiting: 1, runningDetail: "Revisar PR", waitingDetail: "Escolha o modelo" }, "pt"),
    "2 tarefas estão rodando. Precisa de você: Escolha o modelo",
  );
  assert.equal(spokenGlassesListening("pt"), "Pode falar.");
  assert.equal(spokenGlassesProblem("not-heard", "pt"), "Não ouvi nada.");
});

test("spoken summaries in English when the call language is English", () => {
  assert.equal(
    spokenGlassesPromptSummary({ key: "a", kind: "approval", title: "Payments", text: "Run npm test" }, "en"),
    "Payments needs permission: Run npm test",
  );
  assert.equal(spokenGlassesStatusSummary({ running: 0, waiting: 0 }, "en"), "Nothing is running right now. Nothing is waiting on you");
  assert.equal(spokenGlassesStatusSummary({ running: 1, waiting: 3, runningDetail: "Review PR" }, "en"), "One task running: Review PR. 3 things need you");
  assert.equal(spokenGlassesListening("en"), "Go ahead.");
  assert.equal(spokenGlassesConfirmPrompt("en"), "Confirm? Say yes to send or no to cancel.");
  assert.equal(spokenGlassesProblem("no-answer", "en"), "No answer yet. It will be in the chat.");
});

test("long spoken summaries are cut to fit", () => {
  const line = spokenGlassesPromptSummary({ key: "a", kind: "question", title: "Chat", text: "word ".repeat(80) }, "en");
  assert.ok(line.length <= 160, `${line.length} characters`);
  assert.ok(line.endsWith("…"));
});

test("confirmation state machine requires explicit sim after allow", () => {
  const prompt = { key: "x", kind: "approval" as const, title: "API", text: "curl exemplo.com" };
  let state = { step: "idle" as const };
  ({ state } = glassesDialogReduce(state, { type: "open", prompt }, "pt"));
  const allowed = glassesDialogReduce(state, { type: "heard", text: "permitir" }, "pt");
  assert.equal(allowed.state.step, "confirm");
  assert.deepEqual(allowed.effects, [{ type: "speak", line: spokenGlassesConfirmPrompt("pt") }]);
  const denied = glassesDialogReduce(allowed.state, { type: "heard", text: "talvez" }, "pt");
  assert.equal(denied.state.step, "confirm");
  const confirmed = glassesDialogReduce(allowed.state, { type: "heard", text: "sim" }, "pt");
  assert.equal(confirmed.state.step, "idle");
  assert.deepEqual(confirmed.effects, [{ type: "approve", decision: "allow" }]);
});

test("misheard approval never confirms without sim", () => {
  const prompt = { key: "x", kind: "approval" as const, title: "API", text: "deploy" };
  let state = { step: "idle" as const };
  ({ state } = glassesDialogReduce(state, { type: "open", prompt }, "pt"));
  const jump = glassesDialogReduce(state, { type: "heard", text: "sim" }, "pt");
  assert.equal(
    jump.effects.some((effect) => effect.type === "approve"),
    false,
  );
});

test("question answers pass through on first reply", () => {
  const prompt = { key: "q", kind: "question" as const, title: "Chat", text: "Qual cor?" };
  let state = { step: "idle" as const };
  ({ state } = glassesDialogReduce(state, { type: "open", prompt }, "pt"));
  const answered = glassesDialogReduce(state, { type: "heard", text: "azul" }, "pt");
  assert.deepEqual(answered.effects, [{ type: "answer", text: "azul" }]);
});

test("the confirmation prompt follows the call language", () => {
  const prompt = { key: "x", kind: "approval" as const, title: "API", text: "deploy" };
  const opened = glassesDialogReduce({ step: "idle" }, { type: "open", prompt }, "en");
  assert.deepEqual(glassesDialogReduce(opened.state, { type: "heard", text: "allow" }, "en").effects, [
    { type: "speak", line: "Confirm? Say yes to send or no to cancel." },
  ]);
  assert.deepEqual(glassesDialogReduce(opened.state, { type: "heard", text: "maybe" }, "en").effects, [
    { type: "speak", line: "I didn't catch that. Say allow or deny." },
  ]);
});

test("matchGlassesOption finds the closest label", () => {
  assert.equal(matchGlassesOption("a primeira opção", ["Primeira opção", "Outra"]), "Primeira opção");
  assert.equal(matchGlassesOption("xyz", ["Alpha", "Beta"]), null);
});
