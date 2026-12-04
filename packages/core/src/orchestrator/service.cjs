const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const {
  normalizeOrchestratorSettings,
  roleById,
  titleFromPrompt,
  recordTrust,
  normalizeTaskOutcome,
  taskOutcomePrompt,
  BOARD_COLUMNS,
} = require("@milagre/shared/orchestrator");
const { resolveAnalysis, analysisPrompt } = require("./analysis.cjs");
const { assertExecutionGrant } = require("./execution-grant.cjs");
const { createAccounts, createLimitWatch, outOfLimit } = require("./limits.cjs");
const { createAssistant } = require("./assistant.cjs");
const { createTaskSend } = require("./task-send.cjs");
const { createTaskFlow } = require("./task-flow.cjs");
const { conversationLines } = require("./recall.cjs");
const { createTaskStatuses } = require("./task-status.cjs");
const { importMemory } = require("./memory-import.cjs");
const { createLearning, LEARNED_SOURCE, memoryForTask } = require("./memory-learn.cjs");
const { createPlacement } = require("./placement.cjs");
const { savedImages } = require("./images.cjs");

const HINT_FILES = ["AGENTS.md", "CLAUDE.md", "README.md"];
const HINT_CHARS = 400;

function readHints(projectPath) {
  for (const name of HINT_FILES) {
    try {
      const text = fs.readFileSync(path.join(projectPath, name), "utf8");
      const body = text
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/[#>*_`|[\]()!-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (body) return body.slice(0, HINT_CHARS);
    } catch {}
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(projectPath, "package.json"), "utf8"));
    if (typeof pkg.description === "string" && pkg.description.trim()) return pkg.description.trim().slice(0, HINT_CHARS);
  } catch {}
  return null;
}

function withRole(prompt, role) {
  if (!role?.instructions) return prompt;
  return `${prompt}\n\n<role_instructions role="${role.name}">\n${role.instructions}\n</role_instructions>`;
}

async function readMemoryInto({ store, ports, settings, now }) {
  const at = now();
  store.update((current) => ({ ...current, memory: { ...current.memory, sources: [], importStartedAt: at, updatedAt: at } }));
  const result = await importMemory({
    call: ports.memoryCall?.(settings().router) ?? null,
    onSource: (source) => store.update((current) => ({ ...current, memory: { ...current.memory, sources: [...current.memory.sources, source] } })),
    ...(ports.home ? { home: ports.home } : {}),
    now,
  }).catch((error) => {
    console.warn("[orchestrator] couldn't read the agents' memory:", error.message);
    return { sources: store.read().memory.sources, notes: [] };
  });
  store.update((current) => ({
    ...current,
    memory: {
      ...current.memory,
      sources: result.sources,
      notes: [...current.memory.notes.filter((note) => note.source === "Milagre" || note.source === LEARNED_SOURCE), ...result.notes],
      importedAt: now(),
      updatedAt: now(),
    },
  }));
}

/** What the owner does to a task by hand: show it in the sidebar, move it on the board, delete, undo or dismiss it. */
function taskActions({ store, ports, chatKeyOf, dropChat, forget }) {
  const drop = (taskId) => {
    forget(chatKeyOf(store.task(taskId)));
    store.update((current) => ({ ...current, tasks: current.tasks.filter((entry) => entry.id !== taskId) }));
    ports.images.drop(taskId);
  };
  return {
    async showInSidebar(taskId, shown) {
      const task = store.task(taskId);
      if (task?.remoteTaskId) return ports.remote.invoke(task.remoteComputerId, "orchestrator:task:sidebar", [task.remoteTaskId, shown]);
      if (!task?.projectPath || task.sessionId === null) return task;
      await ports.setHidden(task.projectPath, task.sessionId, !shown);
      return task;
    },
    async move(taskId, column) {
      if (!BOARD_COLUMNS.includes(column)) throw new Error("Move it to Running, Needs you, In review or Done.");
      const task = store.task(taskId);
      if (task?.remoteTaskId) return ports.remote.invoke(task.remoteComputerId, "orchestrator:task:move", [task.remoteTaskId, column]);
      if (!task?.projectPath || task.sessionId === null) throw new Error("This task has no Chat to move yet.");
      await ports.placeChat(task.projectPath, task.sessionId, column);
      return task;
    },
    async remove(taskId) {
      const task = store.task(taskId);
      if (!task) return null;
      forget(chatKeyOf(task));
      if (task.remoteTaskId) await ports.remote.invoke(task.remoteComputerId, "orchestrator:task:delete", [task.remoteTaskId]);
      else if (chatKeyOf(task))
        await ports.deleteChat(task.projectPath, task.sessionId).catch(async (error) => {
          console.warn("[orchestrator] couldn't delete a task's Chat, archiving it:", error.message);
          await dropChat(task);
        });
      drop(taskId);
      return null;
    },
    async undo(taskId) {
      const task = store.task(taskId);
      if (!task) return null;
      if (task.remoteTaskId) await ports.remote.invoke(task.remoteComputerId, "orchestrator:task:undo", [task.remoteTaskId]).catch(() => {});
      else await dropChat(task);
      drop(taskId);
      return null;
    },
    dismiss(taskId) {
      drop(taskId);
      return null;
    },
  };
}

