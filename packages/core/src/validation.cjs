const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { isLinkScopeKey } = require("@milagre/shared/chat-scopes");
const { VALIDATION_LIMITS, validationAgentNote, validationStatus, validationText } = require("@milagre/shared/validation");
const { runSetupCommand, outputTail } = require("./worktree-setup.cjs");
const { changedFiles, codeState, codeSummary, createValidationStore, updateChatNote } = require("./validation-state.cjs");

const COMMAND_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_LOG = 2 * 1024 * 1024;
const RECHECK_MS = 3000;
const HOST_STOPPED = "Milagre stopped while it ran";

function resultOf(command, outcome, timeoutMs) {
  const base = { ...command, durationMs: outcome.durationMs, exitCode: outcome.exitCode ?? null, signal: outcome.signal ?? null };
  const tail = outputTail(outcome.output, VALIDATION_LIMITS.tailLines).slice(-VALIDATION_LIMITS.tailChars);
  const withTail = tail ? { ...base, tail } : base;
  if (outcome.status === "done") return { ...withTail, status: "passed" };
  if (outcome.status === "timed-out") return { ...withTail, status: "interrupted", reason: `timed out after ${Math.round(timeoutMs / 60000)} min` };
  if (outcome.status === "cancelled") return { ...withTail, status: "interrupted", reason: "stopped" };
  return { ...withTail, status: "failed", ...(outcome.error ? { reason: `couldn't start: ${outcome.error}` } : {}) };
}

/** Streams a command's output to its log file, up to 2 MB. */
async function openLog(file) {
  const handle = await fs.open(file, "w", 0o600);
  let size = 0;
  let writes = Promise.resolve();
  let failure;
  return {
    write(text) {
      if (size >= MAX_LOG) return;
      const chunk = Buffer.from(text).subarray(0, MAX_LOG - size);
      size += chunk.length;
      const full = size >= MAX_LOG ? Buffer.concat([chunk, Buffer.from("\n… log truncated at 2 MB\n")]) : chunk;
      writes = writes
        .then(() => !failure && handle.writeFile(full))
        .catch((error) => {
          failure = error;
        });
    },
    async close() {
      await writes;
      await handle.close();
      if (failure) throw failure;
      return size;
    },
  };
}

const matches = (runId) => (message) => message.context?.kind === "validation" && message.context.runId === runId;

function interrupt(context, reason) {
  const results = context.results.map((item) => {
    if (item.status === "running") return { ...item, status: "interrupted", reason };
    return item.status === "queued" ? { ...item, status: "not-run" } : item;
  });
  return { ...context, results, status: "interrupted", reason };
}

async function unlessAborted(signal, work, fallback) {
  let quit;
  const aborted = new Promise((resolve) => (quit = () => resolve(fallback)));
  signal.addEventListener("abort", quit, { once: true });
  try {
    if (signal.aborted) return fallback;
    const job = work();
    job.catch(() => {});
    return await Promise.race([job, aborted]);
  } finally {
    signal.removeEventListener("abort", quit);
  }
}

/** The Worktrees a Chat validates: its own, or each member Worktree a Link Chat owns, with that member's Project. */
async function worktreesOf(states, chatId) {
  const scope = typeof chatId === "string" ? projectOfKey(chatId) : null;
  if (!scope) throw new Error("Choose a Chat to validate.");
  if (isLinkScopeKey(scope)) {
    const session = (await states.get(scope))?.sessions[sessionIdFromKey(chatId)];
    const members = (session?.worktrees ?? [])
      .filter((member) => !member.borrowed)
      .map((member) => ({
        projectPath: member.projectPath,
        cwd: member.worktreePath,
        project: member.projectName ?? path.basename(member.projectPath),
      }));
    if (!members.length) throw new Error("This Chat has no Worktree to validate yet. It gets one in a Project the first time it changes it.");
    return members;
  }
  const context = await states.executionContext(scope, sessionIdFromKey(chatId), { readOnly: true });
  if (!context.cwd) throw new Error("This Chat has no Worktree to validate.");
  return [{ projectPath: scope, cwd: context.cwd }];
}

