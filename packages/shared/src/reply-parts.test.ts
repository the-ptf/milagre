import assert from "node:assert/strict";
import test from "node:test";
import type { ChatStep, Subagent } from "./model.ts";
import { agentEntries } from "./agents-pill.ts";
import { dispatchGroups } from "./dispatch-groups.ts";
import { desktopStepApps, desktopStepLabel } from "./desktop-steps.ts";
import {
  activitySummary,
  isHeartbeatCard,
  liveActivity,
  loaderActivity,
  replyActivity,
  replyImageFile,
  viewedImageName,
  replyParts,
  titleSpans,
  unspokenThought,
  liveThoughtLine,
} from "./reply-parts.ts";

const step = (id: string, offset?: number): ChatStep => ({
  id,
  kind: "shell",
  title: `Ran \`${id}\``,
  status: "done",
  ...(offset === undefined ? {} : { offset }),
});

test("steps sit between the text around them, in order", () => {
  const body = "Checking.\n\nNow editing.\n\nDone.";
  assert.deepEqual(replyParts(body, [step("a", 9), step("b", 9), step("c", 23)]), [
    { type: "text", text: "Checking." },
    { type: "steps", steps: [step("a", 9), step("b", 9)] },
    { type: "text", text: "\n\nNow editing." },
    { type: "steps", steps: [step("c", 23)] },
    { type: "text", text: "\n\nDone." },
  ]);
});

test("a reply without steps is its text; steps alone are one group", () => {
  assert.deepEqual(replyParts("Hello"), [{ type: "text", text: "Hello" }]);
  assert.deepEqual(replyParts("", [step("a", 0), step("b", 0)]), [{ type: "steps", steps: [step("a", 0), step("b", 0)] }]);
  assert.deepEqual(replyParts("", []), []);
});

test("whitespace between steps doesn't split their group", () => {
  assert.deepEqual(replyParts("Go.\n\n", [step("a", 3), step("b", 5)]), [
    { type: "text", text: "Go." },
    { type: "steps", steps: [step("a", 3), step("b", 5)] },
  ]);
});

test("offsets past the text, missing or out of order still keep every step once", () => {
  assert.deepEqual(replyParts("Hi", [step("a", 99), step("b")]), [
    { type: "text", text: "Hi" },
    { type: "steps", steps: [step("a", 99), step("b")] },
  ]);
  assert.deepEqual(replyParts("abcdef", [step("a", 4), step("b", 1)]), [
    { type: "text", text: "abcd" },
    { type: "steps", steps: [step("a", 4), step("b", 1)] },
    { type: "text", text: "ef" },
  ]);
});

test("titles split into text and code", () => {
  assert.deepEqual(titleSpans("Ran `npm test`"), [
    { text: "Ran ", code: false },
    { text: "npm test", code: true },
  ]);
  assert.deepEqual(titleSpans("Searched for `greet` in `src`"), [
    { text: "Searched for ", code: false },
    { text: "greet", code: true },
    { text: " in ", code: false },
    { text: "src", code: true },
  ]);
  assert.deepEqual(titleSpans("Updated the to-do list"), [{ text: "Updated the to-do list", code: false }]);
});

const thought = (id: string, offset: number, durationMs?: number): ChatStep => ({
  id,
  kind: "thinking",
  title: "Thought",
  status: "done",
  offset,
  ...(durationMs === undefined ? {} : { durationMs }),
});

test("a reply's last text is its answer; everything before it is activity, in order", () => {
  const body = "Checking.\n\nNow editing.\n\nDone.";
  assert.deepEqual(replyActivity(body, [thought("t", 0), step("a", 9), step("c", 23)]), {
    setup: [],
    activity: [
      { type: "step", step: thought("t", 0) },
      { type: "text", text: "Checking." },
      { type: "step", step: step("a", 9) },
      { type: "text", text: "\n\nNow editing." },
      { type: "step", step: step("c", 23) },
    ],
    images: [],
    viewedImages: [],
    artifacts: [],
    heartbeats: [],
    desktop: [],
    answer: "\n\nDone.",
    kept: "",
    answerAt: 5,
  });
});

