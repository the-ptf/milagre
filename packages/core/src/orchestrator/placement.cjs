const { createHash } = require("node:crypto");
const { normalizeBriefChecks, pickComputer, placesOnItsOwn } = require("@milagre/shared/orchestrator");
const { resolveAnalysis } = require("./analysis.cjs");
const { checkedImages } = require("./images.cjs");
const { mentionedComputer } = require("./mentions.cjs");
const { assertExecutionGrant } = require("./execution-grant.cjs");
const { withDoneWhen } = require("./checks.cjs");
const { referencedFiles, heldFiles } = require("./referenced-files.cjs");

function mirrorTask(store, task, remoteTask, computerReason) {
  const {
    id: _id,
    prompt: _prompt,
    createdAt: _createdAt,
    computer: _computer,
    remoteComputerId: _from,
    remoteTaskId: _task,
    images: _images,
    room: _room,
    outcome: _outcome,
    executionGrant: _executionGrant,
    handoff: _handoff,
    permissionMode: _permissionMode,
    ...fields
  } = remoteTask;
  store.updateTask(task.id, () => ({ ...fields, pendingHandoff: null, reason: { ...fields.reason, computer: computerReason } }));
  if (remoteTask.limit && remoteTask.error && remoteTask.error !== task.error)
    store.addMessage({ role: "event", kind: "failed", taskId: task.id, text: remoteTask.error });
}

const sameName = (a, b) => Boolean(a && b) && a.toLowerCase() === b.toLowerCase();
const holderName = (pick) => (pick.local ? "This computer" : pick.name);

function filesReason(held, total, holder) {
  if (held < total) return `${holder} has ${held} of the ${total} files the task names`;
  return total === 1 ? `${holder} has the file the task names` : `${holder} has the ${total} files the task names`;
}

const roomOf = (capacity) => (capacity ? { cpu: capacity.cpu ?? null, memoryFree: capacity.memoryFree ?? null, agents: capacity.agents ?? null } : null);

const roomReason = (pick) =>
  pick.local ? "This computer has the most room" : `${pick.name} has the most room (${Math.round((1 - (pick.cpu ?? 0)) * 100)}% CPU free)`;

/** How many of the task's files each eligible computer holds; a computer too old to answer holds none. */
async function countHeld(computers, files, ask) {
  const paths = [...new Set(files.flatMap((file) => file.paths))];
  if (!paths.length) return computers.map(() => 0);
  const answers = await Promise.all(computers.map((computer) => ask(computer, "orchestrator:files:held", [{ paths }])));
  return answers.map((answer) => {
    const held = new Set(Array.isArray(answer?.held) ? paths.filter((_, at) => answer.held[at] === true) : []);
    return files.filter((file) => file.paths.some((written) => held.has(written))).length;
  });
}

/**
 * Where a task runs: the computer the owner named, unless it lacks files the task names that another holds; else the
 * computer holding the most of them; else the most room. Computers set to Manual or Never only run what names them.
 */
function placeAmong({ config, files, candidates, named, wanted }) {
  const preferences = config.computerPreferences;
  const automatic = candidates.filter((candidate) => candidate === named || placesOnItsOwn(candidate, preferences));
  const most = Math.max(...automatic.map((candidate) => candidate.files));
  const holders = automatic.filter((candidate) => candidate.files === most);
  const filesDecide = most > 0 && holders.length < automatic.length;
  if (named && (!filesDecide || named.files === most)) return { pick: named, why: named.local ? "You asked for this computer" : "You asked for it" };
  if (named) {
    const pick = pickComputer({ candidates: holders, preferences });
    return (
      pick && {
        pick,
        why: `${named.local ? "This computer" : wanted} doesn't have the files the task names, so it runs ${pick.local ? "here" : `on ${pick.name}`}`,
      }
    );
  }
  if (filesDecide) {
    const pick = pickComputer({ candidates: holders, preferences });
    return pick && { pick, why: filesReason(most, files.length, holderName(pick)) };
  }
  if (candidates.length < 2) return null;
  const pick = pickComputer({ candidates, preferences });
  return pick && { pick, why: roomReason(pick) };
}

function canReceiveTask(capacity, task) {
  return (
    (!task?.sourceChatId || (capacity.suggestionHandoffIds === true && typeof capacity.handoffLedgerId === "string")) &&
    (!task?.analysis || capacity.analysisSelection === true) &&
    (!task?.executionGrant || capacity.executionGrants === true)
  );
}

