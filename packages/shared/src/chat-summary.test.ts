import assert from "node:assert/strict";
import test from "node:test";
import type { ChatMessage } from "./model.ts";
import { chatSummary, sameSummary, summarizeChat } from "./chat-summary.mjs";

const message = (id: number, extra: Partial<ChatMessage>): ChatMessage => ({ id, session_id: 1, body: "", context: null, ...extra }) as ChatMessage;

test("a Chat's summary holds what the lists show, in the Project's order", () => {
  const messages = [
    message(4, { role: "user", body: "  \n" }),
    message(5, { role: "user", body: "Fix the login\nand the tests", model: "opus" }),
    message(7, {
      role: "assistant",
      outcome: "failed",
      steps: [{ id: "s", kind: "shell", title: "Ran", status: "done", detail: "$ gh pr create --fill\nhttps://github.com/a/b/pull/12" }],
    }),
    // A message re-sent after a split reply sits after it with a lower id.
    message(6, { role: "user", body: "and again", model: "sonnet" }),
    message(8, { role: "assistant", context: { kind: "git-action" } as never, body: "Committed" }),
    // Babysitting the PR stopping is a line Milagre wrote, not the last reply.
    message(9, {
      role: "assistant",
      context: { kind: "babysit-stopped", routineId: "r1", pr: 12, reason: "merged" },
      body: "Stopped babysitting PR #12: merged.",
    }),
  ];
  assert.deepEqual(summarizeChat(messages), {
    count: 6,
    firstId: 4,
    lastId: 9,
    titleLine: "Fix the login",
    lastOutcome: "failed",
    pullRequests: ["https://github.com/a/b/pull/12"],
    lastModel: "sonnet",
  });
  assert.deepEqual(summarizeChat([]), { count: 0 });
});

test("a handoff still preparing is named, and the host's summary is preferred to working one out", () => {
  const divider = message(3, { context: { kind: "handoff", status: "preparing", from: { provider: "claude" }, to: { provider: "codex" } } as never });
  assert.equal(summarizeChat([divider]).openHandoff, 3);
  const kept = { count: 9 };
  assert.equal(chatSummary({ summary: kept }, [divider]), kept);
  assert.equal(chatSummary({}, [divider]).count, 1);
});

test("summaries compare by what they say", () => {
  assert.ok(sameSummary({ count: 1, pullRequests: ["1"] }, { count: 1, pullRequests: ["1"] }));
  assert.ok(!sameSummary({ count: 1 }, { count: 2 }));
  assert.ok(!sameSummary({ count: 1, pullRequests: ["1"] }, { count: 1, pullRequests: ["2"] }));
});

test("a Chat that started from a Linear issue names the issue, so a comment on it can find the Chat", () => {
  const card = message(3, {
    role: "user",
    body: "Look at ENG-12",
    context: { kind: "linear-issue", key: "ENG-12", title: "T", url: "u", state: { name: "Todo", type: "unstarted", color: "#aaa" }, workspace: "acme" },
  });
  const summary = summarizeChat([card, message(4, { role: "assistant", body: "On it." })]);
  assert.equal(summary.linearIssue, "ENG-12");
  assert.equal(summary.linearWorkspace, "acme");
  // Only the first message counts: a card further down is a different matter.
  const later = summarizeChat([message(1, { role: "user", body: "hi" }), card]);
  assert.equal(later.linearIssue, undefined);
  assert.equal(sameSummary(summary, summarizeChat([card, message(4, { role: "assistant", body: "On it." })])), true);
});

test("a Chat that began with images keeps how many, so their tokens can be named in its title", () => {
  const image = { id: "i", name: "a.png", path: "/a.png" };
  const summary = summarizeChat([message(1, { role: "user", body: "[Image #1] [Image #2]", images: [image, image] })]);
  assert.equal(summary.titleLine, "[Image #1] [Image #2]");
  assert.equal(summary.titleImages, 2);
  assert.equal("titleImages" in summarizeChat([message(1, { role: "user", body: "hi" })]), false);
});

test("a Chat that offered designs names them until the user picks one, and again when a new round comes", () => {
  const show = (id: number, design: string, title: string, group?: string) =>
    message(id, {
      role: "assistant",
      steps: [{ id: `s${id}`, kind: "artifact", title: "Showed", status: "done", tool: "design_show", artifact: { id: design, version: 1, title, group } }],
    } as Partial<ChatMessage>);
  const offered = [show(1, "list-a", "Compact list", "Picker"), show(2, "list-b", "Grouped rows", "Picker"), show(3, "settings", "Settings")];
  const firstRound = [
    { id: "list-a", title: "Compact list" },
    { id: "list-b", title: "Grouped rows" },
  ];
  assert.deepEqual(summarizeChat(offered).designOptions, firstRound);
  assert.ok(sameSummary(summarizeChat(offered), summarizeChat(offered)), "the same options are the same summary");
  const choose = (id: number, design: string) => message(id, { role: "user", body: `I chose the design "x" (${design}, version 1). Continue from this one.` });
  const takeBack = (id: number, design: string) =>
    message(id, { role: "user", body: `I took back my choice of the design "x" (${design}, version 1). Don't continue from it.` });
  assert.equal(summarizeChat([...offered, choose(4, "list-b")]).designOptions, undefined);
  assert.deepEqual(summarizeChat([...offered, choose(4, "list-b"), takeBack(5, "list-b")]).designOptions, firstRound);
  assert.deepEqual(
    summarizeChat([...offered, choose(4, "list-a"), choose(5, "list-b"), takeBack(6, "list-b")]).designOptions,
    firstRound,
    "switching to another design of the same round and taking it back brings that round back",
  );
  assert.deepEqual(
    summarizeChat([...offered, choose(4, "list-a"), show(5, "other", "Other"), choose(6, "list-b"), takeBack(7, "list-b")]).designOptions,
    firstRound,
    "a design shown between the two choices doesn't replace the round they came from",
  );
  const round = [...offered, choose(4, "list-b"), show(6, "list-c", "Search first", "Picker"), show(7, "list-d", "Tabs", "Picker")];
  const secondRound = [
    { id: "list-c", title: "Search first" },
    { id: "list-d", title: "Tabs" },
  ];
  assert.deepEqual(summarizeChat(round).designOptions, secondRound);
  assert.deepEqual(
    summarizeChat([...round, choose(8, "list-c"), takeBack(9, "list-c")]).designOptions,
    secondRound,
    "taking back a later choice brings back its round, not one an earlier choice settled",
  );
  assert.equal(summarizeChat([show(1, "one", "Only one")]).designOptions, undefined, "one design is to review, not to pick");
});