test("a reply without steps is all answer; steps alone are all activity", () => {
  assert.deepEqual(replyActivity("Hello"), {
    setup: [],
    activity: [],
    images: [],
    viewedImages: [],
    artifacts: [],
    heartbeats: [],
    desktop: [],
    answer: "Hello",
    kept: "",
    answerAt: 0,
  });
  assert.deepEqual(replyActivity("", [step("a", 0)]), {
    setup: [],
    activity: [{ type: "step", step: step("a", 0) }],
    images: [],
    viewedImages: [],
    artifacts: [],
    heartbeats: [],
    desktop: [],
    answer: "",
    kept: "",
    answerAt: 1,
  });
});

test("text before steps that end the reply is still its answer", () => {
  assert.deepEqual(replyActivity("Running it now.", [step("a", 15)]), {
    setup: [],
    activity: [{ type: "step", step: step("a", 15) }],
    images: [],
    viewedImages: [],
    artifacts: [],
    heartbeats: [],
    desktop: [],
    answer: "Running it now.",
    // The step came after the text: it reads after the answer.
    kept: "",
    answerAt: 0,
  });
});

test("the live calls are the ones after the reply's last text, until text follows them", () => {
  assert.deepEqual(
    liveActivity("", [step("a", 0), step("b", 0)]).map((s) => s.id),
    ["a", "b"],
  );
  assert.deepEqual(
    liveActivity("Checking.\n\n", [step("a", 0), step("b", 9), step("c", 9)]).map((s) => s.id),
    ["b", "c"],
  );
  assert.deepEqual(liveActivity("Checking.\n\nFound it.", [step("a", 0), step("b", 9)]), []);
  assert.deepEqual(liveActivity("Hello"), []);
  assert.deepEqual(liveActivity("", [{ ...step("setup", 0), kind: "setup" }]), []);
});

test("a live call that waits or waited for approval keeps its group out of the loader", () => {
  assert.deepEqual(
    loaderActivity("", [step("l1", 0), step("l2", 0)], ["other"]).map((s) => s.id),
    ["l1", "l2"],
  );
  assert.deepEqual(loaderActivity("", [step("l1", 0), step("l2", 0)], ["l2"]), []);
  assert.deepEqual(loaderActivity("", [step("l1", 0), step("l2", 0)], []), [], "approved, the group stays where its card was");
  assert.deepEqual(
    loaderActivity("", [step("l3", 0)], []).map((s) => s.id),
    ["l3"],
  );
});

test("the summary counts thinking time, files, searches, commands and tools", () => {
  const steps: ChatStep[] = [
    thought("t1", 0, 4_000),
    thought("t2", 0, 8_400),
    { id: "r1", kind: "read", title: "Read `a.ts`", status: "done" },
    { id: "r2", kind: "read", title: "Read `b.ts`", status: "done" },
    { id: "r3", kind: "read", title: "Read `a.ts`", status: "done" },
    { id: "s1", kind: "search", title: "Searched for `x`", status: "done" },
    { id: "e1", kind: "edit", title: "Edited `a.ts`", status: "done" },
    { id: "e2", kind: "edit", title: "Edited `a.ts`", status: "done" },
    { id: "c1", kind: "shell", title: "Ran `npm test`", status: "failed" },
    { id: "c2", kind: "shell", title: "Ran `npm test`", status: "done" },
    { id: "o1", kind: "other", title: "Used `x`", status: "done" },
  ];
  assert.deepEqual(activitySummary(steps), {
    text: "Thought for 12s · read 2 files · searched once · edited 1 file · ran 2 commands · used 1 tool",
    failed: 1,
  });
});

test("a turn's subagents count apart from its other tools", () => {
  assert.equal(
    activitySummary([
      { id: "a", kind: "other", title: "Ran an agent: Map the auth code", status: "done" },
      { id: "b", kind: "other", title: "Used `create_advisor` from milagre", source: { name: "create_advisor", server: "milagre" }, status: "done" },
      { id: "c", kind: "other", title: "Used `advisor_read` from milagre", source: { name: "advisor_read", server: "milagre" }, status: "done" },
      { id: "d", kind: "other", title: "Started 3 subagents: a, b, c", status: "done" },
      { id: "e", kind: "other", title: "Used `create_advisor` from milagre", source: { name: "create_advisor", server: "milagre" }, status: "failed" },
    ]).text,
    "Started 5 subagents · used 2 tools",
  );
});

