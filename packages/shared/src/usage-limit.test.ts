import assert from "node:assert/strict";
import test from "node:test";
import { accountSwitchText, isAccountSwitch, limitChoices, limitHeadline, limitReply, resetTime, switchedText, usageLimitOf } from "./usage-limit.mjs";
import type { ProjectAccountsSnapshot, UsageLimitContext } from "./model.ts";

const NOW = new Date(2026, 9, 13, 12, 0);
const limit: UsageLimitContext = { kind: "limit", provider: "claude", accountId: "default", resetsAt: new Date(2026, 9, 13, 16, 10).toISOString() };
const snapshot: ProjectAccountsSnapshot = {
  scopeKey: "/work/app",
  providers: [
    {
      provider: "claude",
      accountId: null,
      effectiveId: "default",
      defaultId: "default",
      accounts: [
        { id: "default", provider: "claude", label: "Default", state: "ready" },
        { id: "work", provider: "claude", label: "Work", state: "ready", email: "me@work.com", plan: "Max" },
        { id: "side", provider: "claude", label: "Side", state: "ready", limitedUntil: new Date(2026, 9, 13, 14, 0).toISOString() },
        { id: "old", provider: "claude", label: "Old", state: "signed-out" },
        { id: "gone", provider: "claude", label: "Removed account", state: "error", missing: true },
      ],
    },
    {
      provider: "codex",
      accountId: null,
      effectiveId: "default",
      defaultId: "default",
      accounts: [{ id: "c", provider: "codex", label: "C", state: "ready" }],
    },
  ],
};

test("only a reply the usage limit stopped has a limit", () => {
  assert.equal(usageLimitOf({ context: limit }), limit);
  assert.equal(usageLimitOf({ context: null }), null);
  assert.equal(usageLimitOf({ context: { kind: "compaction", status: "done" } }), null);
});

test("a limited reply shows only what the agent wrote before the limit, never the provider's limit message", () => {
  const notice = "You've hit your 5-hour limit · resets 9:30pm (America/Toronto)";
  const step = { id: "s", kind: "shell", title: "Ran `ls`", status: "done" } as const;
  assert.deepEqual(limitReply({ body: notice, context: { ...limit, notice } }), { reply: "", notice, only: true });
  assert.deepEqual(limitReply({ body: `Half done\n\n${notice}`, context: { ...limit, notice } }), { reply: "Half done", notice, only: false });
  assert.deepEqual(limitReply({ body: notice, context: limit }), { reply: "", notice, only: true }, "saved before notice existed");
  assert.deepEqual(limitReply({ body: `Half done\n\n${notice}`, context: limit }), { reply: "Half done", notice, only: false });
  assert.equal(limitReply({ body: notice, context: limit, steps: [step] }).only, false, "a reply with steps still shows them");
  const split = "You've hit your usage limit.\n\nTry again at 3:05 PM.";
  assert.deepEqual(
    limitReply({ body: `Half done\n\n${split}`, context: limit }),
    { reply: "Half done\n\nYou've hit your usage limit.", notice: "Try again at 3:05 PM.", only: false },
    "saved before notice existed, a provider message with a blank line can't be told from agent text: only its last paragraph hides, never agent text",
  );
  assert.deepEqual(limitReply({ body: `Half done\n\n${split}`, context: { ...limit, notice: split } }), { reply: "Half done", notice: split, only: false });
  const lines = "You've hit your usage limit.\nTry again at 3:05 PM.";
  assert.deepEqual(limitReply({ body: lines, context: { ...limit, notice: lines } }), { reply: "", notice: lines, only: true });
  const failure = "Half done\n\nAgent error: The model gpt-x is not supported.";
  assert.deepEqual(limitReply({ body: failure, context: null }), { reply: failure, notice: "", only: false });
});

test("the reset reads as a time today, a weekday and time later, and nothing once past", () => {
  const time = (hour: number, minute: number) => new Date(2026, 9, 13, hour, minute).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  assert.equal(resetTime(limit.resetsAt, NOW), time(16, 10));
  assert.match(resetTime(new Date(2026, 9, 15, 9, 0).toISOString(), NOW) ?? "", /^\S+ /);
  assert.equal(resetTime(new Date(2026, 9, 13, 11, 0).toISOString(), NOW), null);
  assert.equal(resetTime(undefined, NOW), null);
  assert.deepEqual(limitHeadline(limit, NOW), { title: "Claude hit its usage limit", detail: `It resets at ${time(16, 10)}.` });
  assert.equal(limitHeadline({ kind: "limit", provider: "codex" }, NOW).detail, "It resets later.");
  const notice = "You've hit your usage limit. Try again at 3:05 PM.";
  assert.equal(limitHeadline({ kind: "limit", provider: "codex" }, NOW, notice).detail, notice, "the provider's notice names a reset the limit doesn't");
  assert.equal(limitHeadline({ kind: "limit", provider: "claude" }, NOW, "Claude hit its usage limit.").detail, "It resets later.");
  assert.equal(limitHeadline(limit, NOW, notice).detail, `It resets at ${time(16, 10)}.`);
});

test("the card offers the provider's other accounts, and says why one can't be picked", () => {
  const time = new Date(2026, 9, 13, 14, 0).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  assert.deepEqual(limitChoices(snapshot, limit, NOW), [
    { id: "work", label: "me@work.com", detail: "Personal", disabled: false },
    { id: "side", label: "Side", detail: `Limited until ${time}`, disabled: true },
    { id: "old", label: "Old", detail: "Not signed in", disabled: true },
  ]);
  assert.deepEqual(limitChoices(null, limit, NOW), []);
});

test("after a switch the card says whether the Chat continues by itself", () => {
  assert.equal(switchedText({ continued: false, label: "Work", cleanupWarning: "Retry cleanup failed" }), "Retry cleanup failed");
  assert.equal(switchedText({ continued: true, label: "me@work.com" }), "Switched to me@work.com. Continuing…");
  assert.equal(switchedText({ continued: false, label: "me@work.com" }), "Switched to me@work.com. Send your message again to continue.");
});

test("the message that continues a Chat on another account is a line", () => {
  const context = { kind: "account-switch", provider: "claude", label: "me@work.com" } as const;
  assert.equal(isAccountSwitch({ id: 3, session_id: 1, role: "user", body: "", context }), true);
  assert.equal(isAccountSwitch({ id: 3, session_id: 1, role: "user", body: "", context: null }), false);
  assert.equal(accountSwitchText(context), "Switched to me@work.com after the usage limit");
});
