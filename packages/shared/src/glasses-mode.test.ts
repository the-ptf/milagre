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
  spokenGlassesPromptSummary,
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

test("spoken summaries stay short and in Portuguese", () => {
  const line = spokenGlassesPromptSummary({ key: "a", kind: "question", title: "Pagamentos", text: "Qual gateway usamos?" });
  assert.match(line, /Pagamentos pergunta:/);
  assert.equal(
    spokenGlassesStatusSummary({ running: 2, waiting: 1, runningDetail: "Revisar PR", waitingDetail: "Escolha o modelo" }),
    "2 tarefas estão rodando. Precisa de você: Escolha o modelo",
  );
});

test("confirmation state machine requires explicit sim after allow", () => {
  const prompt = { key: "x", kind: "approval" as const, title: "API", text: "curl exemplo.com" };
  let state = { step: "idle" as const };
  ({ state } = glassesDialogReduce(state, { type: "open", prompt }));
  const allowed = glassesDialogReduce(state, { type: "heard", text: "permitir" });
  assert.equal(allowed.state.step, "confirm");
  assert.deepEqual(allowed.effects, [{ type: "speak", line: spokenGlassesConfirmPrompt() }]);
  const denied = glassesDialogReduce(allowed.state, { type: "heard", text: "talvez" });
  assert.equal(denied.state.step, "confirm");
  const confirmed = glassesDialogReduce(allowed.state, { type: "heard", text: "sim" });
  assert.equal(confirmed.state.step, "idle");
  assert.deepEqual(confirmed.effects, [{ type: "approve", decision: "allow" }]);
});

test("misheard approval never confirms without sim", () => {
  const prompt = { key: "x", kind: "approval" as const, title: "API", text: "deploy" };
  let state = { step: "idle" as const };
  ({ state } = glassesDialogReduce(state, { type: "open", prompt }));
  const jump = glassesDialogReduce(state, { type: "heard", text: "sim" });
  assert.equal(
    jump.effects.some((effect) => effect.type === "approve"),
    false,
  );
});

test("question answers pass through on first reply", () => {
  const prompt = { key: "q", kind: "question" as const, title: "Chat", text: "Qual cor?" };
  let state = { step: "idle" as const };
  ({ state } = glassesDialogReduce(state, { type: "open", prompt }));
  const answered = glassesDialogReduce(state, { type: "heard", text: "azul" });
  assert.deepEqual(answered.effects, [{ type: "answer", text: "azul" }]);
});

test("matchGlassesOption finds the closest label", () => {
  assert.equal(matchGlassesOption("a primeira opção", ["Primeira opção", "Outra"]), "Primeira opção");
  assert.equal(matchGlassesOption("xyz", ["Alpha", "Beta"]), null);
});
