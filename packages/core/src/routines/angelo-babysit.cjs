const { watchState } = require("./angelo-state.cjs");
const { chatKey, isTurnEnd, projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { isLinkScopeKey } = require("@milagre/shared/chat-scopes");
const { babysitStoppedText } = require("@milagre/shared/babysit");
const { babysitWatchAction } = require("@milagre/shared/angelo-babysit");
const { waitFor } = require("../agents/turn-holds.cjs");
const { validAnswers } = require("../agents/questions.cjs");
const { isGreen, mergeStateReady, mergeWatchedPullRequest, readPullRequestSnapshot } = require("./pull-request-watch.cjs");

const BABYSIT_DEFAULT_DAYS = 30;
const DAY_MS = 864e5;
const BABYSIT_STOPS = new Set(["merged", "closed", "green", "failures", "expired", "own-rule"]);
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
  if (question?.questions?.[0]) return { kind: "question", requestId: question.requestId, questions: question.questions };
  return null;
}

function stateOf({ entry, routine, snapshot }, chats, attention = attentionIn(chats.runs?.[entry.runner])) {
  const end = entry.end?.reason;
  if (end === "merged" || end === "closed") return end;
  if (end && end !== "green") return "ended";
  if (entry.mode === "ask" && !entry.accepted) return "asking";
  if (entry.held) return "held";
  if (attention) return "needs-you";
  if (entry.runner && chats.isBusy?.(entry.runner)) return "working";
  if (readyToMerge(snapshot)) return "ready";
  if (end) return "ended";
  return routine.enabled ? "waiting" : "paused";
}

async function answerRunner(entry, input, request, port, learn) {
  const refused = "That question is no longer waiting for an answer.";
  if (request?.kind !== "question" || request.requestId !== input.requestId) throw new Error(refused);
  const { answers, images } = input;
  if (
    !validAnswers(answers) ||
    (answers !== null &&
      !request.questions.every(({ id, multiSelect }) => {
        const values = answers?.[id];
        return (
          Array.isArray(values) &&
          (multiSelect || values.length <= 1) &&
          (values.some((value) => typeof value === "string" && value.trim()) || images?.[id]?.length)
        );
      }))
  )
    throw new Error("Answer every question before submitting.");
  const summary = request.questions
    .map(({ id, secret }) => {
      if (secret) return "[hidden answer]";
      const count = images?.[id]?.length;
      return [answers?.[id]?.join(", "), count && (count === 1 ? "1 image" : `${count} images`)].filter(Boolean).join(", ");
    })
    .filter(Boolean)
    .join(", ");
  if (!(await port.answer(entry.runner, request.requestId, answers, images, summary))) throw new Error(refused);
  if (!answers) return;
  for (const question of request.questions) {
    const said = answers[question.id].join(", ");
    if (!question.secret && said) learn(`Angelo asked: "${question.question}". The developer answered: "${said}".`, entry.origin, "answer");
  }
}

function chatWorkspace(origin, state) {
  return origin?.workspacePath ?? state?.worktrees?.[origin?.worktree_id]?.path ?? null;
}

function trayHistory(items, passes) {
  const reports = passes
    .filter((run) => run.status === "acted" && !run.chatId && run.summary)
    .map((run) => ({ kind: "left", at: run.endedAt, text: `Reported while you worked in this Chat.\n${run.summary}` }));
  const interrupted = passes
    .filter((run) => run.status === "failed" && /^(cancelled|daemon restarted)\b/.test(run.error) && run.event?.summary)
    .map((run) => ({
      kind: "left",
      at: run.endedAt,
      text: `Pass interrupted. Check for partial work before retrying.\n${run.event.summary}`,
    }));
  return [...items, ...reports, ...interrupted].sort((a, b) => b.at - a.at).slice(0, ITEMS_MAX);
}

function readyToMerge(snapshot) {
  return Boolean(snapshot?.headOid) && mergeStateReady(snapshot.mergeState) && isGreen(snapshot);
}