/**
 * The Worktrees of `chatId` to validate. In a Link Chat, the members whose Project has commands and, for a run after a
 * task, has "Run after each task" on. Throws when none qualifies.
 */
async function validatedWorktrees(states, settings, chatId, trigger) {
  const worktrees = await worktreesOf(states, chatId);
  const state = await states.get(projectOfKey(chatId));
  const session = state?.sessions[sessionIdFromKey(chatId)];
  if (session?.readOnlyReason || state?.releasedAt || state?.adoptionPending)
    throw new Error(session?.readOnlyReason ?? "This Chat is read-only, so it can't run validation.");
  if (!isLinkScopeKey(projectOfKey(chatId))) return worktrees;
  const chosen = [];
  for (const worktree of worktrees) {
    const { commands: list, afterTask } = await settings().getValidation(worktree.projectPath);
    if (list.length && (trigger !== "task" || afterTask)) chosen.push(worktree);
  }
  if (!chosen.length) throw new Error("No Project of this Chat has validation commands. Add them in Settings › Project › Validation.");
  return chosen;
}

/**
 * Runs a Project's validation commands in a Chat's Worktree and records each result as a note in the Chat
 * (`context.kind: "validation"`). Results come only from the exit codes of commands Milagre ran. A run's code state stays
 * recorded until the Worktree changes, when its note is marked out of date.
 */
