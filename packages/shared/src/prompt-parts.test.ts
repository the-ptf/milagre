import test from "node:test";
import assert from "node:assert/strict";
import {
  chatMentionTokens,
  mentionsBrowser,
  matchesParadiseMention,
  mentionsOrchestrator,
  computerMentionTokens,
  formatComputerMention,
  formatProjectMention,
  projectMentionTokens,
  formatChatMention,
  promptParts,
  sentPromptParts,
  promptImageBlocks,
  formatFileMention,
  formatImageMention,
  imageLabel,
  onlyImageMentions,
  promptTitle,
  composerQuote,
  quoteKeys,
  quoteMarkdown,
  quoteSource,
  quotedMessage,
  quotedDraft,
  quoteSegments,
  formatQuoteMention,
  skillLabel,
  splitQuotes,
} from "./prompt-parts.mjs";
import {
  draftComputerMentions,
  editImageMentions,
  mentionedImages,
  mentionedQuotes,
  remapImageMentions,
  shiftImageMentions,
  shiftQuoteMentions,
} from "./prompt-mentions.mjs";

test("splits skills, files and images out of prose and keeps the text verbatim", () => {
  const prompt = "Use /frontend-design to fix @src/surface.test.ts like [Image #1] and [Image #2] now";
  const parts = promptParts(prompt, { skills: ["frontend-design"], files: (path) => path === "src/surface.test.ts", images: 2 });
  assert.deepEqual(
    parts.map((part) => part.kind),
    ["text", "skill", "text", "file", "text", "image", "text", "image", "text"],
  );
  const file = parts[3];
  assert.equal(file.kind === "file" && file.path, "src/surface.test.ts");
  const img1 = parts[5];
  assert.equal(img1.kind === "image" && img1.index, 1);
  const img2 = parts[7];
  assert.equal(img2.kind === "image" && img2.index, 2);
  assert.equal(parts.map((part) => part.text).join(""), prompt);
});

test("out-of-range or code-fenced [Image #N] tokens stay plain text", () => {
  const prompt = "See `[Image #1]` and [Image #3] while [Image #2] is attached";
  const parts = promptParts(prompt, { skills: [], files: () => false, images: 2 });
  assert.deepEqual(
    parts.map((part) => (part.kind === "image" ? `image:${part.index}` : part.text)),
    ["See `[Image #1]` and [Image #3] while ", "image:2", " is attached"],
  );
});

test("promptImageBlocks interleaves text and images in reading order and appends unreferenced images", () => {
  const images = ["img-1", "img-2", "img-3"];
  const prompt = "[Image #1] first, then [Image #3] after";
  const blocks = promptImageBlocks(prompt, images);
  assert.deepEqual(blocks, [
    { type: "image", index: 1, image: "img-1" },
    { type: "text", text: " first, then " },
    { type: "image", index: 3, image: "img-3" },
    { type: "text", text: " after" },
    { type: "image", index: 2, image: "img-2" },
  ]);
});

test("promptImageBlocks falls back to text followed by all images when none are referenced inline", () => {
  const blocks = promptImageBlocks("Compare these two screenshots", ["a", "b"]);
  assert.deepEqual(blocks, [
    { type: "text", text: "Compare these two screenshots" },
    { type: "image", index: 1, image: "a" },
    { type: "image", index: 2, image: "b" },
  ]);
});

test("mentionedImages and shiftImageMentions track and renumber inline image tokens", () => {
  const prompt = "[Image #1] before [Image #2] and `[Image #2]` then [Image #3]";
  assert.deepEqual([...mentionedImages(prompt, 3)], [1, 2, 3]);
  assert.equal(shiftImageMentions(prompt, 2), "[Image #1] before and `[Image #2]` then [Image #2]");
  assert.equal(formatImageMention(1), "[Image #1]");
  assert.equal(imageLabel(1), "Image #1");
});