function trayStatus(found, store, chats, settings, port, cachedState, session) {
  const { routine, entry, snapshot } = found;
  const chatId = entry.origin;
  const attention = attentionIn(chats.runs?.[entry.runner]);
  const runs = store.runs(routine.id);
  const passes = runs.filter((run) => run.status !== "running" && run.status !== "missed");
  const working = runs.find((run) => run.status === "running" && run.chatId && run.chatId === entry.runner);
  const projectPath = projectOfKey(chatId);
  return {
    routineId: routine.id,
    pr: { number: routine.trigger.number, url: routine.trigger.url, repo: routine.trigger.repo, head: snapshot?.headOid ?? null },
    state: stateOf(found, chats, attention),
    paused: !routine.enabled && !routine.completedAt && !entry.end,
    runnerChatId: entry.runner ?? null,
    since: routine.createdAt,
    endedAt: entry.end?.at ?? null,
    stopReason: entry.end?.reason ?? null,
    level: routine.trigger.settings?.level ?? 3,
    takeOver: settings?.babysitTakeOver ?? "idle",
    memory: settings?.babysitMemory !== false && Boolean(port?.memory?.(projectPath)),
    passes: passes.length,
    quiet: passes.filter((run) => run.status === "quiet").map((run) => run.startedAt),
    working: working ? { summary: working.event?.summary ?? null, title: working.title ?? null } : null,
    latest: passes.find((run) => run.status !== "quiet")?.title ?? null,
    attention,
    checks: snapshot ? { total: snapshot.totalChecks ?? 0, failing: snapshot.failingChecks?.length ?? 0, pending: snapshot.pendingChecks ?? 0 } : null,
    approved: snapshot?.reviewDecision === "APPROVED",
    items: trayHistory(entry.items ?? [], passes),
    cwd: chatWorkspace(session(chatId), cachedState(projectPath)),
  };
}

function modeFor({ chatId, onBoard, babysitOn }, angelo) {
  if (onBoard) return angelo?.babysitTasks !== false ? "chat" : null;
  if (!babysitOn) return null;
  if (!angelo?.enabled || !angelo.babysitSidebarChats || isLinkScopeKey(projectOfKey(chatId))) return "chat";
  return angelo.babysitTakeOver === "ask" ? "ask" : "angelo";
}

function runnerHolds(save) {
  const stopping = new WeakMap();
  return {
    resume(entry) {
      const pending = stopping.get(entry);
      if (pending) pending.resume = true;
      else entry.held = false;
    },
    handBack(entry, stop) {
      const current = stopping.get(entry);
      if (current) {
        current.resume = false;
        return current.done;
      }
      if (entry.held) return;
      const pending = { resume: false };
      stopping.set(entry, pending);
      pending.done = stopRunner(entry, stop, pending);
      return pending.done;
    },
  };

  async function stopRunner(entry, stop, pending) {
    entry.held = true;
    try {
      save();
      await stop();
      entry.held = !pending.resume;
    } catch (error) {
      entry.held = false;
      save();
      throw error;
    } finally {
      stopping.delete(entry);
    }
  }
}

