import assert from "node:assert/strict";
import test from "node:test";
import { clearResolvedQuestionSelections, questionSelection, saveQuestionSelection } from "@milagre/shared/question-composer";
import type { AgentQuestion } from "../model";
import {
  advancesOnPick,
  answerSummary,
  draftAnswers,
  draftImages,
  setAnswerImages,
  withDictation,
  nextTab,
  pickOption,
  chooseOther,
  primaryAction,
  primaryEnabled,
  questionAnswered,
  questionSelectionKey,
  sendsOnPick,
  tabLabel,
  typeAnswer,
} from "./question-answers.ts";
import type { QuestionDrafts } from "./question-answers.ts";

const color: AgentQuestion = {
  id: "color",
  header: "Color",
  question: "Which color?",
  options: [{ label: "Red" }, { label: "Green" }, { label: "Blue" }],
  multiSelect: false,
  allowOther: true,
  secret: false,
};
const fruits: AgentQuestion = {
  id: "fruits",
  header: "Fruit",
  question: "Which fruits?",
  options: [{ label: "Apple" }, { label: "Banana" }, { label: "Cherry" }],
  multiSelect: true,
  allowOther: true,
  secret: false,
};
const strict: AgentQuestion = { ...color, id: "strict", allowOther: false };

test("a recovery snapshot clears only resolved requests on the recovered computer", () => {
  const local = questionSelectionKey("/p#1", "q");
  const remote = questionSelectionKey("studio|/p#1", "q");
  const resolved = questionSelectionKey("studio|/p#1", "old");
  const choice = { picked: { color: ["Blue"] }, page: 1 };
  for (const key of [local, remote, resolved]) saveQuestionSelection(key, choice);
  clearResolvedQuestionSelections("studio", {
    "studio|/p#1": { model: "m", text: "", steps: [], approvals: [], questions: [{ requestId: "q", questions: [color] }], answered: {} },
  });
  assert.equal(questionSelection(resolved), undefined);
  assert.deepEqual(questionSelection(remote), choice);
  assert.deepEqual(questionSelection(local), choice);
  for (const key of [local, remote]) saveQuestionSelection(key, null);
});

test("a single-choice question keeps one option, and a typed answer replaces it", () => {
  let drafts: QuestionDrafts = {};
  drafts = pickOption(drafts, color, "Red");
  drafts = pickOption(drafts, color, "Green");
  assert.deepEqual(drafts.color, { picked: ["Green"], typed: "", other: false });
  drafts = typeAnswer(drafts, color, "Purple");
  assert.deepEqual(drafts.color, { picked: [], typed: "Purple", other: true });
  assert.deepEqual(draftAnswers([color], drafts), { color: ["Purple"] });
  // Picking an option moves the choice but keeps the text, so choosing Other again brings it back.
  drafts = pickOption(drafts, color, "Blue");
  assert.deepEqual(drafts.color, { picked: ["Blue"], typed: "Purple", other: false });
  assert.deepEqual(draftAnswers([color], drafts), { color: ["Blue"] });
  assert.deepEqual(typeAnswer(drafts, color, "   ").color, { picked: ["Blue"], typed: "   ", other: false });
  drafts = chooseOther(drafts, color);
  assert.deepEqual(drafts.color, { picked: [], typed: "Purple", other: true });
  assert.deepEqual(draftAnswers([color], drafts), { color: ["Purple"] });
});

test("a multi-select question toggles options and adds a typed answer", () => {
  let drafts: QuestionDrafts = {};
  for (const label of ["Cherry", "Apple", "Banana", "Banana"]) drafts = pickOption(drafts, fruits, label);
  drafts = typeAnswer(drafts, fruits, " Mango ");
  assert.deepEqual(drafts.fruits, { picked: ["Cherry", "Apple"], typed: " Mango ", other: true });
  assert.deepEqual(draftAnswers([fruits], drafts), { fruits: ["Apple", "Cherry", "Mango"] });
  // Its Other box toggles like an option; unticked, the text stays but isn't sent.
  drafts = chooseOther(drafts, fruits);
  assert.deepEqual(draftAnswers([fruits], drafts), { fruits: ["Apple", "Cherry"] });
  assert.equal(drafts.fruits?.typed, " Mango ");
});

test("answers are ready only once every question has one", () => {
  const drafts = pickOption({}, color, "Red");
  assert.equal(draftAnswers([color, fruits], drafts), null);
  assert.deepEqual(draftAnswers([color, fruits], typeAnswer(drafts, fruits, "Kiwi")), { color: ["Red"], fruits: ["Kiwi"] });
  assert.equal(draftAnswers([color], typeAnswer({}, color, "  ")), null);
  assert.equal(draftAnswers([strict], typeAnswer({}, strict, "Purple")), null);
  assert.deepEqual(draftAnswers([strict], pickOption({}, strict, "Red")), { strict: ["Red"] });
});