test("quoted paths keep spaces and trailing punctuation stays text", () => {
  const prompt = 'see @"my app/a b.ts".';
  const parts = promptParts(prompt, { skills: [], files: () => true });
  const file = parts.find((part) => part.kind === "file");
  assert.equal(file?.kind === "file" && file.path, "my app/a b.ts");
  assert.equal(parts.at(-1)?.text, ".");
  assert.equal(parts.map((part) => part.text).join(""), prompt);
});

test("merging drafts remaps image references without changing code or unknown indices", () => {
  assert.equal(remapImageMentions("[Image #1] and [Image #2], `[Image #1]`, [Image #3]", [2, 1]), "[Image #2] and [Image #1], `[Image #1]`, [Image #3]");
});

test("native edits remove whole image chips and preserve the surrounding draft", () => {
  const draft = "see [Image #1] next";
  assert.deepEqual(editImageMentions(draft, "see [Image #1 next", 1), { value: "see  next", caret: 4 });
  assert.deepEqual(editImageMentions(draft, "see Image #1] next", 1), { value: "see  next", caret: 4 });
  assert.deepEqual(editImageMentions(draft, "see [Inew1] next", 1), { value: "see new next", caret: 7 });
  assert.deepEqual(editImageMentions(draft, "see [Image X#1] next", 1), { value: "see [Image #1]X next", caret: 15 });
  assert.deepEqual(editImageMentions(draft, "see [Image #1] next!", 1), { value: "see [Image #1] next!", caret: null });
  assert.deepEqual(editImageMentions("`[Image #1]`", "`[Image #1`", 1), { value: "`[Image #1`", caret: null });
  assert.deepEqual(editImageMentions("[Image #1] [Image #2]", "[Image #2]", 2, { start: 0, end: 11 }), { value: "[Image #2]", caret: null });
});

test("mid-word @ and unknown files never parse", () => {
  assert.ok(promptParts("email me@host.com and @team", { skills: [], files: () => true }).every((part) => part.kind === "text" || part.text === "@team"));
  assert.ok(promptParts("email me@host.com and @team", { skills: [], files: (path) => path !== "team" }).every((part) => part.kind === "text"));
});

test("code spans are text", () => {
  const parts = promptParts("`@src/a.ts`", { skills: [], files: () => true });
  assert.ok(parts.every((part) => part.kind === "text"));
});

test("formatFileMention quotes paths with spaces", () => {
  assert.equal(formatFileMention("a b.ts"), '@"a b.ts"');
  assert.equal(formatFileMention("a.ts"), "@a.ts");
});

test("the Paradise row matches @paradise and a file named paradise still has a quoted mention", () => {
  for (const query of ["", "par", "PARADISE", "Paradise", "Paradis"]) assert.ok(matchesParadiseMention(query));
  for (const query of ['"paradise', "paradise.ts", "canvas"]) assert.equal(matchesParadiseMention(query), false);
  const options = { skills: [], files: (path: string) => path === "paradise" };
  assert.deepEqual(promptParts("@paradise", options), [{ kind: "text", text: "@paradise" }]);
  assert.deepEqual(promptParts(formatFileMention("paradise"), options), [{ kind: "file", text: '@"paradise"', path: "paradise" }]);
});

test("skillLabel title-cases the slug", () => {
  assert.equal(skillLabel("frontend-design"), "Frontend Design");
  assert.equal(skillLabel("plugin:review-code"), "Review Code");
});

test("onlyImageMentions is true only when the prompt is just its attached images", () => {
  assert.equal(onlyImageMentions("[Image #1]", 1), true);
  assert.equal(onlyImageMentions(" [Image #1]\n[Image #2] ", 2), true);
  assert.equal(onlyImageMentions("[Image #1] look at this", 1), false);
  assert.equal(onlyImageMentions("[Image #2]", 1), false);
  assert.equal(onlyImageMentions("[Image #1]", 0), false);
  assert.equal(onlyImageMentions("", 1), false);
});

