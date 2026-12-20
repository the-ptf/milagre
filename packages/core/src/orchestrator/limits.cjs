const { pickAccount, roleById } = require("@milagre/shared/orchestrator");
const { providerName } = require("@milagre/shared/providers");
const { antigravityModelQuota } = require("../antigravity-usage.cjs");

const UNKNOWN_RESET_MS = 60 * 60_000;

function firstReset(limits) {
  return limits.reduce((first, limit) => ((limit.resetsAt ?? Infinity) < (first.resetsAt ?? Infinity) ? limit : first));
}

function outOfLimit(limits, title, now) {
  const names = limits.map(({ provider }) => providerName(provider));
  const providers = new Intl.ListFormat(undefined, { type: "conjunction" }).format(names);
  const first = firstReset(limits);
  const resetsAt = first.resetsAt;
  const reset =
    resetsAt > now
      ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(resetsAt)
      : null;
  return {
    text: `“${title}” couldn't start because all available ${providers} accounts have reached their usage limit. ${reset ? `The next known reset is ${reset}.` : "Try again after an account resets."}`,
    limit: { provider: first.provider, resetsAt: reset ? new Date(resetsAt).toISOString() : null },
  };
}

function markExhausted(store, taskId, exhausted, now) {
  const { text, limit } = outOfLimit(exhausted, store.task(taskId).title, now);
  store.updateTask(taskId, () => ({ limit, error: text }));
  return text;
}

function createAccounts({ ports, settings, now }) {
  const limits = new Map();
  const keyOf = (provider, accountId) => JSON.stringify([provider, accountId]);

  function observedLimit(provider, accountId) {
    const key = keyOf(provider, accountId);
    const limit = limits.get(key);
    if (limit?.until > now()) return limit;
    limits.delete(key);
    return null;
  }

  function chooseAccount(role, projectPath, usage, mode) {
    const { provider } = role;
    const projectAccountId = ports.selectedAccount(provider, projectPath);
    const accounts = usage
      .filter((entry) => entry.provider === provider)
      .map((entry) => ({ accountId: entry.accountId, ...(entry.quotas?.[antigravityModelQuota(role.model)] ?? entry) }))
      .map((entry) => {
        const observed = observedLimit(provider, entry.accountId);
        const full = entry.usedPercent >= 100;
        const resetsAt = full ? Date.parse(entry.resetsAt) : NaN;
        return {
          id: entry.accountId,
          usedPercent: entry.usedPercent,
          limited: full || Boolean(observed),
          resetsAt: Math.max(observed?.resetsAt ?? 0, Number.isFinite(resetsAt) ? resetsAt : 0) || null,
        };
      });
    const projectLimit = observedLimit(provider, projectAccountId);
    if (projectLimit && !accounts.some((account) => account.id === projectAccountId))
      accounts.push({ id: projectAccountId, usedPercent: null, limited: true, resetsAt: projectLimit.resetsAt });

    const picked = pickAccount({ mode, accounts, projectAccountId });
    const limited = accounts.length > 0 && accounts.every((account) => account.limited);
    return { picked, limit: limited ? { provider, resetsAt: firstReset(accounts).resetsAt } : null };
  }

  async function roleWithRoom(role, projectPath, analysis) {
    const { account: mode, roles } = settings();
    const usage = await ports.accountUsage().catch(() => []);
    const candidates = analysis ? [role] : [role, ...roles.filter((other) => other.provider && other.model)];
    const checked = new Set();
    const exhausted = [];
    for (const candidate of candidates) {
      const quota = candidate.provider === "antigravity" ? `antigravity:${antigravityModelQuota(candidate.model)}` : candidate.provider;
      if (checked.has(quota)) continue;
      checked.add(quota);
      const { picked, limit } = chooseAccount(candidate, projectPath, usage, mode);
      if (limit) {
        exhausted.push(limit);
        continue;
      }
      const ready = usage.some((account) => account.provider === candidate.provider && account.accountId === picked.accountId);
      if (candidate !== role && !ready && ports.accountAvailable && !(await ports.accountAvailable(candidate.provider, picked.accountId).catch(() => true)))
        continue;
      return {
        role: candidate,
        account: picked,
        reason: candidate === role ? null : `${providerName(role.provider)} is at its usage limit, so ${candidate.name} took it`,
      };
    }
    return { exhausted };
  }

  function record(provider, accountId, resetsAt) {
    const at = Date.parse(resetsAt);
    const previous = observedLimit(provider, accountId);
    if (at > now()) limits.set(keyOf(provider, accountId), { until: at, resetsAt: at });
    else if (!previous) limits.set(keyOf(provider, accountId), { until: now() + UNKNOWN_RESET_MS, resetsAt: null });
  }

  return { roleWithRoom, record };
}