test("only a lone single-choice question sends on the first pick", () => {
  assert.equal(sendsOnPick([color]), true);
  assert.equal(sendsOnPick([fruits]), false);
  assert.equal(sendsOnPick([color, strict]), false);
  assert.equal(sendsOnPick([]), false);
});

test("with several questions, a single-choice pick moves on except on the last question", () => {
  assert.equal(advancesOnPick([color, strict], 0), true);
  assert.equal(advancesOnPick([color, strict], 1), false);
  assert.equal(advancesOnPick([fruits, color], 0), false);
  assert.equal(advancesOnPick([color, fruits, strict], 1), false);
  assert.equal(advancesOnPick([color], 0), false);
});

test("a question is answered once it has a pick, or a typed answer where one is allowed", () => {
  assert.equal(questionAnswered(color, {}), false);
  assert.equal(questionAnswered(color, pickOption({}, color, "Red")), true);
  assert.equal(questionAnswered(color, typeAnswer({}, color, " x ")), true);
  assert.equal(questionAnswered(strict, typeAnswer({}, strict, "x")), false);
});

test("an untouched question is not answered, whatever its kind, until it is picked or typed in", () => {
  assert.equal(questionAnswered(fruits, {}), false);
  assert.equal(questionAnswered(color, { color: { picked: [], typed: "" } }), false);
  assert.equal(questionAnswered(fruits, { fruits: { picked: [], typed: "   " } }), false);
  // Another question's answer never counts.
  assert.equal(questionAnswered(fruits, pickOption({}, color, "Red")), false);
  assert.equal(questionAnswered(fruits, pickOption({}, fruits, "Apple")), true);
  assert.equal(questionAnswered(fruits, typeAnswer({}, fruits, "Kiwi")), true);
  // Unpicking the only option leaves it unanswered again.
  assert.equal(questionAnswered(fruits, pickOption(pickOption({}, fruits, "Apple"), fruits, "Apple")), false);
});

test("tabs are named by the question's header, or by position", () => {
  assert.equal(tabLabel(color, 0), "Color");
  assert.equal(tabLabel({ ...color, header: "  " }, 1), "Question 2");
});

test("the primary button is Next until the last question, then Send answers", () => {
  const questions = [color, fruits, strict];
  assert.equal(primaryAction(questions, 0), "next");
  assert.equal(primaryAction(questions, 1), "next");
  assert.equal(primaryAction(questions, 2), "send");
  assert.equal(primaryAction([color], 0), "send");
  const drafts = pickOption({}, fruits, "Apple");
  assert.equal(primaryEnabled(questions, drafts, 0), false);
  assert.equal(primaryEnabled(questions, drafts, 1), true);
  // Send needs every question answered, not just the active one.
  assert.equal(primaryEnabled(questions, pickOption(drafts, strict, "Red"), 2), false);
  assert.equal(primaryEnabled(questions, pickOption(pickOption(drafts, strict, "Red"), color, "Blue"), 2), true);
});

test("Next moves on by one and stays on the last question", () => {
  assert.equal(nextTab(3, 0), 1);
  assert.equal(nextTab(3, 2), 2);
});

test("the chat shows the answers: one question's picks alone, several after their tab labels, a secret masked", () => {
  assert.equal(answerSummary([fruits], { fruits: ["Apple", "Mango"] }), "Apple, Mango");
  assert.equal(answerSummary([color, { ...fruits, header: "" }], { color: ["Red"], fruits: ["Banana"] }), "Color: Red\nQuestion 2: Banana");
  const token: AgentQuestion = { ...color, id: "token", header: "Token", secret: true };
  assert.equal(answerSummary([token], { token: ["hunter2"] }), "••••••");
  assert.equal(answerSummary([token], { token: ["Green"] }), "Green");
});

test("empty and missing active questions cannot send an answer", () => {
  assert.equal(primaryEnabled([], {}, 0), false);
  assert.equal(primaryEnabled([color], {}, 2), false);
  assert.equal(answerSummary([], {}), "");
});

test("images alone answer a question, survive a pick or typing, and the summary counts them", () => {
  const image = { id: "i1", name: "shot.png", dataUrl: "data:image/png;base64,AA==" };
  let drafts = setAnswerImages({}, color, [image]);
  assert.deepEqual(draftAnswers([color], drafts), { color: [] });
  assert.deepEqual(draftImages([color], drafts), { color: [image] });
  drafts = pickOption(drafts, color, "Red");
  drafts = typeAnswer(drafts, color, "teal");
  assert.deepEqual(draftImages([color], drafts), { color: [image] });
  assert.equal(answerSummary([color], { color: ["teal"] }, { color: [image] }), "teal, 1 image");
  assert.equal(draftImages([color], {}), undefined);
});

test("dictated words go after the typed answer, a space between them", () => {
  assert.equal(withDictation("", " teal "), "teal");
  assert.equal(withDictation("Red", "and teal"), "Red and teal");
  assert.equal(withDictation("Red ", "and teal"), "Red and teal");
  assert.equal(withDictation("Red", "  "), "Red");
});