test("promptTitle drops attached image tokens and names an image-only line", () => {
  assert.equal(promptTitle("[Image #1]", 1), "Image");
  assert.equal(promptTitle("[Image #1] [Image #2]", 2), "2 images");
  assert.equal(promptTitle("[Image #1] [Image #1]", 2), "Image");
  assert.equal(promptTitle("look at [Image #1]  please", 1), "look at please");
  assert.equal(promptTitle("[Image #2] only", 1), "[Image #2] only");
  assert.equal(promptTitle("[Image #2]", 1), "[Image #2]");
  assert.equal(promptTitle("[Image #4]"), "Image");
  assert.equal(promptTitle("Fix the login", 0), "Fix the login");
  assert.equal(promptTitle("", 1), "");
});

test("Chat mentions preserve text, take precedence over files, and use complete safe tokens in prose", () => {
  const prompt =
    "Read @chat:12, then @chat:12 and @chat:7. `@chat:8` " +
    "\n```\n@chat:9\n```\n" +
    "@chat:0 @chat:01 @chat:9007199254740992 @chat:12/foo @chat:12-other @chat:12.5";
  assert.deepEqual(
    chatMentionTokens(prompt).map((token) => token.id),
    [12, 12, 7],
  );
  const parts = promptParts(prompt, { skills: [], files: () => false, chats: (id) => id === 12 });
  assert.deepEqual(
    parts.filter((part) => part.kind === "chat").map((part) => part.id),
    [12, 12],
  );
  assert.equal(parts.map((part) => part.text).join(""), prompt);
  assert.equal(formatChatMention(12), "@chat:12");
  assert.deepEqual(promptParts("@chat:12", { skills: [], files: () => true }), [{ kind: "text", text: "@chat:12" }]);
  assert.deepEqual(promptParts('@"chat:12"', { skills: [], files: () => true, chats: () => true }), [{ kind: "file", text: '@"chat:12"', path: "chat:12" }]);
  assert.equal(formatFileMention("chat:12"), '@"chat:12"');
});

test("Chat scanner shields complete filenames and quoted paths even when a Chat id exists", () => {
  for (const token of ["@chat:12.txt", "@chat:12.5", "@chat:12-other", '@"notes @chat:12 plan.txt"']) {
    assert.deepEqual(chatMentionTokens(token), []);
    const parts = promptParts(token, { skills: [], files: () => true, chats: () => true });
    assert.equal(parts[0]?.kind, "file");
    assert.equal(parts.map((part) => part.text).join(""), token);
  }
  for (const path of ["chat:12", "chat:12!", "chat:12."]) {
    assert.equal(formatFileMention(path), `@"${path}"`);
    assert.deepEqual(chatMentionTokens(formatFileMention(path)), []);
  }
  assert.deepEqual(
    chatMentionTokens("See @chat:12). Then @chat:5!").map((token) => token.id),
    [12, 5],
  );
});

test("computer mentions: plain and quoted names, trailing punctuation, never code or a file", () => {
  const prompt = 'Run it on @computer:Santo, and @computer:"Victor MacBook". `@computer:Code` @computer:';
  assert.deepEqual(
    computerMentionTokens(prompt).map((token) => [token.name, prompt.slice(token.start, token.end)]),
    [
      ["Santo", "@computer:Santo"],
      ["Victor MacBook", '@computer:"Victor MacBook"'],
    ],
  );
  const parts = promptParts(prompt, { skills: [], files: () => true, computers: (name) => name === "Santo" });
  assert.deepEqual(
    parts.filter((part) => part.kind !== "text"),
    [{ kind: "computer", text: "@computer:Santo", name: "Santo" }],
  );
  assert.equal(parts.map((part) => part.text).join(""), prompt);
  assert.equal(formatComputerMention("Santo"), "@computer:Santo");
  assert.equal(formatComputerMention('Victor "Big" MacBook'), '@computer:"Victor Big MacBook"');
  // A file whose name starts with computer: is quoted, so it never reads as a computer.
  assert.equal(formatFileMention("computer:notes"), '@"computer:notes"');
});