function receivedHandoff(store, id, digest, sourceChatId, prompt) {
  const receipt = store.handoffReceipt(id);
  const existing = store.task(id);
  if ((receipt && receipt !== digest) || (!receipt && existing && (existing.sourceChatId !== sourceChatId || existing.prompt !== prompt)))
    throw new Error("This handoff ID belongs to another task.");
  return existing ?? (receipt ? { id, retired: true } : null);
}

function sendHandoff(remote, computerId, projectPath, handoff, task, route, images) {
  return remote.invoke(computerId, "orchestrator:start-here", [
    {
      ...(handoff.doneChecks ? { prompt: task.prompt, checks: task.checks } : { prompt: withDoneWhen(task.prompt, task.checks) }),
      title: route.title,
      origin: handoff.origin,
      role: route.role,
      reason: route.reason ?? null,
      permissionMode: task.permissionMode,
      outcome: task.outcome,
      analysis: task.analysis,
      execution: task.execution,
      ...(task.sourceChatId ? { sourceChatId: task.sourceChatId, suggestionId: task.id, handoffLedgerId: handoff.ledgerId } : {}),
      executionGrant: task.executionGrant ? { ...task.executionGrant, projectPaths: [projectPath] } : null,
      images,
    },
  ]);
}

function unconfirmedHandoff(task) {
  return (
    task.pendingHandoff ||
    (task.sourceChatId &&
      task.remoteTaskId === task.id &&
      task.sessionId === null &&
      (task.error?.startsWith("Could not confirm the task on ") || (task.state === "routing" && task.step === "computer")))
  );
}

async function recoverHandoff({ ports, store, imagesOf }, task, role) {
  const remote = ports.remote;
  const computer = task.remoteComputerId;
  const snapshot = await remote.invoke(computer, "orchestrator:read", []);
  if (!Array.isArray(snapshot?.tasks)) throw new Error("Could not read the task list on " + task.computer);
  const existing = snapshot.tasks.find((row) => row.id === task.remoteTaskId);
  if (existing) return existing;
  const capacity = await remote.invoke(computer, "orchestrator:capacity", []);
  const handoff = task.pendingHandoff;
  if (!handoff?.ledgerId || capacity?.handoffLedgerId !== handoff.ledgerId)
    throw new Error(`Cannot verify the original handoff on ${task.computer}. Check its Chat history before starting this work again.`);
  if (!canReceiveTask(capacity, task) || (handoff.doneChecks && !capacity.doneChecks))
    throw new Error(`${task.computer} cannot receive this suggestion for the original Project.`);
  const current = store.task(task.id);
  if (current?.remoteComputerId !== computer || current.remoteTaskId !== task.remoteTaskId) throw new Error("The task moved before the handoff could resume.");
  return sendHandoff(
    remote,
    computer,
    task.projectPath,
    handoff,
    task,
    { title: task.title, reason: task.reason.project, role: role ?? task.role },
    imagesOf(task),
  );
}

