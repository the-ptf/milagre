const { createHash } = require("node:crypto");
const { qualifyKey } = require("@milagre/shared/chat-scopes");
const { normalizeBriefChecks } = require("@milagre/shared/orchestrator");
const { resolveAnalysis } = require("./analysis.cjs");
const { checkedImages } = require("./images.cjs");
const { assertExecutionGrant } = require("./execution-grant.cjs");

function validId(id) {
  return typeof id === "string" && /^[a-f0-9-]{36}$/i.test(id);
}

function createHandoffReceiver({ store, ports, projectList, addTask, start, starting, rerouting, dropChat }) {
  function resume(task, route) {
    if (route && task.state === "routing" && !task.sessionId && task.step !== "chat" && !starting.has(task.id)) return start(task.id, route);
    return task;
  }

  function previous(id, digest, sourceChatId, prompt, validatedRoute) {
    const receipt = store.handoffReceipt(id);
    const existing = store.task(id);
    if ((receipt?.digest && receipt.digest !== digest) || (!receipt && existing && (existing.sourceChatId !== sourceChatId || existing.prompt !== prompt)))
      throw new Error("This handoff ID belongs to another task.");
    if (receipt?.cancelled || (!existing && receipt)) return { id, retired: true };
    if (existing?.state === "routing" && !existing.projectPath && !receipt?.route && receipt?.digest) {
      if (!validatedRoute) return null;
      store.update((state) => state, { receipt: { id, digest, route: validatedRoute } });
      return resume(existing, validatedRoute);
    }
    return existing && resume(existing, receipt?.route);
  }

  async function startHere({
    prompt,
    title,
    origin,
    role,
    reason,
    permissionMode,
    images,
    outcome,
    analysis = null,
    sourceChatId,
    suggestionId,
    handoffLedgerId,
    execution = false,
    executionGrant = null,
    checks = [],
  }) {
    let digest;
    if (suggestionId) {
      if (!sourceChatId || !validId(suggestionId)) throw new Error("Invalid suggestion handoff.");
      if (handoffLedgerId !== undefined && handoffLedgerId !== store.handoffLedgerId()) throw new Error("The original handoff receipt store is unavailable.");
      digest = createHash("sha256")
        .update(JSON.stringify([sourceChatId, prompt]))
        .digest("hex");
      sourceChatId = qualifyKey("peer", sourceChatId);
      const found = previous(suggestionId, digest, sourceChatId, prompt);
      if (found) return found;
    } else if (sourceChatId) sourceChatId = qualifyKey("peer", sourceChatId);
    const checked = checkedImages(images);
    const projects = await projectList();
    const origins = await Promise.all(projects.map((project) => ports.originOf(project.path).catch(() => null)));
    const project = projects.find((_, index) => origins[index] === origin);
    if (!project) throw new Error("That Project isn't on this computer.");
    assertExecutionGrant({ executionGrant, permissionMode }, project.path);
    if (analysis) await resolveAnalysis(analysis, ports.models, project.path, true);
    const route = { projectPath: project.path, role, title, reason };
    const found = suggestionId && previous(suggestionId, digest, sourceChatId, prompt, route);
    if (found) return found;
    const taskId = addTask(String(prompt), permissionMode, checked, analysis ? "reply" : outcome, null, analysis, {
      execution,
      executionGrant,
      sourceChatId,
      checks: normalizeBriefChecks(checks),
      ...(suggestionId ? { id: suggestionId, receipt: { id: suggestionId, digest, route } } : {}),
    });
    return start(taskId, route);
  }

  async function cancelHandoff({ id, ledgerId }) {
    if (!validId(id) || (ledgerId && ledgerId !== store.handoffLedgerId())) throw new Error("Cannot verify the original handoff.");
    const receipt = store.handoffReceipt(id);
    if (receipt?.cancelled) return { id, cancelled: true };
    const task = store.task(id);
    if (starting.has(id) || rerouting.has(id) || (task?.state === "routing" && task.step === "chat"))
      throw new Error("The peer is still starting this task. Try again after it starts.");
    if (receipt && !task) return { id, retired: true };
    if (!receipt && (!ledgerId || task)) throw new Error("Cannot verify the original handoff.");
    if (task) {
      starting.add(id);
      try {
        await dropChat(task, true);
      } finally {
        starting.delete(id);
      }
    }
    store.update((state) => ({ ...state, tasks: state.tasks.filter((row) => row.id !== id) }), { receipt: { id, digest: receipt?.digest, cancelled: true } });
    ports.images.drop(id);
    return { id, cancelled: true };
  }

  function resumeReserved() {
    for (const task of store.read().tasks) {
      const receipt = store.handoffReceipt(task.id);
      if (receipt?.route) resume(task, receipt.route);
    }
  }

  return { startHere, cancelHandoff, resumeReserved };
}

module.exports = { createHandoffReceiver };
