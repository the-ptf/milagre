import test from "node:test";
import assert from "node:assert/strict";
import {
  draftComputerMentions,
  draftSelection,
  droppedImageMentions,
  editShownPrompt,
  shownComputerMention,
  shownPrompt,
  shownSelection,
  isMentionOfFile,
  matchingMentionProjects,
  mentionedFile,
  mentionedFiles,
  mentionedProject,
  projectsNamed,
  menuSelection,
  stepMenuSelection,
} from "./prompt-mentions.mjs";
import { promptParts } from "./prompt-parts.mjs";

const titles: Record<number, string> = { 42: "Fix login", 7: "Ship\nit" };
const shown = (draft: string) => shownPrompt(promptParts(draft, { skills: [], files: () => false, chats: (id) => id in titles }), (id) => titles[id]);

test("a chat mention shows its title, not its id", () => {
  assert.equal(shown("ask @chat:42 about it").text, "ask @Fix login about it");
  assert.equal(shown("@chat:7.").text, "@Ship it.");
  assert.equal(shown("@chat:99 stays").text, "@chat:99 stays");
});

test("selections map between the draft and the shown text", () => {
  const { spans } = shown("ask @chat:42 now");
  assert.deepEqual(shownSelection(spans, { start: 13, end: 16 }), { start: 15, end: 18 });
  assert.deepEqual(draftSelection(spans, { start: 15, end: 18 }), { start: 13, end: 16 });
  assert.deepEqual(draftSelection(spans, { start: 8, end: 8 }), { start: 12, end: 12 });
  assert.deepEqual(draftSelection(spans, { start: 8, end: 15 }), { start: 4, end: 13 });
});

test("typing around a chat mention keeps the mention in the draft", () => {
  const draft = "ask @chat:42 now";
  const view = shown(draft);
  assert.deepEqual(editShownPrompt(draft, view, "ask @Fix login right now", { start: 15, end: 15 }), {
    value: "ask @chat:42 right now",
    caret: null,
  });
  assert.deepEqual(editShownPrompt(draft, view, "please ask @Fix login now", { start: 0, end: 0 }), {
    value: "please ask @chat:42 now",
    caret: null,
  });
});

test("deleting into a chat mention removes all of it", () => {
  const draft = "ask @chat:42 now";
  const view = shown(draft);
  assert.deepEqual(editShownPrompt(draft, view, "ask @Fix logi now", { start: 14, end: 14 }), { value: "ask  now", caret: 4 });
});

test("typing inside a chat mention lands after it", () => {
  const draft = "ask @chat:42 now";
  const view = shown(draft);
  assert.deepEqual(editShownPrompt(draft, view, "ask @Fixx login now", { start: 8, end: 8 }), { value: "ask @chat:42 x now", caret: 14 });
});

test("text typed against a chat mention gets a space so the mention survives", () => {
  const draft = "@chat:42";
  const view = shown(draft);
  assert.deepEqual(editShownPrompt(draft, view, "@Fix logins", { start: 10, end: 10 }), { value: "@chat:42 s", caret: 10 });
  assert.deepEqual(editShownPrompt(draft, view, "@Fix login.", { start: 10, end: 10 }), { value: "@chat:42.", caret: null });
  assert.deepEqual(editShownPrompt(draft, view, "x@Fix login", { start: 0, end: 0 }), { value: "x @chat:42", caret: 2 });
});

test("a computer mention shows its icon and name, and Backspace removes all of it", () => {
  const draft = 'on a computer @computer:"Victor XPro"';
  const parts = promptParts(draft, {
    skills: [],
    files: () => false,
    computers: draftComputerMentions(draft, [{ id: "x", name: "Victor XPro", online: true }]),
  });
  const view = shownPrompt(parts, () => undefined);
  assert.equal(view.text, `on a computer ${shownComputerMention("Victor XPro")}`);
  assert.equal(shownComputerMention("Victor XPro"), "\uFF20Victor XPro", "the chip font draws \uFF20 as the computer icon");
  const end = view.text.length - 1;
  assert.deepEqual(editShownPrompt(draft, view, view.text.slice(0, -1), { start: end, end }), { value: "on a computer ", caret: 14 });
  assert.deepEqual(editShownPrompt(draft, view, `${view.text}s`, { start: view.text.length + 1, end: view.text.length + 1 }), {
    value: `${draft} s`,
    caret: draft.length + 2,
  });
});