function createPlacement({ store, ports, settings, projectList, addTask, imagesOf, start }) {
  const stayHere = (taskId, why) => {
    store.updateTask(taskId, (task) => ({ reason: { ...task.reason, computer: why } }));
    return null;
  };
  const where = () => (ports.home ? { home: ports.home() } : undefined);

  /** Whether to look at other computers at all, or the reason the task stays here without asking them. */
  function looksElsewhere({ config, files, wanted, namedHere }) {
    const missingHere = files.some((file) => !file.here);
    if (namedHere && (!missingHere || !config.useOtherComputers)) return { stay: "You asked for this computer" };
    if (!wanted && files.length && !missingHere) return { stay: filesReason(files.length, files.length, "This computer") };
    if (!ports.remote?.enabled?.())
      return {
        stay: namedHere ? "You asked for this computer" : wanted ? `${wanted} couldn't take it (Delegating to another computer is off), so it runs here` : null,
      };
    if (!wanted && !config.useOtherComputers)
      return { stay: missingHere ? "A file the task names isn't on this computer, and Use other computers is off" : null };
    return { stay: undefined };
  }

  /** Places the task, then keeps the room measured on the computer it runs on, read here when placing didn't measure it. */
  async function placeElsewhere(taskId, route) {
    const measured = { here: null };
    const placed = await placeTask(taskId, route, measured);
    if (store.task(taskId)?.remoteComputerId) return placed;
    const keep = (capacity) => capacity && store.updateTask(taskId, (task) => (task.remoteComputerId ? {} : { room: roomOf(capacity) }));
    if (measured.here) keep(measured.here);
    else
      void Promise.resolve()
        .then(() => ports.capacity?.())
        .then(keep, () => {});
    return placed;
  }

  async function placeTask(taskId, route, measured) {
    const config = settings();
    const asked = store.task(taskId);
    assertExecutionGrant(asked, route.projectPath);
    const remote = ports.remote;
    const wanted = mentionedComputer(asked?.request ?? asked?.prompt);
    const namedHere = sameName(wanted, remote?.thisMac?.() ?? null);
    const files = referencedFiles([asked?.request, asked?.prompt], where());
    const { stay } = looksElsewhere({ config, files, wanted, namedHere });
    if (stay !== undefined) return stay === null ? null : stayHere(taskId, stay);
    const missed = (why) => stayHere(taskId, namedHere ? "You asked for this computer" : `${wanted} couldn't take it (${why}), so it runs here`);
    store.updateTask(taskId, () => ({ step: "computer" }));
    const origin = await ports.originOf(route.projectPath).catch(() => null);
    if (!origin) return wanted ? missed("this Project has no Git remote") : null;
    const lookAround = config.useOtherComputers && (!wanted || namedHere || files.length > 0);
    const reachable = remote.list().filter((computer) => sameName(computer.name, wanted) || (lookAround && computer.online !== false));
    const ask = (computer, method, args) => ports.withTimeout(remote.invoke(computer.id, method, args), 4000).catch(() => null);
    const [capacityHere, needed, capacities] = await Promise.all([
      ports.capacity(),
      ports.requiredSecrets?.(origin).catch(() => []),
      Promise.all(reachable.map((computer) => ask(computer, "orchestrator:capacity", []))),
    ]);
    measured.here = capacityHere;
    const required = needed ?? [];
    const holdsSecrets = (capacity) => {
      if (!required.length) return true;
      const there = ports.secretsReaching?.(capacity?.secrets, origin) ?? [];
      return required.every((name) => there.includes(name));
    };
    const eligible = reachable.flatMap((computer, index) => {
      const capacity = capacities[index];
      const project = capacity?.projects?.find((entry) => entry.origin === origin);
      return project && canReceiveTask(capacity, asked) && holdsSecrets(capacity)
        ? [{ ...capacity, id: computer.id, name: computer.name, local: false, online: true, projectPath: project.path }]
        : [];
    });
    const held = await countHeld(eligible, files, ask);
    const local = { ...capacityHere, id: "local", name: null, local: true, online: true, files: files.filter((file) => file.here).length };
    const candidates = [local, ...eligible.map((computer, index) => ({ ...computer, files: held[index] }))];
    const named = namedHere ? local : wanted ? candidates.find((candidate) => sameName(candidate.name, wanted)) : null;
    if (wanted && !named) return missed("it's offline, or doesn't have this Project");
    const placed = placeAmong({ config, files, candidates, named, wanted });
    if (!placed) return null;
    const { pick, why } = placed;
    if (pick.local) return stayHere(taskId, why);
    const task = store.task(taskId);
    function recordPeer(peerId, pendingHandoff = null) {
      store.updateTask(taskId, () => ({
        title: route.title,
        projectPath: pick.projectPath,
        computer: pick.name,
        remoteComputerId: pick.id,
        remoteTaskId: peerId,
        pendingHandoff,
        room: roomOf(pick),
        state: "routing",
      }));
    }
    const handoff = { origin, doneChecks: pick.doneChecks === true, ledgerId: pick.handoffLedgerId };
    const startPeer = () => sendHandoff(remote, pick.id, pick.projectPath, handoff, task, route, imagesOf(task));
    if (task.sourceChatId) {
      recordPeer(taskId, handoff);
      try {
        await startPeer();
      } catch (error) {
        store.updateTask(taskId, () => ({ state: "failed", step: null, error: `Could not confirm the task on ${pick.name}: ${error.message}` }));
      }
    } else {
      recordPeer((await startPeer()).id);
    }
    void follow(taskId, pick.id, store.task(taskId).remoteTaskId, why);
    return store.task(taskId);
  }

  async function follow(taskId, computerId, remoteTaskId, computerReason) {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const remoteTask = (await ports.remote.invoke(computerId, "orchestrator:read", []).catch(() => null))?.tasks?.find((entry) => entry.id === remoteTaskId);
      if (remoteTask && remoteTask.state !== "routing") {
        const task = store.task(taskId);
        if (task?.remoteTaskId === remoteTaskId && task.remoteComputerId === computerId) mirrorTask(store, task, remoteTask, computerReason);
        return;
      }
      await ports.wait(3000);
    }
  }

  async function rerouteThere(taskId, change) {
    const task = store.task(taskId);
    if (unconfirmedHandoff(task)) {
      const remoteTask = await recoverHandoff({ ports, store, imagesOf }, task, change.role);
      if (remoteTask?.id !== task.remoteTaskId) throw new Error("Could not confirm the task on " + task.computer);
      const current = store.task(taskId);
      if (current?.remoteComputerId !== task.remoteComputerId || current.remoteTaskId !== task.remoteTaskId) return;
      if (remoteTask.retired === true) {
        store.update((state) => ({ ...state, tasks: state.tasks.filter((row) => row.id !== taskId) }));
        ports.images.drop(taskId);
        return;
      }
      mirrorTask(store, current, remoteTask, current.reason.computer);
      if (remoteTask.state === "routing") void follow(taskId, task.remoteComputerId, task.remoteTaskId, current.reason.computer);
      return;
    }
    await ports.remote.invoke(task.remoteComputerId, "orchestrator:task:reroute", [task.remoteTaskId, change]);
    store.updateTask(taskId, () => ({ state: "routing", sessionId: null, worktreeId: null, error: null }));
    void follow(taskId, task.remoteComputerId, task.remoteTaskId, task.reason?.computer ?? null);
  }

  async function leave(taskId) {
    const task = store.task(taskId);
    await ports.remote.invoke(task.remoteComputerId, "orchestrator:task:undo", [task.remoteTaskId]);
    store.updateTask(taskId, () => ({ remoteComputerId: null, remoteTaskId: null, computer: null, pendingHandoff: null }));
  }

  async function capacity() {
    const projects = await projectList();
    const origins = await Promise.all(projects.map((project) => ports.originOf(project.path).catch(() => null)));
    return {
      ...(await ports.capacity()),
      workSuggestions: true,
      suggestionHandoffIds: true,
      handoffLedgerId: store.handoffLedgerId(),
      analysisSelection: true,
      executionGrants: true,
      doneChecks: true,
      projects: projects.map((project, index) => ({ path: project.path, name: project.name, origin: origins[index] })).filter((entry) => entry.origin),
    };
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
      if (!sourceChatId || typeof suggestionId !== "string" || !/^[a-f0-9-]{36}$/i.test(suggestionId)) throw new Error("Invalid suggestion handoff.");
      if (handoffLedgerId !== undefined && handoffLedgerId !== store.handoffLedgerId()) throw new Error("The original handoff receipt store is unavailable.");
      digest = createHash("sha256")
        .update(JSON.stringify([sourceChatId, prompt]))
        .digest("hex");
      const previous = receivedHandoff(store, suggestionId, digest, sourceChatId, prompt);
      if (previous) return previous;
    }
    const checked = checkedImages(images);
    const projects = await projectList();
    const origins = await Promise.all(projects.map((project) => ports.originOf(project.path).catch(() => null)));
    const project = projects.find((_, index) => origins[index] === origin);
    if (!project) throw new Error("That Project isn't on this computer.");
    assertExecutionGrant({ executionGrant, permissionMode }, project.path);
    if (analysis) await resolveAnalysis(analysis, ports.models, project.path, true);
    const previous = suggestionId && receivedHandoff(store, suggestionId, digest, sourceChatId, prompt);
    if (previous) return previous;
    const taskId = addTask(String(prompt), permissionMode, checked, analysis ? "reply" : outcome, null, analysis, {
      execution,
      executionGrant,
      sourceChatId,
      ...(suggestionId ? { id: suggestionId, receipt: { id: suggestionId, digest } } : {}),
    });
    store.updateTask(taskId, () => ({ checks: normalizeBriefChecks(checks) }));
    try {
      return await start(taskId, { projectPath: project.path, role, title, reason });
    } catch (error) {
      store.updateTask(taskId, () => ({ state: "failed", step: null, error: String(error.message ?? error) }));
      throw error;
    }
  }

  async function computers() {
    const remote = ports.remote;
    if (!remote?.enabled?.()) return [];
    return Promise.all(
      remote.list().map(async (computer) => {
        const ask = (method, args) => ports.withTimeout(remote.invoke(computer.id, method, args), 4000).catch(() => null);
        const capacity = await ask("orchestrator:capacity", []);
        const memory = capacity || computer.online === false ? null : (await ask("computer:resources:read", [{}]))?.memory;
        return {
          id: computer.id,
          name: computer.name,
          online: Boolean(capacity) || computer.online === true,
          cpu: capacity?.cpu ?? null,
          memoryFree: capacity?.memoryFree ?? (memory?.total ? memory.available / memory.total : null),
          agents: capacity?.agents ?? null,
          takesTasks: Boolean(capacity),
        };
      }),
    );
  }

  return { placeElsewhere, rerouteThere, leave, capacity, startHere, computers, heldFiles: (request) => heldFiles(request, where()) };
}

module.exports = { createPlacement, mirrorTask };