function runnerAccess({
  data,
  changed,
  assertWritable,
  store,
  chats,
  archiveRunChat,
  unused,
  settings,
  port,
  touch,
  needsYou,
  save,
  refreshed,
  cachedState,
  openState,
  session,
  turnSettings,
}) {
  const stops = new Map();
  const retiring = new WeakSet();
  const creating = new WeakMap();
  const pendingCleanup = new Set();
  const active = (id) => chats.isBusy?.(id) || chats.startingTurns?.has(id) || chats.turnHolds?.sending(id);
  function workspace(entry) {
    const id = entry.runner && session(entry.runner) ? entry.runner : entry.origin;
    return chatWorkspace(session(id), cachedState(projectOfKey(id))) ?? entry.origin;
  }

  function occupied(entry) {
    return Object.values(data.routines).some(
      (other) => other !== entry && other.runner && (active(other.runner) || needsYou(other.runner)) && workspace(other) === workspace(entry),
    );
  }

  async function createRunner(entry, routine, run) {
    const project = projectOfKey(entry.origin);
    function assertActive() {
      if (data.routines[routine.id] !== entry || retiring.has(entry) || !store.get(routine.id)?.enabled)
        throw new Error("The PR watch stopped during runner creation.");
    }
    assertActive();
    if (creating.has(entry)) throw new Error("The PR runner is already starting.");
    const pending = chats.emptyChat(project, session(entry.origin)?.worktree_id ?? 0, {
      origin: { routineId: routine.id, runId: run.id },
      generatedTitle: `Angelo · PR #${routine.trigger.number}`,
      fresh: true,
      assertActive,
    });
    creating.set(entry, pending);
    try {
      const chatId = chatKey(project, await pending);
      const runners = unused.get(entry) ?? new Map();
      runners.set(chatId, run.id);
      unused.set(entry, runners);
      if (retiring.has(entry)) throw new Error("The PR watch stopped during runner creation.");
      return chatId;
    } finally {
      creating.delete(entry);
    }
  }
  function stopRunner(chatId) {
    if (stops.has(chatId)) return stops.get(chatId);
    const stopped = Promise.resolve(port().stop(chatId)).finally(() => stops.delete(chatId));
    stops.set(chatId, stopped);
    return stopped;
  }

  async function stopAndWait(runner) {
    if (!stops.has(runner) && !active(runner) && !needsYou(runner)) return;
    await stopRunner(runner);
    await waitFor(() => !active(runner) && !needsYou(runner), 30_000, "The PR runner hasn't stopped yet. Try again once it has.");
  }

  function runnerAllowed(id, entry, manual = false) {
    const watch = store.get(id);
    return (
      !retiring.has(entry) && !entry.held && !active(entry.origin) && !occupied(entry) && (watch?.enabled === true || (manual && watch?.completedAt != null))
    );
  }

  function resumePolicy(chatId, current = session(chatId), turn = current?.limitResume?.turn ?? current?.limitTurn?.turn) {
    const owner = current?.routine?.routineId;
    const entry = data.routines[owner];
    const bound = Object.values(data.routines).some((item) => item.runner === chatId);
    if (!bound && !entry && !turn?.guard?.runner) return { allowed: () => true };
    if (
      !entry ||
      entry.runner !== chatId ||
      store.get(owner)?.target.chatId !== entry.origin ||
      projectOfKey(entry.origin) !== projectOfKey(chatId) ||
      !(entry.mode === "angelo" || (entry.mode === "ask" && entry.accepted))
    )
      return { allowed: () => false };
    const target = runnerTarget(chatId, entry.origin, chats, turnSettings);
    const allowed = () =>
      data.routines[owner] === entry &&
      entry.runner === chatId &&
      entry.mode !== "chat" &&
      session(chatId)?.routine?.routineId === owner &&
      Boolean(session(entry.origin)) &&
      runnerAllowed(owner, entry) &&
      target.authorized();
    return {
      allowed,
      permissionMode: target.settings?.permissionMode ?? "ask",
      unclaimed: (sendId) => entry.pendingReset === sendId,
      stage(sendId) {
        entry.pendingReset = sendId;
        save();
      },
      claim(sendId) {
        if (!allowed() || entry.pendingReset !== sendId) return false;
        delete entry.pendingReset;
        try {
          save();
        } catch (error) {
          entry.pendingReset = sendId;
          console.warn("[babysit] could not claim a reset", error.message);
          return false;
        }
        return true;
      },
    };
  }

  async function beforeChatSend(chatId, request = {}) {
    const manual = !request.guard && (!request.canStart || request.queueReleaseToken) && !request.context?.kind && !request.routine;
    for (const [id, entry] of Object.entries(data.routines)) {
      if (!entry.runner) continue;
      if (entry.runner === chatId && !runnerAllowed(id, entry, manual))
        throw Object.assign(new Error("The PR runner is waiting for its Chat."), { busy: true });
      if (entry.origin === chatId) await stopAndWait(entry.runner);
    }
  }

  async function retire(id, remove) {
    const entry = data.routines[id];
    if (pendingCleanup.has(id)) {
      save();
      pendingCleanup.delete(id);
      return false;
    }
    if (!entry) return remove?.();
    assertWritable();
    if (retiring.has(entry)) throw new Error("This PR watch is already being removed.");
    retiring.add(entry);
    try {
      const project = projectOfKey(entry.origin);
      const runners = new Set();
      const pending = creating.get(entry);
      if (pending) await Promise.allSettled([pending]);
      if (store.get(id)?.angelo) {
        const state = cachedState(project) ?? (await openState(project, sessionIdFromKey(entry.origin)));
        for (const chat of Object.values(state.sessions)) {
          if (chat.routine?.routineId === id) runners.add(chatKey(project, chat.id));
        }
      } else if (entry.runner) runners.add(entry.runner);
      for (const runner of runners) {
        await stopAndWait(runner);
        await chats.cancelLimitResume(projectOfKey(runner), sessionIdFromKey(runner), undefined, "retire");
        const runId = unused.get(entry)?.get(runner);
        const owner = session(runner)?.routine;
        if (runId && owner?.hidden === true && owner.routineId === id && owner.runId === runId) await archiveRunChat(runner, runId);
      }
      const removed = remove?.();
      refreshed.delete(id);
      delete data.routines[id];
      try {
        save();
      } catch (error) {
        pendingCleanup.add(id);
        if (removed) changed();
        throw error;
      } finally {
        touch(entry.origin);
      }
      return removed;
    } finally {
      retiring.delete(entry);
    }
  }

  /** What the scheduler does with a pass of `routine`: null runs it in its own Chat as always. */
  function plan(routine) {
    const entry = data.routines[routine.id];
    if (!entry) return routine.angelo ? { hold: true } : null;
    if (retiring.has(entry) || entry.origin !== routine.target.chatId || !["chat", "ask", "angelo"].includes(entry.mode)) return { hold: true };
    if (entry.mode === "chat") return null;
    if ((entry.mode === "ask" && !entry.accepted) || entry.held || chats.turnHolds?.sending(entry.origin) || occupied(entry)) return { hold: true };
    const memory = settings()?.babysitMemory === false ? "" : (port()?.memory?.(projectOfKey(entry.origin)) ?? "");
    return {
      whileBusy: entry.mode === "angelo" && settings()?.babysitTakeOver === "now",
      reported: () => touch(entry.origin),
      prompt: `${ANGELO_HINT}${memory}`,
    };
  }

  return { beforeChatSend, resumePolicy, stopAndWait, retire, plan, createRunner };
}