/** A call's voice as an app sent it, kept to the fields the host speaks with. */
function callOptions(options) {
  const voices = options?.voices;
  if (!voices || typeof voices !== "object") return {};
  const name = (value) => (typeof value === "string" && value.length <= 40 ? value : undefined);
  const language = voices.language === "pt" || voices.language === "en" ? voices.language : undefined;
  return { voices: { en: name(voices.en), pt: name(voices.pt), speed: Number(voices.speed) || 1, language } };
}

function markExhausted(store, taskId, exhausted, now) {
  const { text, limit } = outOfLimit(exhausted, store.task(taskId).title, now);
  store.updateTask(taskId, () => ({ limit, error: text }));
  return text;
}

async function startTask({ store, ports, accounts, now, sendFirst }, taskId, route) {
  const config = store.read().settings;
  const taskBeforeStart = store.task(taskId);
  assertExecutionGrant(taskBeforeStart, route.projectPath);
  const analysis = taskBeforeStart.analysis;
  if (analysis) await resolveAnalysis(analysis, ports.models, route.projectPath, true);
  const wanted = route.room?.role ?? (analysis ? { id: "research", ...analysis } : roleById(config.roles, route.role));
  if (!wanted) throw new Error("No role has a model. Pick one in Settings › Church › Angelo.");
  const images = savedImages(ports.images, taskBeforeStart);
  const room = route.room ?? (await accounts.roleWithRoom(wanted, route.projectPath, analysis));
  if (room.exhausted) throw new Error(markExhausted(store, taskId, room.exhausted, now()));
  const { role, account } = room;
  let worktreeId = route.worktreeId;
  if (worktreeId == null) {
    try {
      worktreeId = await ports.createWorktree(route.projectPath, route.title);
    } catch (error) {
      console.warn("[orchestrator] couldn't make a Worktree, using the Project folder:", error.message);
      worktreeId = await ports.projectWorktree(route.projectPath);
    }
  }
  if (worktreeId === undefined || worktreeId === null) throw new Error("The Project folder is no longer in the Project.");
  const sessionId = await ports.emptyChat(route.projectPath, worktreeId, {
    title: route.title,
    orchestrator: { taskId, hidden: config.hideTaskChats, ...(account.accountId ? { accounts: { [role.provider]: account.accountId } } : {}) },
  });
  store.updateTask(taskId, () => ({
    state: "started",
    title: route.title,
    projectPath: route.projectPath,
    worktreeId: String(worktreeId),
    sessionId,
    role: role.id,
    provider: role.provider,
    model: role.model,
    effort: role.effort ?? null,
    accountId: account.accountId,
    computer: null,
    limit: null,
    reason: {
      ...taskBeforeStart.reason,
      project: route.reason ?? null,
      role: room.reason ?? (analysis ? "You chose this analysis model" : (route.roleReason ?? null)),
      account: account.reason,
    },
    error: null,
  }));
  const task = store.task(taskId);
  const request = {
    projectPath: route.projectPath,
    sessionId,
    worktreeId: String(worktreeId),
    provider: role.provider,
    model: role.model,
    ...(role.effort ? { effort: role.effort } : {}),
    permissionMode: task.permissionMode,
    body: task.prompt,
    prompt: `${analysis ? analysisPrompt(task.prompt) : withRole(task.prompt, role)}${memoryForTask(store.read().memory.notes, route.projectPath)}\n\n<task_outcome>\n${taskOutcomePrompt(task.outcome)}\n</task_outcome>`,
    images,
    files: [],
  };
  await sendFirst(ports.chatKey(route.projectPath, sessionId), () => ports.send(request));
  return store.task(taskId);
}