function finishedOrWorked(event) {
  return (
    event.type === "turn-completed" ||
    event.type === "turn-cancelled" ||
    event.type === "turn-failed" ||
    event.type === "text-delta" ||
    event.type === "permission-request" ||
    event.type === "question-request" ||
    (event.type === "background-tasks" && event.tasks.length > 0) ||
    (event.type === "step-started" && !["thinking", "setup"].includes(event.step.kind) && !event.step.id.startsWith("agent-start-"))
  );
}

function createLimitWatch({ store, accounts, settings, taskFor, restart, alert }) {
  const firstTurns = new Map();
  const moving = new Map();

  async function move(task, chatKey, sent, limit) {
    await sent;
    const current = () => store.task(task.id)?.sessionId === task.sessionId && moving.has(chatKey);
    if (!current()) return true;
    const role = task.analysis ? { id: task.role, ...task.analysis } : (roleById(settings().roles, task.role) ?? { provider: limit.provider });
    const route = await accounts.roleWithRoom(role, task.projectPath, task.analysis);
    if (!current()) return true;
    if (route.exhausted) {
      alert(task, route.exhausted);
      return false;
    }
    if (await restart(task, route, current)) return true;
    if (current()) store.updateTask(task.id, () => ({ limit }));
    return false;
  }

  function forget(chatKey) {
    firstTurns.delete(chatKey);
    moving.delete(chatKey);
  }

  return {
    async sendFirst(chatKey, send) {
      const sent = Promise.resolve().then(send);
      firstTurns.set(chatKey, sent);
      try {
        await sent;
      } catch (error) {
        forget(chatKey);
        throw error;
      }
    },
    forget,
    routing: (chatKey) => moving.get(chatKey),
    observe(chatKey, event) {
      if (event.type === "message-sent") moving.delete(chatKey);
      if (event.type === "turn-started") {
        const task = taskFor(chatKey);
        if (task?.state === "failed") store.updateTask(task.id, () => ({ state: "started", step: null, limit: null, error: null }));
        else if (task?.limit) store.updateTask(task.id, () => ({ limit: null, error: null }));
        return;
      }
      if (!finishedOrWorked(event)) return;
      const sent = firstTurns.get(chatKey);
      firstTurns.delete(chatKey);
      if (event.type !== "turn-failed" || !event.limit) return;
      const task = taskFor(chatKey);
      if (!task) return;
      const { provider, resetsAt = null } = event.limit;
      accounts.record(provider, event.limit.accountId ?? task.accountId, resetsAt);
      if (!moving.has(chatKey)) store.updateTask(task.id, () => ({ limit: { provider, resetsAt } }));
      if (!sent) return;
      const routing = move(task, chatKey, sent, { provider, resetsAt })
        .catch((error) => {
          console.warn("[orchestrator] couldn't move a limited task:", error.message);
          return false;
        })
        .finally(() => {
          if (moving.get(chatKey) === routing) moving.delete(chatKey);
        });
      moving.set(chatKey, routing);
    },
  };
}

module.exports = { createAccounts, createLimitWatch, markExhausted };