test("a sent prompt or typed answer shows every computer and Project mention as a chip, even one not paired here", () => {
  const answer = 'Send to my @computer:Arketa computer, in @project:"Lanuq App"';
  const parts = sentPromptParts(answer, { skills: [], files: () => false });
  assert.deepEqual(
    parts.filter((part) => part.kind !== "text").map((part) => [part.kind, part.text]),
    [
      ["computer", "@computer:Arketa"],
      ["project", '@project:"Lanuq App"'],
    ],
  );
  assert.equal(parts.map((part) => part.text).join(""), answer);
});

test("a draft shows a computer mention this viewer can't resolve as a chip once something follows it, as it reads after sending", () => {
  const known = [{ name: "Santo" }];
  const computerChips = (draft: string) =>
    promptParts(draft, { skills: [], files: () => false, computers: draftComputerMentions(draft, known) })
      .filter((part) => part.kind === "computer")
      .map((part) => part.text);
  assert.deepEqual(computerChips("Send to my @computer:Arketa computer"), ["@computer:Arketa"]);
  assert.deepEqual(computerChips("Send to my @computer:Arketa"), [], "the name being typed at the end stays text");
  assert.deepEqual(computerChips("Send to my @computer:Arketa."), ["@computer:Arketa"]);
  assert.deepEqual(computerChips('Send to my @computer:"Victor XPro"'), ['@computer:"Victor XPro"'], "a closing quote ends the name");
  assert.deepEqual(computerChips('Send to my @computer:"Victor XP'), [], "an open quote is still being typed");
  assert.deepEqual(computerChips("Run it on @computer:Santo"), ["@computer:Santo"], "a known computer is a chip at once");
  const answer = "Send to my @computer:Arketa computer";
  assert.deepEqual(
    computerChips(answer),
    sentPromptParts(answer, { skills: [], files: () => false })
      .filter((part) => part.kind === "computer")
      .map((part) => part.text),
  );
});

test("Project mentions read like computer mentions and stay apart from them and from files", () => {
  const prompt = 'Fix it in @project:milagre-ade on @computer:Studio, then @project:"Lanuq App". @project:nope';
  assert.deepEqual(
    projectMentionTokens(prompt).map((token) => [token.name, prompt.slice(token.start, token.end)]),
    [
      ["milagre-ade", "@project:milagre-ade"],
      ["Lanuq App", '@project:"Lanuq App"'],
      ["nope", "@project:nope"],
    ],
  );
  const parts = promptParts(prompt, {
    skills: [],
    files: () => true,
    computers: (name) => name === "Studio",
    projects: (name) => name === "milagre-ade" || name === "Lanuq App",
  });
  assert.deepEqual(
    parts.filter((part) => part.kind !== "text").map((part) => [part.kind, part.text]),
    [
      ["project", "@project:milagre-ade"],
      ["computer", "@computer:Studio"],
      ["project", '@project:"Lanuq App"'],
    ],
  );
  assert.equal(parts.map((part) => part.text).join(""), prompt);
  assert.equal(formatProjectMention("Lanuq App"), '@project:"Lanuq App"');
  assert.equal(formatFileMention("project:notes"), '@"project:notes"');
});

test("a quote is a blockquote on every line, with bare marks on blank lines", () => {
  assert.equal(quoteMarkdown("Name: Nora\r\nURL  \n"), "> Name: Nora\n> URL");
  assert.equal(quoteMarkdown("\na\n\n  b"), "> a\n>\n>   b");
  assert.equal(quoteMarkdown("  \n"), "");
});