test("a turn's credits close the summary when the agent reported them", () => {
  assert.deepEqual(activitySummary([step("a")], { credits: 0.0416 }), { text: "Ran 1 command · 0.04 credits", failed: 0 });
  assert.equal(activitySummary([step("a")], { credits: 1 }).text, "Ran 1 command · 1 credit");
  assert.equal(activitySummary([step("a")], { credits: 0.004 }).text, "Ran 1 command · <0.01 credits");
  assert.equal(activitySummary([step("a")], {}).text, "Ran 1 command");
});

test("the summary starts with a capital and leaves out what didn't happen", () => {
  assert.deepEqual(activitySummary([step("a"), step("b")]), { text: "Ran 2 commands", failed: 0 });
  assert.deepEqual(activitySummary([thought("t", 0)]), { text: "Thought", failed: 0 });
  assert.deepEqual(
    activitySummary([
      thought("t", 0, 75_000),
      { id: "s", kind: "search", title: "x", status: "done" },
      { id: "s2", kind: "search", title: "y", status: "done" },
    ]),
    { text: "Thought for 1m 15s · searched 2 times", failed: 0 },
  );
});

test("a reply surfaces its last thinking when it wrote nothing after it", () => {
  const withDetail = (id: string, detail: string, offset = 0): ChatStep => ({ ...thought(id, offset), detail });
  assert.equal(
    unspokenThought("", [withDetail("t1", "Looking."), step("a", 0), withDetail("t2", "So the answer is no."), withDetail("t3", "  ")]),
    "So the answer is no.",
  );
  assert.equal(unspokenThought("No, it isn't.", [withDetail("t1", "So the answer is no.")]), "");
  // Text before the thinking, then a question with nothing written after it.
  assert.equal(unspokenThought("Checking.", [withDetail("t1", "T3 tries every route.", 9), step("a", 9)]), "T3 tries every route.");
  assert.equal(unspokenThought("Checking. Done.", [withDetail("t1", "Hm.", 9)]), "");
  assert.equal(unspokenThought("", [{ ...withDetail("t1", "Still going"), status: "running" }]), "");
  assert.equal(unspokenThought("", [step("a", 0)]), "");
});

const setupStep = (status: ChatStep["status"] = "done"): ChatStep => ({
  id: "setup",
  kind: "setup",
  title: "Ran setup `npm ci`",
  note: "3s",
  status,
  offset: 0,
});

test("the worktree setup is pulled out of the activity and left out of its summary", () => {
  const steps = [setupStep(), thought("t", 0, 4_000), step("a", 0)];
  assert.deepEqual(replyActivity("Done.", steps), {
    setup: [setupStep()],
    activity: [
      { type: "step", step: thought("t", 0, 4_000) },
      { type: "step", step: step("a", 0) },
    ],
    images: [],
    viewedImages: [],
    artifacts: [],
    heartbeats: [],
    desktop: [],
    answer: "Done.",
    kept: "",
    answerAt: 2,
  });
  assert.deepEqual(activitySummary(steps), { text: "Thought for 4s · ran 1 command", failed: 0 });
  assert.deepEqual(activitySummary([setupStep("failed")]), { text: "", failed: 0 });
  assert.deepEqual(replyActivity("", [setupStep()]), {
    setup: [setupStep()],
    activity: [],
    images: [],
    viewedImages: [],
    artifacts: [],
    heartbeats: [],
    desktop: [],
    answer: "",
    kept: "",
    answerAt: 0,
  });
});

test("replyActivity: generated images come back apart from the activity", () => {
  const image: ChatStep = { id: "ig", kind: "image", title: "Generated an image", status: "done", offset: 5, file: "/tmp/ig.png" };
  const read: ChatStep = { id: "r", kind: "read", title: "Read `a.ts`", status: "done", offset: 0 };
  const { activity, images, answer } = replyActivity("Done. Here it is.", [read, image]);
  assert.deepEqual(images, [image]);
  assert.deepEqual(activity, [{ type: "step", step: read }]);
  assert.equal(answer, "Done. Here it is.");
});

