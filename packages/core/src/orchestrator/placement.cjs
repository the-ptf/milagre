const { normalizeBriefChecks, pickComputer } = require("@milagre/shared/orchestrator");
const { resolveAnalysis } = require("./analysis.cjs");
const { checkedImages } = require("./images.cjs");
const { mentionedComputer } = require("./mentions.cjs");
const { assertExecutionGrant } = require("./execution-grant.cjs");
const { withDoneWhen } = require("./checks.cjs");

function mirrorTask(store, task, remoteTask, computerReason) {
  const {
    id: _id,
    prompt: _prompt,
    createdAt: _createdAt,
    computer: _computer,
    remoteComputerId: _from,
    remoteTaskId: _task,
    images: _images,
    outcome: _outcome,
    executionGrant: _executionGrant,
    permissionMode: _permissionMode,
    ...fields
  } = remoteTask;
  store.updateTask(task.id, () => ({ ...fields, reason: { ...fields.reason, computer: computerReason } }));
  if (remoteTask.limit && remoteTask.error && remoteTask.error !== task.error)
    store.addMessage({ role: "event", kind: "failed", taskId: task.id, text: remoteTask.error });
}

function createPlacement({ store, ports, settings, projectList, addTask, imagesOf, start }) {
  const stayHere = (taskId, why) => {
    store.updateTask(taskId, (task) => ({ reason: { ...task.reason, computer: why } }));
    return null;
  };

  async function placeElsewhere(taskId, route) {
    const config = settings();
    const asked = store.task(taskId);
    const executionGrant = asked?.executionGrant;
    assertExecutionGrant(asked, route.projectPath);
    const analysis = asked?.analysis;
    const remote = ports.remote;
    const wanted = mentionedComputer(asked?.request ?? asked?.prompt);
    const here = remote?.thisMac?.() ?? null;
    if (wanted && here && wanted.toLowerCase() === here.toLowerCase()) return stayHere(taskId, "You asked for this computer");
    const missed = (why) => (wanted ? stayHere(taskId, `${wanted} couldn't take it (${why}), so it runs here`) : null);
    if (!remote?.enabled?.()) return missed("Delegating to another computer is off");
    if (!wanted && !config.useOtherComputers) return null;
    store.updateTask(taskId, () => ({ step: "computer" }));
    const origin = await ports.originOf(route.projectPath).catch(() => null);
    if (!origin) return missed("this Project has no Git remote");
    const reachable = remote.list().filter((computer) => (wanted ? computer.name.toLowerCase() === wanted.toLowerCase() : computer.online !== false));
    const [capacityHere, needed, capacities] = await Promise.all([
      ports.capacity(),
      ports.requiredSecrets?.(origin).catch(() => []),
      Promise.all(reachable.map((computer) => ports.withTimeout(remote.invoke(computer.id, "orchestrator:capacity", []), 4000).catch(() => null))),
    ]);
    const required = needed ?? [];
    const holdsSecrets = (capacity) => {
      if (!required.length) return true;
      const there = ports.secretsReaching?.(capacity?.secrets, origin) ?? [];
      return required.every((name) => there.includes(name));
    };
    const answers = reachable.map((computer, index) => {
      const capacity = capacities[index];
      const project = capacity?.projects?.find((entry) => entry.origin === origin);
      return project && (!analysis || capacity.analysisSelection === true) && (!executionGrant || capacity.executionGrants === true) && holdsSecrets(capacity)
        ? { ...capacity, id: computer.id, name: computer.name, local: false, online: true, projectPath: project.path }
        : null;
    });
    const candidates = [{ ...capacityHere, id: "local", name: null, local: true, online: true }, ...answers.filter(Boolean)];
    const named = wanted ? candidates.find((candidate) => candidate.name?.toLowerCase() === wanted.toLowerCase()) : null;
    if (wanted && !named) return missed("it's offline, or doesn't have this Project");
    if (!named && candidates.length < 2) return null;
    const pick = named ?? pickComputer({ candidates, preferences: config.computerPreferences });
    if (!pick || pick.local) return stayHere(taskId, "This computer has the most room");
    const task = store.task(taskId);
    const started = await remote.invoke(pick.id, "orchestrator:start-here", [
      {
        ...(pick.doneChecks === true ? { prompt: task.prompt, checks: task.checks } : { prompt: withDoneWhen(task.prompt, task.checks) }),
        title: route.title,
        origin,
        role: route.role,
        reason: route.reason ?? null,
        permissionMode: task.permissionMode,
        outcome: task.outcome,
        analysis: task.analysis,
        execution: task.execution,
        executionGrant: executionGrant ? { ...executionGrant, projectPaths: [pick.projectPath] } : null,
        images: imagesOf(task),
      },
    ]);
    const computerReason = named ? "You asked for it" : `${pick.name} has the most room (${Math.round((1 - (pick.cpu ?? 0)) * 100)}% CPU free)`;
    store.updateTask(taskId, () => ({
      title: route.title,
      projectPath: pick.projectPath,
      computer: pick.name,
      remoteComputerId: pick.id,
      remoteTaskId: started.id,
      state: "routing",
    }));
    void follow(taskId, pick.id, started.id, computerReason);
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
    await ports.remote.invoke(task.remoteComputerId, "orchestrator:task:reroute", [task.remoteTaskId, change]);
    store.updateTask(taskId, () => ({ state: "routing", sessionId: null, worktreeId: null, error: null }));
    void follow(taskId, task.remoteComputerId, task.remoteTaskId, task.reason?.computer ?? null);
  }

  async function leave(taskId) {
    const task = store.task(taskId);
    await ports.remote.invoke(task.remoteComputerId, "orchestrator:task:undo", [task.remoteTaskId]);
    store.updateTask(taskId, () => ({ remoteComputerId: null, remoteTaskId: null, computer: null }));
  }

  async function capacity() {
    const projects = await projectList();
    const origins = await Promise.all(projects.map((project) => ports.originOf(project.path).catch(() => null)));
    return {
      ...(await ports.capacity()),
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
    execution = false,
    executionGrant = null,
    checks = [],
  }) {
    const checked = checkedImages(images);
    const projects = await projectList();
    const origins = await Promise.all(projects.map((project) => ports.originOf(project.path).catch(() => null)));
    const project = projects.find((_, index) => origins[index] === origin);
    if (!project) throw new Error("That Project isn't on this computer.");
    assertExecutionGrant({ executionGrant, permissionMode }, project.path);
    if (analysis) await resolveAnalysis(analysis, ports.models, project.path, true);
    const taskId = addTask(String(prompt), permissionMode, checked, analysis ? "reply" : outcome, null, analysis, { execution, executionGrant });
    store.updateTask(taskId, () => ({ checks: normalizeBriefChecks(checks) }));
    return start(taskId, { projectPath: project.path, role, title, reason });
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

  return { placeElsewhere, rerouteThere, leave, capacity, startHere, computers };
}

module.exports = { createPlacement, mirrorTask };