function createValidations({
  directory,
  settings,
  states,
  chats,
  git,
  tell = () => {},
  taskCommands = async () => [],
  run = runSetupCommand,
  timeoutMs = COMMAND_TIMEOUT_MS,
  now = Date.now,
  changing = () => false,
}) {
  const store = createValidationStore(directory);
  const active = new Map();
  const lastCheck = new Map();
  const epochs = new Map();
  const starting = new Map();
  const updateNote = (chatId, match, change) => updateChatNote(chats, chatId, match, change);

  async function publish(chatId, context) {
    const body = validationText(context);
    if (!(await updateNote(chatId, matches(context.runId), () => ({ body, context })))) await chats.addNote(chatId, { body, context });
  }

  /** The Project's commands, then the rule checks of the Angelo task the Chat belongs to. */
  async function commandsFor(projectPath, chatId) {
    const { commands } = await settings().getValidation(projectPath);
    const extra = (await taskCommands(chatId, commands)).filter((command) => !commands.includes(command));
    const all = [...commands, ...extra];
    if (!all.length) throw new Error("This Project has no validation commands. Add them in Settings › Project › Validation.");
    return all;
  }

  /** Records a run that didn't start, such as an automatic run in Ask mode. */
  async function notRun(chatId, { trigger, reason }) {
    const recorded = [];
    for (const { projectPath, cwd, project } of await validatedWorktrees(states, settings, chatId, trigger)) {
      const commands = await commandsFor(projectPath, chatId);
      const results = commands.map((command) => ({ ...command, status: "not-run" }));
      const context = {
        kind: "validation",
        runId: randomUUID(),
        status: "not-run",
        trigger,
        startedAt: now(),
        worktreePath: cwd,
        ...(project ? { project } : {}),
        reason,
        results,
      };
      await publish(chatId, context);
      recorded.push(context);
    }
    return recorded;
  }

  const publishAll = (entry, context) => Promise.all([...entry.chats].map((chatId) => publish(chatId, context)));

  async function execute(entry, cwd, context, commands, signal) {
    const { results } = context;
    const update = () => publishAll(entry, { ...context, results: results.map((result) => ({ ...result })) });
    await update();
    for (const [index, command] of commands.entries()) {
      if (signal.aborted) {
        results[index] = { ...command, status: "not-run" };
        continue;
      }
      results[index] = { ...command, status: "running" };
      await update();
      const log = await openLog(store.logFile(context.runId, index));

      try {
        const outcome = await run({ command: command.command, cwd: path.join(cwd, command.cwd), timeoutMs, signal, onOutput: log.write });
        results[index] = resultOf(command, outcome, timeoutMs);
      } finally {
        results[index].hasLog = (await log.close()) > 0;
      }
      await update();
    }
  }

  async function perform(entry, { chatId, cwd, project, commands, trigger }) {
    const { runId, controller } = entry;
    const before = await codeState(git, cwd).catch(() => null);
    const context = {
      kind: "validation",
      runId,
      status: "running",
      trigger,
      startedAt: now(),
      worktreePath: cwd,
      ...(project ? { project } : {}),
      ...(before ? { code: codeSummary(before) } : {}),
      results: commands.map((command) => ({ ...command, status: "queued" })),
    };
    let final;
    try {
      await store.writeRun(runId, { chatId, chatIds: [...entry.chats], status: "running", startedAt: context.startedAt });
      await execute(entry, cwd, context, commands, controller.signal);
      const stopped = controller.signal.aborted;
      final = {
        ...context,
        status: validationStatus(context.results, { interrupted: stopped }),
        endedAt: now(),
        ...(stopped ? { reason: entry.reason ?? "Stopped" } : {}),
      };
      const after = before ? await codeState(git, cwd).catch(() => null) : null;
      if (before && after && after.digest !== before.digest) final.stale = { at: now(), files: await changedFiles(git, cwd, before, after) };
      if (before && !final.stale) {
        const joined = [...entry.chats];
        await store.updateFresh((list) => [
          ...list.filter((item) => !(joined.includes(item.chatId) && item.worktree === cwd)),
          ...joined.map((id) => ({ chatId: id, runId, worktree: cwd, state: before })),
        ]);
      }
      await publishAll(entry, final);
    } catch (error) {
      final = { ...interrupt(context, `Milagre couldn't complete validation: ${error.message}`), endedAt: now() };
      await publishAll(entry, final);
    }
    await store.writeRun(runId, { chatId, chatIds: [...entry.chats], status: final.status, startedAt: final.startedAt, endedAt: final.endedAt });
    if (trigger !== "agent") tell(chatId, validationAgentNote(final));
    return final;
  }

  /**
   * Starts a run in each Worktree the Chat validates, or joins the one already running there. Each `done` resolves with
   * that Worktree's final record.
   */
  async function start(chatId, { trigger }) {
    if (!epochs.has(chatId)) epochs.set(chatId, new AbortController());
    const signal = epochs.get(chatId).signal;
    const pending = (async () => {
      const runs = [];
      const worktrees = await validatedWorktrees(states, settings, chatId, trigger);
      if (worktrees.some((worktree) => changing(worktree.cwd))) throw new Error("This Worktree is changing Chat mode. Try again when it finishes.");
      for (const worktree of worktrees) {
        const started = await startIn(chatId, worktree, { trigger, signal });
        if (!started) break;
        runs.push(started);
      }
      return runs;
    })();
    const mine = starting.get(chatId) ?? new Set();
    starting.set(chatId, mine.add(pending));
    try {
      return await pending;
    } finally {
      mine.delete(pending);
    }
  }

  async function startIn(chatId, { projectPath, cwd, project }, { trigger, signal }) {
    await unlessAborted(signal, async () => {
      if ((await taskCommands(chatId, [])).length) while (active.has(cwd)) await active.get(cwd).done.catch(() => {});
    });
    if (signal.aborted) return null;
    let entry = active.get(cwd);
    if (!entry) {
      entry = { runId: randomUUID(), chatId, chats: new Set([chatId]), controller: new AbortController(), commands: commandsFor(projectPath, chatId) };
      active.set(cwd, entry);
      entry.done = unlessAborted(entry.controller.signal, () => entry.commands, [])
        .then((commands) => perform(entry, { chatId, cwd, project, commands, trigger }))
        .finally(() => {
          active.delete(cwd);
          void store.prune(new Set([...active.values()].map((item) => item.runId))).catch(() => {});
        });
      void entry.done.catch((error) => console.warn("Milagre couldn't finish validation:", error.message));
    }
    entry.chats.add(chatId);
    await unlessAborted(signal, () => entry.commands);
    return { runId: entry.runId, chatId: entry.chatId, done: entry.done };
  }

  async function stop(chatId, runId, reason = "Stopped") {
    const entry = [...active.values()].find((item) => item.runId === runId && item.chats.has(chatId));
    if (!entry) return false;
    entry.reason = reason;
    entry.controller.abort();
    await entry.done.catch(() => {});
    return true;
  }

  async function release(chatId, reason) {
    const mine = [...active.values()].filter((entry) => entry.chats.has(chatId));
    await Promise.all(mine.map((entry) => (entry.chats.size === 1 ? stop(chatId, entry.runId, reason) : entry.chats.delete(chatId))));
  }

  async function cancelChat(chatId, reason = "The Chat was closed") {
    epochs.get(chatId)?.abort();
    epochs.delete(chatId);
    await Promise.all([...(starting.get(chatId) ?? [])].map((pending) => pending.catch(() => {})));
    starting.delete(chatId);
    await release(chatId, reason);
    await store.updateFresh((list) => (list.some((item) => item.chatId === chatId) ? list.filter((item) => item.chatId !== chatId) : list));
  }

  /** Marks this Worktree's recorded runs out of date when its code changed since they ran. */
  async function recheck(worktreePath, { force = false } = {}) {
    if (!worktreePath || active.has(worktreePath)) return 0;
    if (!force && now() - (lastCheck.get(worktreePath) ?? -Infinity) < RECHECK_MS) return 0;
    lastCheck.set(worktreePath, now());
    const watched = (await store.fresh()).filter((item) => item.worktree === worktreePath);
    if (!watched.length) return 0;
    const current = await codeState(git, worktreePath).catch(() => null);
    const changed = current ? watched.filter((item) => item.state.digest !== current.digest) : [];
    for (const item of changed) {
      const stale = { at: now(), files: await changedFiles(git, worktreePath, item.state, current) };
      await updateNote(item.chatId, matches(item.runId), (message) => ({ context: { ...message.context, stale } }));
    }
    if (changed.length) {
      const staleIds = new Set(changed.map((item) => item.runId));
      await store.updateFresh((list) => list.filter((item) => !staleIds.has(item.runId)));
    }
    return changed.length;
  }

  async function recheckChat(chatId, options) {
    const found = await worktreesOf(states, chatId).catch(() => []);
    let changed = 0;
    for (const { cwd } of found) changed += await recheck(cwd, options);
    return changed;
  }

  async function readLog(chatId, runId, index) {
    if (!store.validId(runId) || !Number.isSafeInteger(index) || index < 0) throw new Error("Choose a validation run.");
    const record = await store.readRun(runId);
    if (!record || !(record.chatIds ?? [record.chatId]).includes(chatId)) throw new Error("That validation log is gone.");
    return { text: await fs.readFile(store.logFile(runId, index), "utf8").catch(() => "") };
  }

  /** Runs a host left running when it stopped are recorded as interrupted, never passed. */
  async function recover() {
    for (const runId of await store.runIds()) {
      const record = await store.readRun(runId);
      if (record?.status !== "running" || [...active.values()].some((entry) => entry.runId === runId)) continue;
      let status = "interrupted";
      await updateNote(record.chatId, matches(runId), (message) => {
        if (message.context.status !== "running") {
          status = message.context.status;
          return {};
        }
        const context = interrupt(message.context, HOST_STOPPED);
        return { body: validationText(context), context };
      });
      await store.writeRun(runId, { ...record, status });
    }
  }

  /** The latest recorded run of each Worktree the Chat validated, oldest Worktree first. */
  async function latest(chatId) {
    const messages = await states.chatMessages(projectOfKey(chatId), [sessionIdFromKey(chatId)]);
    const byWorktree = new Map();
    for (const message of Array.isArray(messages) ? messages : [])
      if (message.context?.kind === "validation") byWorktree.set(message.context.worktreePath, message.context);
    return [...byWorktree.values()];
  }

  return {
    start,
    notRun,
    stop,
    cancelChat,
    busy: (chatId) => Boolean(starting.get(chatId)?.size) || [...active.values()].some((entry) => entry.chats.has(chatId)),
    recheck,
    recheckChat,
    log: readLog,
    recover,
    latest,
    worktreesOf: (chatId) => worktreesOf(states, chatId),
    stopAll: () => Promise.all([...active.values()].map((entry) => stop([...entry.chats][0], entry.runId, HOST_STOPPED))),
  };
}

module.exports = { createValidations, COMMAND_TIMEOUT_MS };