function runnerTarget(chatId, origin, chats, turnSettings) {
  const settings = turnSettings(origin);
  const revision = chats.writeMode?.revision(origin);
  const authorized = () =>
    !chats.writeMode?.pending(origin) && chats.writeMode?.revision(origin) === revision && turnSettings(origin)?.permissionMode === settings?.permissionMode;
  return { chatId, settings, authorized };
}

function trayActions({ data, store, chats, refreshed, settings, port, cachedState, session, needsYou, read, merge, now, save, changed, touch }) {
  const unsavedMerges = new WeakSet();
  function persistMerge(routine, entry) {
    try {
      if (!store.get(routine.id)?.completedAt) store.complete(routine.id, "merged");
      save();
      unsavedMerges.delete(entry);
    } catch (cause) {
      unsavedMerges.add(entry);
      throw new Error("GitHub merged the PR, but Milagre couldn't save the result. " + cause.message, { cause });
    } finally {
      changed();
      touch(entry.origin);
    }
  }

  function completedTrays() {
    return Object.entries(data.routines).flatMap(([id, entry]) => {
      if (entry.mode === "chat" || entry.dismissed) return [];
      const routine = store.get(id);
      if (!routine?.angelo || !routine.completedAt) return [];
      if (unsavedMerges.has(entry)) return [routine];
      return routine.completedReason === "green" && (!entry.end || entry.end.reason === "green") ? [routine] : [];
    });
  }

  function routineFor(chatId) {
    let best = null;
    for (const [id, entry] of Object.entries(data.routines).toReversed()) {
      if (entry.origin !== chatId || entry.mode === "chat" || entry.dismissed) continue;
      const routine = store.get(id);
      if (!routine?.angelo) continue;
      const snapshot = refreshed.has(id) ? refreshed.get(id) : store.prSnapshot(id)?.snapshot;
      const live = !entry.end && !routine.completedAt;
      const actionable = live || (entry.end?.reason === "green" && readyToMerge(snapshot));
      const rank = !actionable ? 0 : needsYou(entry.runner) ? 4 : entry.mode === "ask" && !entry.accepted ? 3 : readyToMerge(snapshot) ? 2 : 1;
      if (!best || rank > best.rank) best = { routine, entry, snapshot, rank };
    }
    return best;
  }

  /** What the tray above `chatId`'s composer shows, or null when Angelo isn't babysitting a PR it opened. */
  function status(chatId) {
    const found = routineFor(chatId);
    if (!found) return null;
    return trayStatus(found, store, chats, settings(), port(), cachedState, session);
  }

  async function mergeReady(routine, entry, input, snapshotChanged) {
    const confirmed = () => {
      const current = status(entry.origin);
      const pr = current?.pr;
      if (
        current?.routineId !== routine.id ||
        current.state !== "ready" ||
        !pr.head ||
        pr.head !== input.head ||
        pr.repo !== input.repo ||
        pr.number !== input.number
      )
        throw new Error("The PR changed. Check it again before merging.");
      return pr;
    };
    const pr = confirmed();
    const fresh = await read(pr, { confirming: true });
    confirmed();
    if (!readyToMerge(fresh) || fresh.headOid !== pr.head) {
      snapshotChanged(routine, fresh, true);
      throw new Error("The PR changed. Check it again before merging.");
    }
    await merge(pr);
    entry.end = { reason: "merged", at: now() };
    persistMerge(routine, entry);
    return status(entry.origin);
  }

  return { completedTrays, routineFor, status, mergeReady, unsavedMerges, persistMerge };
}

