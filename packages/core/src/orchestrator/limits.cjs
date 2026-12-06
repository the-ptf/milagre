const { pickAccount, roleById } = require("@milagre/shared/orchestrator");
const { providerName } = require("@milagre/shared/providers");
const { resetTime } = require("@milagre/shared/usage-limit");

const UNKNOWN_RESET_MS = 60 * 60_000;

function soonest(limits) {
  const known = limits.filter((limit) => Number.isFinite(Date.parse(limit.resetsAt ?? "")));
  return known.sort((a, b) => Date.parse(a.resetsAt) - Date.parse(b.resetsAt))[0] ?? limits[0] ?? null;
}

function listed(names) {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** What Angelo says when no account it may use has room for a task: which providers are full and when the first resets. */
function outOfLimitText(limits, title, now = new Date()) {
  const names = [...new Set(limits.map((limit) => providerName(limit.provider)))];
  const first = soonest(limits);
  const reset = first ? resetTime(first.resetsAt, now) : null;
  const when = reset ? `${providerName(first.provider)} resets at ${reset}.` : "Try again once one resets.";
  return `Out of usage limit: every ${listed(names)} account Angelo can use is at its limit, so ${title} can't start. ${when}`;
}

/** Marks the task with the first provider to reset and returns the error that tells the owner they are out of limit. */
function outOfLimitError({ store, taskId, limits, title, now }) {
  const first = soonest(limits);
  store.updateTask(taskId, () => ({ limit: { provider: first.provider, resetsAt: first.resetsAt ?? null } }));
  return new Error(outOfLimitText(limits, title, new Date(now())));
}

/** Picks an account per provider, skipping ones that are full or whose task Chats hit a usage limit until they reset. */
function createAccounts({ ports, settings, now }) {
  const limits = new Map();
  const keyOf = (provider, accountId) => `${provider}\n${accountId ?? ""}`;

  function limitedUntil(provider, accountId) {
    const until = limits.get(keyOf(provider, accountId));
    if (until === undefined) return null;
    if (until > now()) return until;
    limits.delete(keyOf(provider, accountId));
    return null;
  }

  /**
   * `limited` steers the task to another provider; `full` says the picked account is known to be out of room, from a
   * recorded limit or a full usage window, rather than only unlisted while every listed account is full.
   */
  async function chooseAccount(provider, projectPath) {
    const projectAccountId = ports.selectedAccount(provider, projectPath);
    const usage = await ports.accountUsage().catch(() => []);
    const accounts = usage
      .filter((entry) => entry.provider === provider)
      .map((entry) => {
        const until = limitedUntil(provider, entry.accountId);
        const atLimit = entry.usedPercent >= 100;
        const resetsAt = until !== null ? new Date(until).toISOString() : atLimit ? (entry.resetsAt ?? null) : null;
        return { id: entry.accountId, usedPercent: entry.usedPercent, limited: atLimit || until !== null, resetsAt };
      });
    const picked = pickAccount({ mode: settings().account, accounts, projectAccountId });
    const entry = accounts.find((account) => account.id === picked.accountId);
    const recorded = limitedUntil(provider, picked.accountId);
    const full = Boolean(entry?.limited) || recorded !== null;
    const allLimited = accounts.length > 0 && accounts.every((account) => account.limited);
    const resetsAt = soonest(
      [...accounts.filter((account) => account.limited), ...(recorded !== null ? [{ resetsAt: new Date(recorded).toISOString() }] : [])].map((account) => ({
        provider,
        resetsAt: account.resetsAt,
      })),
    )?.resetsAt;
    return { ...picked, limited: allLimited || full, full, resetsAt: resetsAt ?? null };
  }

  /**
   * The role itself when its provider has room, else the first role on another provider that does. `exhausted` lists
   * every provider tried when each one's account is known to be full, so the task can't start anywhere.
   */
  async function roleWithRoom(role, projectPath) {
    const account = await chooseAccount(role.provider, projectPath);
    if (!account.limited) return { role, account, reason: null, exhausted: null };
    const tried = [{ provider: role.provider, account }];
    for (const other of settings().roles) {
      if (!other.provider || !other.model || tried.some((entry) => entry.provider === other.provider)) continue;
      const otherAccount = await chooseAccount(other.provider, projectPath);
      if (!otherAccount.limited)
        return {
          role: other,
          account: otherAccount,
          reason: `${providerName(role.provider)} is at its usage limit, so ${other.name} took it`,
          exhausted: null,
        };
      tried.push({ provider: other.provider, account: otherAccount });
    }
    const exhausted = tried.every((entry) => entry.account.full)
      ? tried.map((entry) => ({ provider: entry.provider, resetsAt: entry.account.resetsAt }))
      : null;
    return { role, account, reason: null, exhausted };
  }

  function record(provider, accountId, resetsAt) {
    const until = Date.parse(resetsAt ?? "");
    limits.set(keyOf(provider, accountId), Number.isFinite(until) && until > now() ? until : now() + UNKNOWN_RESET_MS);
  }

  return { chooseAccount, roleWithRoom, record };
}

/**
 * Watches task Chats: a limit on a task's first turn moves it once to an account with room, or tells the owner they
 * are out of limit when none has any; a limit after the task did some work is shown on its card.
 */
function createLimitWatch({ store, accounts, settings, taskFor, isStarting, restart, say, now }) {
  const worked = new Set();
  const moving = new Set();
  /** An analysis keeps the model the owner chose, so only another account of its provider can take it. */
  async function roomFor(task, provider) {
    if (!task.analysis) return accounts.roleWithRoom(roleById(settings().roles, task.role) ?? { provider }, task.projectPath);
    const account = await accounts.chooseAccount(provider, task.projectPath);
    return { role: { id: task.role }, account, reason: null, exhausted: account.full ? [{ provider, resetsAt: account.resetsAt }] : null };
  }
  return {
    forget: (taskId) => worked.delete(taskId),
    observe(chatKey, event) {
      if (event.type !== "turn-completed" && event.type !== "turn-failed" && event.type !== "turn-started") return;
      const task = taskFor(chatKey);
      if (!task) return;
      if (event.type === "turn-started") {
        if (task.limit) store.updateTask(task.id, () => ({ limit: null }));
        return;
      }
      if (event.type === "turn-completed" || !event.limit) {
        worked.add(task.id);
        return;
      }
      accounts.record(event.limit.provider, task.accountId, event.limit.resetsAt);
      store.updateTask(task.id, () => ({ limit: { provider: event.limit.provider, resetsAt: event.limit.resetsAt ?? null } }));
      if (worked.has(task.id) || isStarting(task.id) || moving.has(task.id)) return;
      moving.add(task.id);
      void (async () => {
        const roomy = await roomFor(task, event.limit.provider);
        if (!roomy.account.limited)
          return restart(task, {
            projectPath: task.projectPath,
            role: roomy.role.id,
            title: task.title,
            reason: task.reason.project,
            roleReason: roomy.reason,
          });
        if (roomy.exhausted) say({ role: "event", kind: "failed", taskId: task.id, text: outOfLimitText(roomy.exhausted, task.title, new Date(now())) });
      })()
        .catch((error) => console.warn("[orchestrator] couldn't move a limited task:", error.message))
        .finally(() => moving.delete(task.id));
    },
  };
}

module.exports = { createAccounts, createLimitWatch, outOfLimitError, outOfLimitText };