function createOrchestrator({ store, ports, now = () => Date.now() }) {
  const hints = new Map();
  const starting = new Set();
  function settings() {
    return store.read().settings;
  }

  const accounts = createAccounts({ ports, settings, now });

  async function projectList() {
    const config = settings();
    const listed = await ports.projects();
    return listed
      .filter((project) => config.projects[project.path]?.included !== false)
      .map((project) => {
        if (!hints.has(project.path)) hints.set(project.path, readHints(project.path));
        return { path: project.path, name: project.name, hints: config.projects[project.path]?.hints ?? hints.get(project.path) };
      });
  }

  function addTask(prompt, permissionMode, images = [], outcome = settings().outcome, request = null, analysis = null, details = {}) {
    const task = {
      id: randomUUID(),
      prompt,
      request,
      analysis,
      ...details,
      outcome: normalizeTaskOutcome(outcome),
      title: titleFromPrompt(prompt),
      state: "routing",
      permissionMode,
      createdAt: now(),
      answered: [],
      images: images.length,
    };
    if (images.length) ports.images.save(task.id, images);
    store.update((current) => ({ ...current, tasks: [...current.tasks, task] }));
    ports.images.prune(store.read().tasks.map((entry) => entry.id));
    return task.id;
  }

  const imagesOf = (task) => savedImages(ports.images, task);

  const start = (taskId, route) => startTask({ store, ports, accounts, now, sendFirst: limitWatch.sendFirst }, taskId, route);

  async function messageTask(taskId, text) {
    const task = store.task(taskId);
    if (!task) throw new Error("That task is gone.");
    if (task.remoteTaskId) return ports.remote.invoke(task.remoteComputerId, "orchestrator:task:message", [task.remoteTaskId, text]);
    assertExecutionGrant(task, task.projectPath);
    if (!task.projectPath || task.sessionId === null || !task.provider) throw new Error("That task has no Chat yet.");
    await ports.send({
      projectPath: task.projectPath,
      sessionId: task.sessionId,
      worktreeId: task.worktreeId,
      provider: task.provider,
      model: task.model,
      ...(task.effort ? { effort: task.effort } : {}),
      permissionMode: task.permissionMode,
      body: text,
      prompt: task.analysis ? analysisPrompt(text) : text,
      images: [],
      files: [],
    });
    return store.task(taskId);
  }

  const taskStatuses = createTaskStatuses({ store, ports });
  const assistant = createAssistant({ store, settings, ports, now });
  const placement = createPlacement({ store, ports, settings, projectList, addTask, imagesOf, start: startInBackground });
  const flow = createTaskFlow({
    store,
    ports,
    settings,
    now,
    starting,
    projectList,
    start,
    placeElsewhere: (taskId, route) => placement.placeElsewhere(taskId, route),
    messageTask,
    assistant,
    statuses: (tasks) => taskStatuses.forTasks(tasks),
  });
  const { say, announce, routeAndStart } = flow;
  const learning = createLearning({ store, settings, call: (router) => ports.learnCall?.(router) ?? null, conversationLines, projectList, now });

  const limitWatch = createLimitWatch({
    store,
    accounts,
    settings,
    taskFor: (chatKey) => store.read().tasks.find((entry) => !entry.remoteTaskId && chatKeyOf(entry) === chatKey),
    restart: async (task, room, current) => {
      await ports.stop(chatKeyOf(task));
      if (!current()) return true;
      const archived = await ports.archive(task.projectPath, task.sessionId);
      await archived?.stopped;
      if (current())
        startInBackground(task.id, {
          projectPath: task.projectPath,
          worktreeId: task.worktreeId,
          title: task.title,
          reason: task.reason.project,
          roleReason: task.reason.role,
          room,
        });
      return true;
    },
    alert: (task, exhausted) => say({ role: "event", kind: "failed", taskId: task.id, text: markExhausted(store, task.id, exhausted, now()) }),
  });

  let importing = null;

  const readMemory = () => readMemoryInto({ store, ports, settings, now });

  function startInBackground(taskId, route) {
    starting.add(taskId);
    store.updateTask(taskId, () => ({ state: "routing", projectPath: route.projectPath, title: route.title, sessionId: null, limit: null, error: null }));
    void start(taskId, route)
      .then(announce)
      .catch((error) => {
        store.updateTask(taskId, () => ({ state: "failed", error: String(error?.message ?? error).slice(0, 300) }));
        announce(store.task(taskId));
      })
      .finally(() => starting.delete(taskId));
    return store.task(taskId);
  }

  function chatKeyOf(task) {
    return task?.projectPath && task.sessionId !== null ? ports.chatKey(task.projectPath, task.sessionId) : null;
  }

  async function dropChat(task) {
    const chatKey = chatKeyOf(task);
    if (!chatKey) return;
    limitWatch.forget(chatKey);
    await ports.stop(chatKey).catch(() => {});
    await ports.archive(task.projectPath, task.sessionId).catch(() => {});
  }

  function learn(kind) {
    store.update((current) => ({ ...current, memory: { ...current.memory, trust: recordTrust(current.memory.trust, kind, "corrected"), updatedAt: now() } }));
  }

  return {
    snapshot: () => store.read(),
    async projects() {
      const config = settings();
      return (await ports.projects()).map((project) => {
        if (!hints.has(project.path)) hints.set(project.path, readHints(project.path));
        const own = config.projects[project.path];
        return { path: project.path, name: project.name, included: own?.included !== false, hints: own?.hints ?? null, defaultHints: hints.get(project.path) };
      });
    },
    computers: () => placement.computers(),
    saveSettings(patch) {
      if (typeof patch !== "object" || patch === null || Array.isArray(patch)) throw new Error("Orchestrator settings must be an object");
      store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, ...patch }) }));
      return store.read().settings;
    },
    ...createTaskSend({ store, settings, ports, addTask, now, learning, flow }),
    ...flow.actions,
    messageImages: (messageId) => ports.messageImages?.load(String(messageId)) ?? [],
    async pickProject(taskId, projectPath) {
      const task = store.task(taskId);
      if (!task || task.state === "started") return task;
      const projects = await projectList();
      if (starting.has(taskId) || store.task(taskId)?.state === "started") return store.task(taskId);
      if (!projects.some((project) => project.path === projectPath)) throw new Error("That Project isn't one Angelo can use.");
      learn("project");
      const name = projects.find((project) => project.path === projectPath)?.name ?? projectPath;
      say({ role: "user", kind: "answer", taskId, text: name });
      return startInBackground(taskId, { projectPath, role: task.role, title: task.title, reason: "You picked it" });
    },
    ...taskActions({ store, ports, chatKeyOf, dropChat, forget: limitWatch.forget }),
    async reroute(taskId, change = {}) {
      const task = store.task(taskId);
      if (!task || starting.has(taskId)) return task;
      if (task.remoteTaskId && !change.projectPath) {
        await placement.rerouteThere(taskId, change);
        learn(change.role ? "role" : "project");
        return store.task(taskId);
      }
      if (task.remoteTaskId) await placement.leave(taskId);
      else await dropChat(task);
      learn(change.projectPath && change.projectPath !== task.projectPath ? "project" : "role");
      store.updateTask(taskId, () => ({ state: "routing", sessionId: null, worktreeId: null, error: null }));
      if (!change.projectPath && !change.role) {
        void routeAndStart(taskId);
        return store.task(taskId);
      }
      return startInBackground(taskId, {
        projectPath: change.projectPath ?? task.projectPath,
        role: change.role ?? task.role,
        title: task.title,
        reason: change.projectPath ? "You picked it" : task.reason.project,
      });
    },
    importMemory() {
      if (!importing) importing = readMemory().finally(() => (importing = null));
      return store.read().memory;
    },
    whenImported: () => importing ?? Promise.resolve(),
    ...learning.actions,
    messageTask: (taskId, text) => {
      if (typeof text !== "string" || !text.trim()) throw new Error("Type what to tell the task.");
      return messageTask(taskId, text.trim().slice(0, 20000));
    },
    statuses: () => taskStatuses.here(),
    warmCall: (options) => flow.warmCall(callOptions(options)),
    capacity: () => placement.capacity(),
    startHere: (request) => placement.startHere(request),
    isStarting: (taskId) => starting.has(taskId),
    observe: (chatKey, event) => [limitWatch, assistant].forEach((watcher) => watcher.observe(chatKey, event)),
    limitRouting: (chatKey) => limitWatch.routing(chatKey),
    openAssistant: () => assistant.open(),
    assistantTools: (chatId) => assistant.tools(chatId),
    taskForChat(projectPath, sessionId) {
      return store.read().tasks.find((task) => task.projectPath === projectPath && task.sessionId === sessionId) ?? null;
    },
  };
}

module.exports = { createOrchestrator, readHints };