test("quotes go out a blank line apart from the text, and a quote-only message has no trailing text", () => {
  assert.equal(quotedMessage([], "as typed  "), "as typed  ");
  assert.equal(quotedMessage(["one", "two\n\nlines"], "[Quote #1] [Quote #2] Why?"), "> one\n\n> two\n>\n> lines\n\nWhy?");
  assert.equal(quotedMessage([{ id: "q", text: "only" }], "[Quote #1]  "), "> only");
  assert.equal(quotedMessage(["  "], "text"), "text");
});

test("a quote whose token was deleted stays out of the message until an undo brings the token back", () => {
  assert.equal(quotedMessage(["kept", "deleted"], "[Quote #1] why?"), "> kept\n\nwhy?");
  assert.equal(quotedMessage(["kept", "deleted"], "why?"), "why?");
  assert.equal(quotedMessage(["kept", "deleted"], "[Quote #1] why?\n[Quote #2] and this"), "> kept\n\nwhy?\n\n> deleted\n\nand this");
});

test("each quote token becomes its blockquote in place, so the comment after it stays with it", () => {
  const draft = "[Quote #1] why does it crash?\n[Quote #2] and this one";
  assert.equal(quotedMessage(["crashes here", "copies"], draft), "> crashes here\n\nwhy does it crash?\n\n> copies\n\nand this one");
  assert.equal(quotedMessage(["a", "b"], "Look: [Quote #2]"), "Look:\n\n> b");
  assert.equal(quotedMessage(["a"], "`[Quote #1]` stays code"), "`[Quote #1]` stays code");
  assert.equal(quotedMessage(["a"], "[Quote #3] unknown"), "[Quote #3] unknown");
});

test("a sent message splits into its quotes and the comments between them, and back into a draft", () => {
  const body = quotedMessage(["crash\n\nsecond line", "copies"], "[Quote #1] why?\n[Quote #2] and this");
  assert.deepEqual(quoteSegments(body), [
    { kind: "quote", text: "crash\n\nsecond line" },
    { kind: "text", text: "why?" },
    { kind: "quote", text: "copies" },
    { kind: "text", text: "and this" },
  ]);
  assert.deepEqual(quotedDraft(body), {
    quotes: ["crash\n\nsecond line", "copies"],
    text: "[Quote #1] why?\n[Quote #2] and this",
  });
  assert.deepEqual(quoteSegments("plain\n> lazy"), [{ kind: "text", text: "plain\n> lazy" }]);
  assert.deepEqual(quoteSegments("```\n\n> code\n\n```"), [{ kind: "text", text: "```\n\n> code\n\n```" }]);
  assert.deepEqual(quotedDraft("no quotes  "), {
    quotes: [],
    text: "no quotes  ",
  });
});

test("quote tokens are parts, and removing one renumbers the rest", () => {
  const parts = promptParts("[Quote #1] hi [Quote #2]", {
    skills: [],
    files: () => false,
    quotes: 1,
  });
  assert.deepEqual(parts, [
    { kind: "quote", text: "[Quote #1]", index: 1 },
    { kind: "text", text: " hi [Quote #2]" },
  ]);
  assert.deepEqual([...mentionedQuotes("[Quote #2] [Quote #3]", 2)], [2]);
  assert.equal(shiftQuoteMentions("[Quote #1] a\n[Quote #2] b [Image #2]", 1), "a\n[Quote #1] b [Image #2]");
  assert.equal(formatQuoteMention(3), "[Quote #3]");
  assert.deepEqual(editImageMentions("x [Quote #1] y", "x [Quote #1 y", 0, { start: 11, end: 11 }, 1), { value: "x  y", caret: 2 });
});