test("viewed snapshots form their own strip without repeating Read rows or replacing untagged images", () => {
  const read: ChatStep = { id: "r", kind: "read", title: "Read `source.png`", status: "done" };
  const viewed: ChatStep = {
    id: "r:image:0",
    kind: "image",
    title: "Viewed an image",
    status: "done",
    imageOrigin: "viewed",
    sourceFile: "/work/source.png",
    file: "/tmp/snapshot.png",
  };
  const generated: ChatStep = { id: "g", kind: "image", title: "Generated an image", status: "done", file: "/tmp/generated.png" };
  const reply = replyActivity("See [source.png](/work/source.png).", [read, viewed, generated]);
  assert.deepEqual(reply.viewedImages, [viewed]);
  assert.deepEqual(reply.images, [generated]);
  assert.deepEqual(reply.activity, [{ type: "step", step: read }]);
  assert.equal(viewedImageName(viewed), "source.png");
  const attachments = [
    { id: "saved", name: "saved.png", sourcePath: "/tmp/snapshot.png", path: "/stored/captured.png" },
    { id: "source", name: "wrong.png", sourcePath: "/work/source.png", path: "/stored/wrong.png" },
  ];
  assert.equal(replyImageFile(viewed, attachments), "/stored/captured.png");
  assert.equal(replyImageFile(viewed), "/tmp/snapshot.png");
  assert.equal(replyImageFile({ ...viewed, file: undefined }, attachments), undefined);
  assert.equal(viewedImageName({ ...viewed, sourceFile: "C:\\work\\original.png" }), "original.png");
});

test("a heartbeat_create step that set a Heartbeat comes out of the activity as its own card", () => {
  const beat: ChatStep = { ...step("hb", 0), kind: "other", title: "Set Heartbeat", routine: { id: "r1", name: "Babysit PR #473" } };
  const reply = replyActivity("Opened #473. I'll check back.", [step("a", 0), beat]);
  assert.deepEqual(reply.heartbeats, [beat]);
  assert.deepEqual(reply.activity, [{ type: "step", step: step("a", 0) }]);
  assert.equal(isHeartbeatCard(beat), true);
  assert.equal(isHeartbeatCard(step("a", 0)), false);
});

test("only a finished heartbeat_create step is a card; a running or failed one stays in the activity", () => {
  for (const status of ["running", "failed"] as const) {
    const beat: ChatStep = { ...step("hb", 0), kind: "other", status, routine: { id: "r1", name: "Babysit" } };
    assert.equal(isHeartbeatCard(beat), false);
    const reply = replyActivity("Done.", [beat]);
    assert.deepEqual(reply.heartbeats, []);
    assert.deepEqual(reply.activity, [{ type: "step", step: beat }]);
  }
});

test("computer use steps leave the activity for their own card", () => {
  const desktopStep = (id: string, name: string, input: object, offset = 0): ChatStep => ({
    id,
    kind: "other",
    title: `Used \`${name}\` from milagre`,
    status: "done",
    offset,
    source: { name, server: "milagre" },
    input: JSON.stringify(input),
  });
  const launch = desktopStep("d1", "desktop_launch", { app: "TextEdit" });
  const act = desktopStep("d2", "desktop_act", { action: "type", ref: "@s1:e2", text: "Hello", intent: "Typing the greeting" });
  const read = step("r1");
  const reply = replyActivity("Done.", [launch, read, act]);
  assert.deepEqual(reply.desktop, [launch, act]);
  assert.deepEqual(
    reply.activity.map((entry) => (entry.type === "step" ? entry.step.id : entry.text)),
    ["r1"],
  );
  assert.equal(desktopStepLabel(launch), "Opened TextEdit");
  assert.equal(desktopStepLabel(act), "Typing the greeting");
  assert.equal(desktopStepLabel(desktopStep("d3", "desktop_act", { action: "type", text: "Hi" })), 'Typed "Hi"');
  assert.deepEqual(desktopStepApps([launch, act]), ["TextEdit"]);
});

const said = (text: string, offset: number): ChatStep => ({ ...thought(`t${offset}`, offset), detail: text });
const used = (id: string, name: string, offset: number): ChatStep => ({
  id,
  kind: "other",
  title: `Used \`${name}\``,
  status: "done",
  offset,
  source: { name, server: "milagre" },
});

const ANSWER =
  "Rune only adds a window and relies on the Milagre daemon already running on this computer to reach your other machines, so older paired computers work the same as in the Electron app. Some per-feature calls are still refused by an older daemon.";