test("a draft without chat mentions passes edits through", () => {
  assert.deepEqual(editShownPrompt("hi", shown("hi"), "hi!", { start: 2, end: 2 }), { value: "hi!", caret: null });
});

const quoted = (draft: string) => shownPrompt(promptParts(draft, { skills: [], files: () => false, quotes: 1 }), () => undefined);

test("a quote shows as its chip label, not as bracketed text", () => {
  const view = quoted("[Quote #1] why?\n[Quote #2] unknown");
  assert.equal(view.text, "\u201cQuote #1 why?\n[Quote #2] unknown");
  assert.deepEqual(view.spans, [{ start: 0, end: 10, shownStart: 0, shownEnd: 9 }]);
  assert.deepEqual(draftSelection(view.spans, { start: 13, end: 13 }), { start: 14, end: 14 });
});

test("a quote stays whole while editing around it", () => {
  const draft = "[Quote #1]\nwhy";
  const view = quoted(draft);
  assert.deepEqual(editShownPrompt(draft, view, "\u201cQuote #\nwhy", { start: 9, end: 9 }), { value: "\nwhy", caret: 0 });
  assert.deepEqual(editShownPrompt(draft, view, "\u201cQuote #1\nwhy not", { start: 13, end: 13 }), { value: "[Quote #1]\nwhy not", caret: null });
});

const files = ["/repo/src/a.ts", "/repo/docs/my spec.md", "/elsewhere/note.txt"];

test("a mention matches the file under the root or by path suffix", () => {
  assert.equal(mentionedFile("src/a.ts", files, "/repo"), "/repo/src/a.ts");
  assert.equal(mentionedFile("note.txt", files, "/repo"), "/elsewhere/note.txt");
  assert.equal(mentionedFile("a.ts", files, "/repo/"), "/repo/src/a.ts");
  assert.equal(mentionedFile("src/b.ts", files, "/repo"), undefined);
  assert.equal(mentionedFile("", files, "/repo"), undefined);
});

test("mentionedFiles lists the attached files a prompt names inline", () => {
  assert.deepEqual([...mentionedFiles("fix @src/a.ts and @nope.ts", files, "/repo")], ["/repo/src/a.ts"]);
  assert.deepEqual([...mentionedFiles('read @"docs/my spec.md" now', files, "/repo")], ["/repo/docs/my spec.md"]);
  assert.equal(mentionedFiles("fix @src/a.ts", [], "/repo").size, 0);
  assert.equal(mentionedFiles("a stray @ and mail@src/a.ts", files, "/repo").size, 0);
});

test("the predicate follows the message's files only", () => {
  assert.equal(isMentionOfFile(files, "/repo")("src/a.ts"), true);
  assert.equal(isMentionOfFile([], "/repo")("src/a.ts"), false);
});

test("an absolute mention matches the same absolute file", () => {
  assert.equal(mentionedFile("/elsewhere/note.txt", files, "/repo"), "/elsewhere/note.txt");
  assert.deepEqual([...mentionedFiles("see @/elsewhere/note.txt", files, "/repo")], ["/elsewhere/note.txt"]);
  assert.equal(mentionedFile("/other/note.txt", files, "/repo"), undefined);
});

test("same-name files: the root match wins, an ambiguous suffix names nothing", () => {
  const twins = ["/repo/a/index.ts", "/repo/b/index.ts", "/repo/index.ts"];
  assert.equal(mentionedFile("index.ts", twins, "/repo"), "/repo/index.ts");
  assert.equal(mentionedFile("a/index.ts", twins, "/repo"), "/repo/a/index.ts");
  assert.equal(mentionedFile("index.ts", ["/repo/a/index.ts", "/repo/b/index.ts"], "/repo"), undefined);
  assert.equal(mentionedFiles("@index.ts", ["/repo/a/index.ts", "/repo/b/index.ts"], "/repo").size, 0);
});

