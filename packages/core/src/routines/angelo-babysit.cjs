const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { chatKey, isTurnEnd, projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { isLinkScopeKey } = require("@milagre/shared/chat-scopes");
const { babysitStoppedText } = require("@milagre/shared/babysit");
const { isGreen } = require("./pull-request-watch.cjs");

const BABYSIT_DEFAULT_DAYS = 30;
const DAY_MS = 864e5;
const BABYSIT_STOPS = new Set(["merged", "closed", "green", "failures", "expired"]);
const ITEMS_MAX = 60;
const LABELS = { fixed: "fixed", answered: "answered", "left alone": "left" };
const OUTCOME_LINE = /^\s*[-*]?\s*\**(Fixed|Answered|Left alone)\**\s*:\**\s*(.+?)\s*$/i;
const NOTHING = /^(?:none|nothing|n\/a)\b/i;
const SHA_END = /\s*\(`?([0-9a-f]{7,40})`?\)$/i;
const REVIEW_LINE = /^(?:Review comment|Comment) from @/;
const SIGNALS = new Set([
  "turn-started",
  "turn-completed",
  "turn-cancelled",
  "turn-failed",
  "permission-request",
  "permission-resolved",
  "question-request",
  "question-resolved",
]);

const ANGELO_HINT = [
  "",
  "",
  "You are Angelo, babysitting this PR in a Chat of your own so the Chat that opened it stays quiet. The user reads a summary of your passes above that Chat's composer, not this Chat.",
  "When the PR is ready to merge, don't ask about merging: say it is ready. The user merges from that summary.",
  "When you need the user, ask with your question tool: they answer from the summary.",
  "End your reply with one line per thing you did, each starting with its label:",
  "Fixed: what you fixed (short commit sha)",
  "Answered: who asked and what you answered",
  "Left alone: what you didn't act on, and why",
].join("\n");

/** The "Fixed:", "Answered:" and "Left alone:" lines that end a pass's reply. */
function passOutcomes(reply, at) {
  const items = [];
  for (const line of String(reply ?? "").split("\n")) {
    const match = OUTCOME_LINE.exec(line);
    if (!match) continue;
    const kind = LABELS[match[1].toLowerCase()];
    let text = match[2];
    const sha = kind === "fixed" ? SHA_END.exec(text)?.[1] : undefined;
    if (sha) text = text.replace(SHA_END, "");
    if (text && !NOTHING.test(text)) items.push({ kind, text: text.slice(0, 300), ...(sha ? { sha: sha.slice(0, 7) } : {}), at });
  }
  return items;
}

function load(file) {
  if (!file) return { routines: {} };
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    return value && typeof value.routines === "object" && value.routines ? value : { routines: {} };
  } catch {
    return { routines: {} };
  }
}

function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(data));
  fs.renameSync(temp, file);
}

/** The first approval or question Angelo's own Chat is waiting on the owner for. */
function attentionIn(run) {
  if (!run) return null;
  const answered = run.answered ?? {};
  const approval = run.approvals?.find((request) => !(request.requestId in answered));
  if (approval)
    return {
      kind: "approval",
      requestId: approval.requestId,
      title: approval.title || approval.tool,
      detail: approval.command ?? approval.description ?? null,
    };
  const question = run.questions?.find((request) => !(request.requestId in answered) && !request.secretRequest && !request.bugReport);
  if (question?.questions?.[0])
    return { kind: "question", requestId: question.requestId, question: question.questions[0], more: question.questions.length > 1 };
  return null;
}

function stateOf(entry, { attention, enabled, ready, busy }) {
  const end = entry.end?.reason;
  if (end === "merged" || end === "closed") return end;
  if (entry.mode === "ask" && !entry.accepted) return "asking";
  if (attention) return "needs-you";
  if (entry.held) return "held";
  if (busy && !end) return "working";
  if (ready) return "ready";
  if (end) return "ended";
  return enabled ? "waiting" : "paused";
}