test("a finished reply keeps a long answer that a short sign-off followed, past thinking and housekeeping", () => {
  const body = `${ANSWER}\n\nDone.`;
  const steps = [step("a", 0), thought("t", ANSWER.length), used("p", "phase_set", ANSWER.length)];
  const reply = replyActivity(body, steps, { settled: true });
  assert.equal(reply.kept, ANSWER);
  assert.equal(reply.answer, "\n\nDone.");
  assert.deepEqual(
    reply.activity.map((entry) => (entry.type === "step" ? entry.step.id : entry.text)),
    ["a", "t", "p"],
  );
  assert.equal(reply.answerAt, 3);
  assert.equal(replyActivity(body, steps).kept, "", "a reply still streaming keeps nothing yet");
});

test("the sign-off rule leaves work, narration, rich sign-offs and similar lengths folded", () => {
  const settled = (body: string, steps: ChatStep[]) => replyActivity(body, steps, { settled: true }).kept;
  assert.equal(settled(`${ANSWER}\n\nDone.`, [step("a", ANSWER.length)]), "", "real work came between them");
  const narration =
    "I'll check the daemon handshake next and then compare the protocol versions on both sides, so the answer covers older computers too, then I'll get back to the sidebar tabs merge and its tests.";
  assert.ok(narration.length >= 180);
  assert.equal(settled(`${narration}\n\nDone.`, [thought("t", narration.length)]), "");
  assert.equal(settled(`${ANSWER}\n\n## Summary\n- one\n- two`, [thought("t", ANSWER.length)]), "", "the last text is an answer of its own");
  const long = `${"Merged and deployed. ".repeat(8)}`;
  assert.equal(settled(`${ANSWER}\n\n${long}`, [thought("t", ANSWER.length)]), "", "the sign-off is not much shorter");
  assert.equal(
    settled(
      `${ANSWER}\n\nDone.`,
      [1, 2, 3, 4, 5].map((n) => used(`p${n}`, "task_update", ANSWER.length)),
    ),
    "",
    "more than four housekeeping calls",
  );
  const card = (id: string, offset: number): ChatStep => ({
    ...step(id, offset),
    kind: "artifact",
    status: "done",
    artifact: { id: "page", version: 1 } as ChatStep["artifact"],
  });
  assert.equal(settled(`${ANSWER}\n\nDone.`, [card("c", ANSWER.length), thought("t", ANSWER.length)]), "", "a card is work, though it renders apart");
  assert.equal(settled(`${ANSWER}\n\nDone.`, [thought("t", ANSWER.length), card("c", ANSWER.length + 7)]), ANSWER, "a card after the sign-off does not count");
  const lead = "Opening the page.\n\n";
  const merged = replyActivity(`${lead}${ANSWER}\n\nDone.`, [card("c", lead.length), used("p", "phase_set", lead.length + ANSWER.length)], { settled: true });
  assert.equal(merged.kept.trim(), ANSWER.trim(), "a card before the answer leaves it kept");
  assert.deepEqual(
    merged.activity.filter((entry) => entry.type === "text").map((entry) => (entry as { text: string }).text.trim()),
    ["Opening the page."],
  );
});

test("the live row shows the latest thought's first sentence, after its last heading", () => {
  assert.equal(liveThoughtLine([step("a", 0)]), "");
  assert.equal(liveThoughtLine([said("Checking the **daemon**. Then the relay.", 0), step("a", 0)]), "Checking the daemon.");
  assert.equal(liveThoughtLine([said("Old idea.", 0), said(`${ANSWER}`, 1)]), ANSWER.slice(0, ANSWER.indexOf(".") + 1));
  assert.equal(liveThoughtLine([said("**Comparing versions**\n\nThe daemon speaks `v3`. More later.", 0)]), "The daemon speaks v3.");
  assert.equal(liveThoughtLine([said("**Comparing versions**", 0)]), "", "the title already shows a bare heading");
  assert.equal(liveThoughtLine([said("**Comparing versions**", 0), step("a", 0), step("b", 0)]), "Comparing versions", "calls after it take the title");
  assert.equal(liveThoughtLine([said("**Old heading**\n\nEarlier sentence.\n\n**New heading**", 0), step("a", 0)]), "New heading");
  assert.equal(liveThoughtLine([said("- see [the docs](https://x.y) for it", 0)]), "see the docs for it");
});

const spawned = (id: string, startedAt: number, extra: Partial<Subagent> = {}): Subagent => ({
  id,
  title: id,
  startedAt,
  updatedAt: startedAt,
  status: "running",
  transcript: [],
  ...extra,
});