test("Angelo's @ menu lists three Projects until you type, then those that hold the query, starting ones first", () => {
  const projects = ["rdfood", "milagre-ade", "lanuq-app", "happiergym", "lanuq-painel"].map((name) => ({ path: `/p/${name}`, name }));
  assert.deepEqual(
    matchingMentionProjects(projects, "").map((project) => project.name),
    ["happiergym", "lanuq-app", "lanuq-painel"],
  );
  assert.deepEqual(
    matchingMentionProjects(projects, "an").map((project) => project.name),
    ["lanuq-app", "lanuq-painel"],
  );
  assert.deepEqual(
    matchingMentionProjects(projects, "a").map((project) => project.name),
    ["happiergym", "lanuq-app", "lanuq-painel", "milagre-ade"],
  );
});

test("a prompt names a Project only when one known Project is mentioned", () => {
  const projects = [
    { path: "/p/milagre-ade", name: "milagre-ade" },
    { path: "/p/happiergym", name: "happiergym" },
  ];
  assert.equal(mentionedProject("fix it in @project:Milagre-Ade please", projects)?.path, "/p/milagre-ade");
  assert.equal(mentionedProject("@project:milagre-ade and @project:milagre-ade again", projects)?.path, "/p/milagre-ade");
  assert.equal(mentionedProject("@project:milagre-ade or @project:happiergym", projects), null);
  assert.equal(mentionedProject("@project:unknown", projects), null);
  assert.equal(mentionedProject("milagre-ade without a mention", projects), null);
});

test("a Project mention picked from the menu carries its path, so two Projects with one name stay apart; a typed shared name names none", () => {
  const projects = [
    { path: "/work/app", name: "app" },
    { path: "/home/app", name: "app" },
    { path: "/p/milagre-ade", name: "milagre-ade" },
  ];
  assert.equal(mentionedProject('fix it in @project:"/home/app"', projects)?.path, "/home/app");
  assert.equal(mentionedProject("fix it in @project:/work/app", projects)?.path, "/work/app");
  assert.equal(mentionedProject("fix it in @project:app", projects), null, "a name two Projects share is too ambiguous to route on");
  assert.equal(mentionedProject("@project:app and @project:milagre-ade", projects), null);
  assert.deepEqual(
    projectsNamed("app", projects).map((project) => project.path),
    ["/work/app", "/home/app"],
  );
  const parts = promptParts("in @project:/home/app now", { skills: [], files: () => false, projects: (name) => projectsNamed(name, projects).length > 0 });
  assert.equal(shownPrompt(parts, () => undefined).text, "in \uFE6Bapp now", "the field reads the folder icon and name, not the path");
});

test("arrow keys move the menu selection and wrap at both ends", () => {
  const rows = [{ key: "a" }, { key: "b" }, { key: "c" }];
  assert.equal(stepMenuSelection(rows, null, 1), "b");
  assert.equal(stepMenuSelection(rows, "c", 1), "a");
  assert.equal(stepMenuSelection(rows, null, -1), "c");
  assert.equal(stepMenuSelection(rows, "gone", 1), "b", "a selection whose row left steps from the first row");
  assert.equal(stepMenuSelection([], "a", 1), null);
});

test("the menu keeps the row the user chose, wherever new results put it", () => {
  assert.equal(menuSelection([{ key: "a" }, { key: "b" }], "b"), 1);
  assert.equal(menuSelection([{ key: "file" }, { key: "a" }, { key: "b" }], "b"), 2, "a file arriving above keeps the chosen row");
  assert.equal(menuSelection([{ key: "a" }], "b"), 0, "a row that left falls back to the first");
  assert.equal(menuSelection([], "a"), 0);
});

test("droppedImageMentions names the photos whose chips an edit removed and renumbers the rest", () => {
  assert.deepEqual(droppedImageMentions("a [Image #1] b [Image #2] c [Image #3]", "a b [Image #2] c [Image #3]", 3), {
    removed: [1],
    text: "a b [Image #1] c [Image #2]",
  });
  assert.deepEqual(droppedImageMentions("[Image #1] [Image #2] x", "x", 2), { removed: [2, 1], text: "x" });
  assert.deepEqual(droppedImageMentions("[Image #1] x", "[Image #1] [Image #2] x", 2), { removed: [], text: "[Image #1] [Image #2] x" });
  assert.deepEqual(droppedImageMentions("see [Image #1] ", "see [Image #2] ", 2), { removed: [1], text: "see [Image #1] " });
});