/**
 * Babysit PRs routines, and Angelo running the ones it took: a sidebar Chat's PR (with Angelo's "Babysit PRs from
 * sidebar Chats" on) is babysat in a hidden runner Chat in the same Worktree, so its passes never write in the Chat that
 * opened it; that Chat shows `status(chatId)` above its composer instead. Its state (mode, runner, pass outcomes, how
 * it ended) lives beside the routines file, keyed by Routine id. `use(port)` hands it Angelo's settings, memory,
 * learning and question answering once the Orchestrator is up.
 */
function createAngeloBabysit({
  file,
  store,
  chats,
  replyText,
  checkTarget,
  keepTarget,
  track,
  changed,
  emit = () => {},
  cachedState,
  notifyWaiting = () => {},
  now = Date.now,
}) {
  const where = file ? path.join(path.dirname(file), "babysit-angelo.json") : null;
  const data = load(where);
  let port = null;
  const settings = () => port?.settings?.() ?? null;
  const entryOf = (routineId) => data.routines[routineId] ?? null;
  const session = (chatId) => cachedState(projectOfKey(chatId))?.sessions?.[sessionIdFromKey(chatId)];

  const save = () => where && writeAtomic(where, data);
  const touch = (chatId) => emit("babysit:changed", { chatId });

  function modeFor({ chatId, onBoard, babysitOn }) {
    const angelo = settings();
    if (onBoard) return babysitOn || angelo?.babysitTasks !== false ? "chat" : null;
    if (!babysitOn) return null;
    if (!angelo?.enabled || !angelo.babysitSidebarChats || isLinkScopeKey(projectOfKey(chatId))) return "chat";
    return angelo.babysitTakeOver === "ask" ? "ask" : "angelo";
  }

  async function createBabysit({ chatId, url, repo, number, settings: babysit, onBoard = false, babysitOn = true }) {
    const mode = modeFor({ chatId, onBoard, babysitOn });
    if (!mode) return null;
    const target = await checkTarget({ kind: "chat", chatId });
    const days = babysit.stopAfterDays?.on ? babysit.stopAfterDays.days : BABYSIT_DEFAULT_DAYS;
    const name = `Babysit PR #${number}`;
    const routine = store.create({
      name,
      prompt: name,
      trigger: { kind: "pull-request", url, repo, number, settings: { ...babysit } },
      target,
      createdBy: { kind: "agent", chatId: target.chatId },
      expiresAt: now() + days * DAY_MS,
    });
    if (mode !== "chat") {
      data.routines[routine.id] = { origin: target.chatId, mode, items: [] };
      save();
    }
    changed();
    await keepTarget(routine);
    touch(target.chatId);
    return routine;
  }

  const ready = (routine, entry) => entry.end?.reason === "green" || isGreen(store.prSnapshot(routine.id)?.snapshot);

  function noteStopped(routine, reason) {
    if (routine?.trigger?.kind !== "pull-request" || routine.target?.kind !== "chat") return;
    const entry = entryOf(routine.id);
    if (entry && entry.mode !== "chat") {
      entry.end = { reason, at: now() };
      save();
      if (reason === "green") readyNotice(routine, entry);
      touch(entry.origin);
      return;
    }
    if (typeof chats.addNote !== "function") return;
    const context = { kind: "babysit-stopped", routineId: routine.id, pr: routine.trigger.number, reason };
    const times = routine.trigger.settings?.stopAfterFailures?.times;
    if (reason === "failures" && Number.isInteger(times)) context.times = times;
    if (reason === "expired" && Number.isFinite(routine.expiresAt)) context.days = Math.max(1, Math.round((routine.expiresAt - routine.createdAt) / DAY_MS));
    track(
      Promise.resolve()
        .then(() => chats.addNote(routine.target.chatId, { body: babysitStoppedText(context), context }))
        .catch((error) => console.warn("[routines] couldn't say in its Chat that babysitting stopped", error)),
    );
  }

  function readyNotice(routine, entry) {
    if (entry.notified || settings()?.babysitNotifyReady === false) return;
    entry.notified = true;
    save();
    notifyWaiting({
      chatId: entry.origin,
      requestId: `babysit-ready:${routine.id}`,
      title: `PR #${routine.trigger.number} is ready to merge`,
      body: "Angelo babysat it; merge it from its Chat.",
    });
  }

  /** What the scheduler does with a pass of `routine`: null runs it in its own Chat as always. */
  function plan(routine) {
    const entry = entryOf(routine.id);
    if (!entry || entry.mode === "chat") return null;
    if ((entry.mode === "ask" && !entry.accepted) || entry.held) return { hold: true };
    const memory = settings()?.babysitMemory === false ? "" : (port?.memory?.(projectOfKey(entry.origin)) ?? "");
    return { whileBusy: entry.mode === "angelo" && settings()?.babysitTakeOver === "now", prompt: `${ANGELO_HINT}${memory}` };
  }

  /** Angelo's runner Chat for `routine`, made in the origin's Worktree on its first pass or after it was archived. */
  async function runner(routine, run) {
    const entry = entryOf(routine.id);
    const origin = routine.target.chatId;
    learnReviews(run, origin);
    const current = entry.runner ? session(entry.runner) : null;
    if (current && !current.archived) return { chatId: entry.runner, settings: turnSettings(origin) };
    const projectPath = projectOfKey(origin);
    const sessionId = await chats.emptyChat(projectPath, session(origin)?.worktree_id ?? 0, {
      origin: { routineId: routine.id, runId: run.id },
      generatedTitle: `Angelo · PR #${routine.trigger.number}`,
      fresh: true,
    });
    entry.runner = chatKey(projectPath, sessionId);
    save();
    touch(origin);
    return { chatId: entry.runner, settings: turnSettings(origin) };
  }

  function turnSettings(origin) {
    const latest = chats.turnSettings?.(origin);
    const mode = session(origin)?.permissionMode;
    return latest?.provider ? { ...latest, ...(mode ? { permissionMode: mode } : {}) } : null;
  }

  function learn(text, chatId) {
    if (!text || settings()?.babysitLearn !== true) return;
    Promise.resolve(port?.learn?.(text, projectOfKey(chatId))).catch((error) => console.warn("[babysit] couldn't learn from a pass", error));
  }

  function learnReviews(run, origin) {
    for (const line of String(run.event?.summary ?? "").split("\n"))
      if (REVIEW_LINE.test(line.trim())) learn(`A code review comment on the developer's PR. ${line.trim()}`, origin);
  }

  function collect(routineId, entry) {
    const items = passOutcomes(replyText(entry.runner), now());
    if (!items.length) return;
    entry.items = [...items, ...(entry.items ?? [])].slice(0, ITEMS_MAX);
    save();
  }

  function observe(chatId, event) {
    if (!SIGNALS.has(event?.type)) return;
    for (const [routineId, entry] of Object.entries(data.routines)) {
      if (entry.runner === chatId) {
        if (isTurnEnd(event)) collect(routineId, entry);
        touch(entry.origin);
      } else if (entry.origin === chatId) {
        if (entry.held && isTurnEnd(event)) {
          entry.held = false;
          save();
        }
        touch(chatId);
      }
    }
  }

  function routineFor(chatId) {
    const matches = Object.entries(data.routines).filter(([, entry]) => entry.origin === chatId && entry.mode !== "chat" && !entry.dismissed);
    for (const [routineId, entry] of matches.toReversed()) {
      const routine = store.get(routineId);
      if (routine) return { routine, entry };
    }
    return null;
  }

  function needsYou(runnerChatId) {
    return attentionIn(runnerChatId ? chats.runs?.[runnerChatId] : null);
  }

  /** What the tray above `chatId`'s composer shows, or null when Angelo isn't babysitting a PR it opened. */
  function status(chatId) {
    const found = routineFor(chatId);
    if (!found) return null;
    const { routine, entry } = found;
    const attention = needsYou(entry.runner);
    const runs = store.runs(routine.id);
    const passes = runs.filter((run) => run.status !== "running" && run.status !== "missed");
    const working = runs.find((run) => run.status === "running" && run.chatId && run.chatId === entry.runner);
    const snapshot = store.prSnapshot(routine.id)?.snapshot ?? null;
    const projectPath = projectOfKey(chatId);
    const state = stateOf(entry, {
      attention,
      enabled: routine.enabled,
      ready: ready(routine, entry),
      busy: Boolean(entry.runner && chats.isBusy?.(entry.runner)),
    });
    return {
      routineId: routine.id,
      pr: { number: routine.trigger.number, url: routine.trigger.url },
      state,
      runnerChatId: entry.runner ?? null,
      since: routine.createdAt,
      endedAt: entry.end?.at ?? null,
      level: routine.trigger.settings?.level ?? 3,
      takeOver: settings()?.babysitTakeOver ?? "idle",
      memory: settings()?.babysitMemory !== false && Boolean(port?.memory?.(projectPath)),
      passes: passes.length,
      quiet: passes.filter((run) => run.status === "quiet").map((run) => run.startedAt),
      working: working ? { summary: working.event?.summary ?? null, title: working.title ?? null } : null,
      latest: passes.find((run) => run.status !== "quiet")?.title ?? null,
      attention,
      checks: snapshot ? { total: snapshot.totalChecks ?? 0, failing: snapshot.failingChecks?.length ?? 0, pending: snapshot.pendingChecks ?? 0 } : null,
      approved: snapshot?.reviewDecision === "APPROVED",
      items: entry.items ?? [],
      cwd: session(chatId)?.workspacePath ?? cachedState(projectPath)?.worktrees?.[session(chatId)?.worktree_id]?.path ?? null,
    };
  }

  async function act(chatId, action, input = {}) {
    const found = routineFor(chatId);
    if (!found) throw new Error("Angelo isn't babysitting a PR from this Chat.");
    const { routine, entry } = found;
    if (action === "accept") entry.accepted = true;
    else if (action === "decline") entry.mode = "chat";
    else if (action === "hand-back") entry.held = true;
    else if (action === "resume") entry.held = false;
    else if (action === "dismiss") entry.dismissed = true;
    else if (action === "answer") {
      const attention = needsYou(entry.runner);
      if (attention?.kind !== "question" || attention.requestId !== input.requestId) throw new Error("That question was already answered.");
      await port.answer(entry.runner, input.requestId, input.answers);
      const said = Object.values(input.answers ?? {})
        .flat()
        .join(", ");
      learn(`While babysitting PR #${routine.trigger.number}, Angelo asked: "${attention.question.question}". The developer answered: "${said}".`, chatId);
    } else throw new Error("That isn't something Angelo does with a PR.");
    save();
    changed();
    touch(chatId);
    return status(chatId);
  }

  function forget(routineIds) {
    let any = false;
    for (const id of routineIds)
      if (data.routines[id]) {
        touch(data.routines[id].origin);
        delete data.routines[id];
        any = true;
      }
    if (any) save();
  }

  function snapshotChanged(routine) {
    const entry = entryOf(routine.id);
    if (!entry || entry.mode === "chat" || entry.notified || !isGreen(store.prSnapshot(routine.id)?.snapshot)) return;
    readyNotice(routine, entry);
    touch(entry.origin);
  }

  return {
    createBabysit,
    noteStopped,
    isStop: (reason) => BABYSIT_STOPS.has(reason),
    plan,
    runner,
    observe,
    status,
    act,
    forget,
    snapshotChanged,
    use(next) {
      port = next;
    },
  };
}

module.exports = { createAngeloBabysit, passOutcomes, ANGELO_HINT };