test("a card replaces launch calls together until the parent writes again, keeping later children with their parent", () => {
  const entries = agentEntries([], [spawned("one", 10), spawned("advisor:2", 20), spawned("three", 30), spawned("child", 40, { parentId: "one" })]);
  const parts = replyParts("Then", [
    step("one", 0),
    { ...step("call", 0), source: { server: "milagre", name: "create_advisor" }, detail: '{"id":"advisor:2"}' },
    step("three", 4),
  ]);
  assert.deepEqual(dispatchGroups(parts, entries), [
    { afterStepId: "one", launchStepIds: ["one", "call"], entries: [entries[0], entries[3], entries[1]] },
    { afterStepId: "three", launchStepIds: ["three"], entries: [entries[2]] },
  ]);
});

test("agents without a launch call use the first later timed step or stay at the end of their own turn", () => {
  const entries = agentEntries([], [spawned("codex", 10), spawned("antigravity", 30, { status: "waiting" })]);
  const steps = [step("legacy", 0), { ...step("same", 0), startedAt: 10 }, { ...step("read", 0), startedAt: 20 }];
  const parts = replyParts("Finished.", steps);
  assert.deepEqual(dispatchGroups(parts, entries), [
    { afterStepId: "read", launchStepIds: [], entries: [entries[0]] },
    { afterStepId: null, launchStepIds: [], entries: [entries[1]] },
  ]);
  assert.deepEqual(dispatchGroups(replyParts("Finished."), entries), [{ afterStepId: null, launchStepIds: [], entries }]);
  assert.deepEqual(dispatchGroups([], entries), [{ afterStepId: null, launchStepIds: [], entries }]);
  assert.deepEqual(dispatchGroups(replyParts("", steps), entries), [
    { afterStepId: "read", launchStepIds: [], entries: [entries[0]] },
    { afterStepId: null, launchStepIds: [], entries: [entries[1]] },
  ]);
});

test("agents starting after the last step stay at the turn end when earlier launches share a card", () => {
  const entries = agentEntries([], [spawned("one", 15), spawned("two", 20), spawned("late", 30)]);
  const steps = ["one", "two", "read"].map((id, index) => ({ ...step(id, 0), startedAt: 15 + index * 5 }));
  assert.deepEqual(dispatchGroups(replyParts("", steps), entries), [
    { afterStepId: "one", launchStepIds: ["one", "two"], entries: entries.slice(0, 2) },
    { afterStepId: null, launchStepIds: [], entries: [entries[2]] },
  ]);
});

test("a Subchat question follows its Delegation even when the launch result is missing", () => {
  const key = "/folder (work)#7";
  const entries = agentEntries(
    [{ key, title: "Review", kind: "needs-you", label: "Needs you", detail: "Which branch?", request: { kind: "question", requestId: "q", questions: [] } }],
    [],
  );
  const launch = {
    ...step("send", 0),
    source: { server: "milagre", name: "delegate" },
    detail: `Delegation sent to Review (Chat /previous#2). (Chat ${key}). Its agent carries it out.`,
  };
  const later = { ...step("read", 4), startedAt: 30 };
  assert.deepEqual(dispatchGroups(replyParts("Then", [launch, later]), entries), [{ afterStepId: "send", launchStepIds: ["send"], entries }]);
  assert.deepEqual(dispatchGroups(replyParts("Then", [{ ...launch, detail: undefined }, later]), entries, new Map([[key, 20]])), [
    { afterStepId: "read", launchStepIds: [], entries },
  ]);
});

test("dispatches at one step follow root start times and keep each family together", () => {
  const key = "/repo#4";
  const entries = agentEntries(
    [{ key, title: "Review", kind: "working", label: "Working", detail: "" }],
    [spawned("second", 20), spawned("first", 10), spawned("child", 50, { parentId: "first" })],
  );
  const launch = {
    ...step("delegate", 0),
    startedAt: 30,
    source: { server: "milagre", name: "delegate" },
    detail: `Delegation sent to Review (Chat ${key}). Its agent carries it out on studio.`,
  };
  const parts = replyParts("", [launch]);
  assert.deepEqual(
    dispatchGroups(parts, entries)[0]?.entries.map((entry) => entry.key),
    ["first", "child", "second", key],
  );
  assert.deepEqual(
    dispatchGroups(parts, entries, new Map([[key, 15]]))[0]?.entries.map((entry) => entry.key),
    ["first", "child", key, "second"],
  );
});