function trayObserver({ data, chats, replyText, now, save, readyNotice, touch, holds, unused }) {
  return function observe(chatId, event) {
    if (event?.type === "message-sent") {
      for (const entry of Object.values(data.routines)) unused.get(entry)?.delete(chatId);
      return;
    }
    if (!SIGNALS.has(event?.type)) return;
    let origin;
    try {
      for (const entry of Object.values(data.routines)) {
        if (entry.runner === chatId) {
          if (chats.turns?.get(chatId)?.guard?.runner) {
            origin = entry.origin;
            if (event.type === "turn-completed" && !event.limitResumeAborted) collectPass(entry, replyText, now, save);
          }
          readyNotice(entry.origin);
          touch(entry.origin);
        } else if (entry.origin === chatId) {
          if (entry.held && isTurnEnd(event)) {
            holds.resume(entry);
            save();
            readyNotice(chatId);
          }
          touch(chatId);
        }
      }
    } catch (error) {
      console.warn("[babysit] observe failed", error);
    }
    return origin;
  };
}

function collectPass(entry, replyText, now, save) {
  const items = passOutcomes(replyText(entry.runner), now());
  if (!items.length) return;
  entry.items = [...items, ...(entry.items ?? [])].slice(0, ITEMS_MAX);
  save();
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
  archiveRunChat,
  replyText,
  checkTarget,
  chatSettings,
  openState,
  merge = mergeWatchedPullRequest,
  read = readPullRequestSnapshot,
  keepTarget,
  track,
  changed,
  emit = () => {},
  cachedState,
  notifyWaiting = () => {},
  now = Date.now,
}) {
  const { data, save, savePatch, assertWritable } = watchState(file, store);
  const refreshed = new Map();
  let port = null;
  const settings = () => port?.settings?.() ?? null;
  const entryOf = (routineId) => data.routines[routineId] ?? null;
  const session = (chatId) => cachedState(projectOfKey(chatId))?.sessions?.[sessionIdFromKey(chatId)];

  const holds = runnerHolds(save);
  const unsaved = new WeakSet();
  const unused = new WeakMap();
  const touch = (chatId) => emit("babysit:changed", { chatId });

  const { beforeChatSend, resumePolicy, stopAndWait, retire, plan, createRunner } = runnerAccess({
    data,
    changed,
    assertWritable,
    store,
    chats,
    archiveRunChat,
    unused,
    settings,
    port: () => port,
    touch,
    needsYou,
    save,
    refreshed,
    cachedState,
    openState,
    session,
    turnSettings,
  });

  async function createBabysit({ chatId, url, repo, number, settings: babysit, onBoard = false, babysitOn = true }) {
    const mode = modeFor({ chatId, onBoard, babysitOn }, settings());
    if (!mode) return null;
    if (mode !== "chat") assertWritable();
    const target = await checkTarget({ kind: "chat", chatId });
    const days = babysit.stopAfterDays?.on ? babysit.stopAfterDays.days : BABYSIT_DEFAULT_DAYS;
    const name = `Babysit PR #${number}`;
    const routine = store.create({
      name,
      angelo: mode !== "chat",
      prompt: name,
      trigger: { kind: "pull-request", url, repo, number, settings: { ...babysit } },
      target,
      createdBy: { kind: "agent", chatId: target.chatId },
      expiresAt: now() + days * DAY_MS,
    });
    if (mode !== "chat") {
      data.routines[routine.id] = { origin: target.chatId, mode, items: [] };
      try {
        save();
      } catch (error) {
        delete data.routines[routine.id];
        store.remove(routine.id);
        throw error;
      }
    }
    changed();
    await keepTarget(routine);
    touch(target.chatId);
    return routine;
  }

  function noteStopped(routine, reason) {
    if (routine?.trigger?.kind !== "pull-request" || routine.target?.kind !== "chat") return;
    const entry = entryOf(routine.id);
    if (entry && entry.mode !== "chat") {
      if (!store.get(routine.id)) return;
      entry.end = { reason, at: now() };
      save();
      readyNotice(entry.origin);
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

  function readyNotice(chatId) {
    if (settings()?.babysitNotifyReady === false) return;
    const found = routineFor(chatId);
    if (!found || found.entry.notified || status(chatId)?.state !== "ready") return;
    const { routine, entry } = found;
    savePatch(routine.id, { notified: true });
    notifyWaiting({
      chatId: entry.origin,
      requestId: `babysit-ready:${routine.id}`,
      title: `PR #${routine.trigger.number} is ready to merge`,
      body: "Angelo babysat it; merge it from its Chat.",
    });
  }

  /** Angelo's runner Chat for `routine`, made in the origin's Worktree on its first pass or after it was archived. */
  async function runner(routine, run) {
    const entry = entryOf(routine.id);
    if (!entry) throw new Error("This PR watch has been removed.");
    const origin = routine.target.chatId;
    if (!session(origin)) await openState(projectOfKey(origin), sessionIdFromKey(origin));
    const current = entry.runner ? session(entry.runner) : null;
    if (!current || current.archived || current.routine?.routineId !== routine.id || projectOfKey(entry.runner) !== projectOfKey(origin)) {
      entry.runner = await createRunner(entry, routine, run);
      delete entry.pendingReset;
      unsaved.add(entry);
    }
    if (unsaved.has(entry)) {
      save();
      unsaved.delete(entry);
      touch(origin);
    }
    learnReviews(run, origin);
    return runnerTarget(entry.runner, origin, chats, turnSettings);
  }

  function turnSettings(origin) {
    const latest = chats.turnSettings?.(origin) ?? chatSettings?.(origin);
    const mode = session(origin)?.permissionMode;
    return latest?.provider ? { ...latest, ...(mode ? { permissionMode: mode } : {}) } : null;
  }

  function learn(text, chatId, source) {
    if (!text || settings()?.babysitLearn !== true) return;
    Promise.resolve(port?.learn?.(text, projectOfKey(chatId), source)).catch((error) => console.warn("[babysit] couldn't learn from a pass", error));
  }

  function learnReviews(run, origin) {
    for (const line of String(run.event?.summary ?? "").split("\n"))
      if (REVIEW_LINE.test(line.trim())) learn(`A code review comment on the developer's PR. ${line.trim()}`, origin, "review");
  }

  function needsYou(runnerChatId) {
    return attentionIn(runnerChatId ? chats.runs?.[runnerChatId] : null);
  }

  const { completedTrays, routineFor, status, mergeReady, unsavedMerges, persistMerge } = trayActions({
    data,
    store,
    chats,
    refreshed,
    settings,
    port: () => port,
    cachedState,
    session,
    needsYou,
    read,
    merge,
    now,
    save,
    changed,
    touch,
  });

  async function act(chatId, action, input = {}) {
    const found = routineFor(chatId);
    if (!found || input.routineId !== found.routine.id) throw new Error("This PR is no longer in the tray.");
    const { routine, entry } = found;
    assertWritable();
    let patch;
    if (action === "accept" || action === "decline") {
      if (stateOf(found, chats) !== "asking") throw new Error("This watch is no longer waiting for your decision.");
      patch = action === "accept" ? { accepted: true } : { mode: "chat" };
    } else if (action === "hand-back") await holds.handBack(entry, () => entry.runner && stopAndWait(entry.runner));
    else if (action === "resume") holds.resume(entry);
    else if (action === "dismiss") {
      if (!routine.completedAt || babysitWatchAction({ state: stateOf(found, chats) }) !== "dismiss")
        throw new Error("Only a finished watch can be dismissed.");
      patch = { dismissed: true };
    } else if (action === "answer") await answerRunner(entry, input, needsYou(entry.runner), port, learn);
    else if (action === "merge") return mergeReady(routine, entry, input, snapshotChanged);
    else throw new Error("That isn't something Angelo does with a PR.");
    if (patch) savePatch(routine.id, patch);
    else save();
    changed();
    readyNotice(chatId);
    touch(chatId);
    return status(chatId);
  }

  function snapshotChanged(routine, snapshot, ending) {
    const entry = entryOf(routine.id);
    if (unsavedMerges.has(entry)) return persistMerge(routine, entry);
    if (!entry || entry.mode === "chat" || entry.dismissed || (entry.end && entry.end.reason !== "green")) return;
    if (ending) {
      if (!entry.end && routine.completedReason === "green") entry.end = { reason: "green", at: routine.completedAt };
      if (snapshot?.state === "MERGED" || snapshot?.state === "CLOSED") {
        const reason = snapshot.state.toLowerCase();
        if (!routine.completedAt) store.complete(routine.id, reason);
        else noteStopped(routine, reason);
        return;
      }
      refreshed.set(routine.id, snapshot && { ...snapshot, comments: [] });
      if (!routine.completedAt && isGreen(snapshot) && !store.prSnapshot(routine.id)) return;
    } else refreshed.delete(routine.id);
    readyNotice(entry.origin);
    touch(entry.origin);
  }

  return {
    completedTrays,
    removedBindings: Object.keys(data.routines).filter((id) => store.wasRemoved?.(id)),
    beforeChatSend,
    resumePolicy,
    ownsStopRule(chatId, routine) {
      const entry = entryOf(routine?.id);
      return Boolean(
        routine?.completedAt == null &&
        entry?.runner === chatId &&
        entry.mode !== "chat" &&
        routine?.trigger?.settings?.ownRule &&
        routine.trigger.settings.ownRuleText?.trim(),
      );
    },
    createBabysit,
    noteStopped,
    isStop: (reason) => BABYSIT_STOPS.has(reason),
    plan,
    runner,
    observe: trayObserver({ data, chats, replyText, now, save, readyNotice, touch, holds, unused }),
    status,
    act,
    retire,
    snapshotChanged,
    use(next) {
      port = next;
    },
  };
}

module.exports = { createAngeloBabysit, passOutcomes, ANGELO_HINT };