test("leading quotes split back out of a sent message", () => {
  const body = quotedMessage(["one", "two\n\nlines"], "[Quote #1] [Quote #2] Why?\n> not a quote");
  assert.deepEqual(splitQuotes(body), { quotes: ["one", "two\n\nlines"], text: "Why?\n> not a quote" });
  assert.deepEqual(splitQuotes("> only\n>more"), { quotes: ["only\nmore"], text: "" });
  assert.deepEqual(splitQuotes("> a\n\n\n> b\nquestion"), { quotes: ["a", "b"], text: "question" });
  assert.deepEqual(splitQuotes("no quote\n> later"), { quotes: [], text: "no quote\n> later" });
  assert.deepEqual(splitQuotes("\n> after a blank line"), { quotes: [], text: "\n> after a blank line" });
  assert.deepEqual(splitQuotes(">\n\nempty quote"), { quotes: [], text: ">\n\nempty quote" });
  assert.deepEqual(splitQuotes("    > code"), { quotes: [], text: "    > code" });
});

test("a quote chip keeps its passage and source, and an empty passage makes none", () => {
  const first = composerQuote("\n  indented\nline  \n", "Claude reply");
  const second = composerQuote("again");
  assert.equal(first?.text, "  indented\nline");
  assert.equal(first?.source, "Claude reply");
  assert.equal(second?.source, undefined);
  assert.notEqual(first?.id, second?.id);
  assert.equal(composerQuote(" \n"), null);
  assert.equal(quoteSource("user", "codex"), "Your message");
  assert.equal(quoteSource("assistant", "codex"), "Codex reply");
  assert.equal(quoteSource("assistant", undefined), "Claude reply");
  assert.deepEqual(
    quoteKeys(["a", "b", "a"]).map((quote) => quote.key),
    ["1:a", "1:b", "2:a"],
  );
});

test("@Angelo, or the old @Orchestrator, is a call to Angelo, never a file chip", () => {
  assert.equal(mentionsOrchestrator("@Angelo fix the timer"), true);
  assert.equal(mentionsOrchestrator("me@angelo.dev"), false);
  assert.ok(!promptParts("@Angelo go", { skills: [], files: () => true }).some((part) => "path" in part && part.path === "Angelo"));
  assert.equal(mentionsOrchestrator("@Orchestrator fix the timer"), true);
  assert.equal(mentionsOrchestrator("hey @orchestrator, take this"), true);
  assert.equal(mentionsOrchestrator("email@orchestrator.dev"), false);
  assert.equal(mentionsOrchestrator("`@orchestrator`"), false);
  const parts = promptParts("@Orchestrator go", { skills: [], files: () => true });
  assert.ok(!parts.some((part) => "path" in part && part.path === "Orchestrator"));
});

test("@Angelo is a tag in a sent prompt and a draft, plain text in code and in Angelo's own composer", () => {
  const opts = { skills: [], files: () => true };
  assert.deepEqual(sentPromptParts("hey @Angelo, fix `@angelo` then @orchestrator", opts), [
    { kind: "text", text: "hey " },
    { kind: "orchestrator", text: "@Angelo" },
    { kind: "text", text: ", fix `@angelo` then " },
    { kind: "orchestrator", text: "@orchestrator" },
  ]);
  assert.deepEqual(promptParts("@angelo go", opts)[0], { kind: "orchestrator", text: "@angelo" });
  assert.deepEqual(promptParts("@Angelo go", { ...opts, orchestrator: false }), [{ kind: "text", text: "@Angelo go" }]);
  assert.deepEqual(promptParts("@Angelos me@angelo.dev", { ...opts, files: () => false }), [{ kind: "text", text: "@Angelos me@angelo.dev" }]);
});

test("@Browser asks for the Browser panel, never a file chip", () => {
  assert.equal(mentionsBrowser("@Browser check the signup page"), true);
  assert.equal(mentionsBrowser("then @browser."), true);
  assert.equal(mentionsBrowser("@browsers"), false);
  assert.equal(mentionsBrowser("`@browser`"), false);
  const parts = promptParts("@Browser go", { skills: [], files: () => true });
  assert.ok(!parts.some((part) => "path" in part && part.path === "Browser"));
});
