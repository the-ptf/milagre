const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const {
  normalizeOrchestratorSettings,
  titleFromPrompt,
  recordTrust,
  normalizeTaskOutcome,
  taskPermissionMode,
  BOARD_COLUMNS,
} = require("@milagre/shared/orchestrator");
const { analysisPrompt } = require("./analysis.cjs");
const { assertExecutionGrant } = require("./execution-grant.cjs");
const { createAccounts, createLimitWatch, markExhausted } = require("./limits.cjs");
const { createAssistant } = require("./assistant.cjs");
const { IDEA_SPOKEN } = require("@milagre/shared/orchestrator-ideas");
const { createIdeas } = require("./ideas.cjs");
const { createTaskSend } = require("./task-send.cjs");
const { createTaskFlow } = require("./task-flow.cjs");
const { createTaskReports } = require("./task-reports.cjs");
const { createTaskStart } = require("./task-start.cjs");
const { createTaskAccess } = require("./access.cjs");
const { conversationLines } = require("./recall.cjs");
const { createTaskStatuses } = require("./task-status.cjs");
const { importMemory } = require("./memory-import.cjs");
const { createLearning, LEARNED_SOURCE, memoryForTask } = require("./memory-learn.cjs");
const { createPlacement } = require("./placement.cjs");
const { createStartTimings } = require("./start-timings.cjs");
const { savedImages } = require("./images.cjs");
const { ownerReaction } = require("./reactions.cjs");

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
      notes: [
        ...current.memory.notes.filter((note) => note.source === "Milagre" || note.source === LEARNED_SOURCE || note.source === "PR review"),
        ...result.notes,
      ],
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
  if (options?.routerOnly === true) return { routerOnly: true };
  const voices = options?.voices;
  if (!voices || typeof voices !== "object") return {};
  const name = (value) => (typeof value === "string" && value.length <= 40 ? value : undefined);
  const language = voices.language === "pt" || voices.language === "en" ? voices.language : undefined;
  return { voices: { en: name(voices.en), pt: name(voices.pt), speed: Number(voices.speed) || 1, language } };
}

/** Moves a task whose first turn hit a usage limit to a new Chat in its Worktree; false hands it back to the normal limit recovery. */
async function moveTask({ store, ports, start, starting, announce }, task, room, current) {
  if (await ports.hasQueued?.(task.projectPath, task.sessionId)) return false;
  if (!current()) return true;
  const kept = () => store.task(task.id)?.sessionId === task.sessionId;
  const retire = async () => {
    const archived = await ports.archive(task.projectPath, task.sessionId);
    try {
      await archived?.stopped;
    } catch (error) {
      await ports.unarchive(task.projectPath, task.sessionId);
      throw error;
    }
  };
  starting.add(task.id);
  store.updateTask(task.id, () => ({ state: "routing", step: null, limit: null, error: null }));
  try {
    const route = {
      projectPath: task.projectPath,
      worktreeId: task.worktreeId,
      title: task.title,
      reason: task.reason.project,
      roleReason: task.reason.role,
    };
    const started = await start(task.id, { ...route, room, replaces: { current, retire } });
    if (kept()) store.updateTask(task.id, () => ({ state: task.state, step: null }));
    else announce(started);
    return true;
  } catch (error) {
    if (!kept()) {
      store.updateTask(task.id, () => ({ state: "failed", step: null, error: String(error?.message ?? error).slice(0, 300) }));
      announce(store.task(task.id));
      return true;
    }
    console.warn("[orchestrator] couldn't move a limited task, so it waits for its account:", error.message);
    store.updateTask(task.id, () => ({ state: task.state, step: null }));
    return false;
  } finally {
    starting.delete(task.id);
  }
}

function createReroute({ store, starting, rerouting, placement, learn, dropChat, routeAndStart, startInBackground }) {
  return async function reroute(taskId, change = {}) {
    const task = store.task(taskId);
    if (!task) return task;
    if (starting.has(taskId) || rerouting.has(taskId)) {
      if (task.sourceChatId && (change.projectPath || change.role)) throw new Error("The task is still starting or changing. Try again after it starts.");
      return task;
    }
    rerouting.add(taskId);
    try {
      store.updateTask(taskId, (current) => ({ reroutes: (current.reroutes ?? 0) + 1 }));
      if (task.remoteTaskId && !change.projectPath) {
        if ((await placement.rerouteThere(taskId, change)) !== false) learn(change.role ? "role" : "project");
        return store.task(taskId);
      }
      if (task.remoteTaskId) {
        if (!(await placement.leave(taskId))) return null;
      } else await dropChat(task);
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
    } finally {
      rerouting.delete(taskId);
    }
  };
}

/** Do it on an idea: a task in the idea's Project, briefed with it and started like one the owner typed. */
function ideaStarter({ store, settings, now, addTask, flow, learning }) {
  return (message, { taskId: id, said, extra, sentAs, call }) => {
    const { idea } = message;
    const prompt = [idea.title, idea.brief, extra ? `The owner added: ${extra}` : ""].filter(Boolean).join("\n\n");
    const permissionMode = taskPermissionMode(settings().permissionMode, idea.fromTaskId ? store.task(idea.fromTaskId)?.permissionMode : undefined);
    const doIt = {
      id: randomUUID(),
      at: now(),
      role: "user",
      text: said,
      taskId: id,
      replyTo: { id: message.id, text: idea.title },
      pending: true,
      ...(sentAs && { sentAs }),
      ...(call && { call }),
    };
    addTask(prompt, permissionMode, [], settings().outcome, prompt, null, {
      id,
      message: doIt,
      execution: true,
      ...(idea.projectPath && { pinnedProjectPath: idea.projectPath, executionGrant: { projectPaths: [idea.projectPath], permissionMode } }),
    });
    if (call) flow.promise(doIt.id, { promised: IDEA_SPOKEN[settings().callLanguage === "pt" ? "pt" : "en"].yes });
    void learning.after(flow.routeAndStart(id, doIt.id), doIt);
    return id;
  };
}

/** The Projects Angelo may route to, and every Project as Settings lists it, each with its hints. */
function createProjectLists({ ports, settings }) {
  const hints = new Map();
  const hintsOf = (projectPath) => {
    if (!hints.has(projectPath)) hints.set(projectPath, readHints(projectPath));
    return hints.get(projectPath);
  };
  return {
    async projectList() {
      const config = settings();
      const listed = await ports.projects();
      return listed
        .filter((project) => config.projects[project.path]?.included !== false)
        .map((project) => ({ path: project.path, name: project.name, hints: config.projects[project.path]?.hints ?? hintsOf(project.path) }));
    },
    async projects() {
      const config = settings();
      return (await ports.projects()).map((project) => {
        const own = config.projects[project.path];
        return { path: project.path, name: project.name, included: own?.included !== false, hints: own?.hints ?? null, defaultHints: hintsOf(project.path) };
      });
    },
  };
}

function createOrchestrator({ store, ports, now = () => Date.now() }) {
  const starting = new Set();
  const rerouting = new Set();
  const timings = createStartTimings({ now });
  const access = createTaskAccess({
    store,
    projectName: async (projectPath) => (await ports.projects()).find((project) => project.path === projectPath)?.name,
  });
  function settings() {
    return store.read().settings;
  }

  const accounts = createAccounts({ ports, settings, now });

  const { projectList, projects } = createProjectLists({ ports, settings });

  function addTask(prompt, permissionMode, images = [], outcome = settings().outcome, request = null, analysis = null, { receipt, message, ...details } = {}) {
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
    ports.images.prune([...store.read().tasks.map((entry) => entry.id), task.id]);
    store.update(
      (current) => ({
        ...current,
        tasks: [...current.tasks, task],
        messages: message ? [...current.messages, message] : current.messages,
        suggestions: details.id ? current.suggestions.map((entry) => (entry.id === task.id ? { ...entry, status: "accepted" } : entry)) : current.suggestions,
      }),
      { receipt },
    );
    return task.id;
  }

  const imagesOf = (task) => savedImages(ports.images, task);
  const start = createTaskStart({
    store,
    ports,
    settings,
    access,
    accounts,
    imagesOf,
    timings,
    now,
    sendFirst: (chatKey, send) => limitWatch.sendFirst(chatKey, send),
  });

  async function messageTask(taskId, text, files = [], images = []) {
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
      images,
      files,
    });
    return store.task(taskId);
  }

  const taskStatuses = createTaskStatuses({ store, ports });
  /** A reply Angelo posts after working on it in the background: the owner hears of it on desktop and phone. */
  const notify = (message, meta) => ports.notify?.(message, meta);
  const assistant = createAssistant({ store, settings, ports: timings.calls.sending(ports), callTimings: timings.calls, now, notify });
  const taskReports = createTaskReports({
    store,
    chatKeyOf,
    say: (message, meta) => {
      const saved = store.addMessage({ at: now(), ...message });
      if (saved) notify(saved, meta);
    },
  });
  const placement = createPlacement({ store, ports, settings, projectList, addTask, imagesOf, start: startInBackground, starting, rerouting, dropChat });
  const flow = createTaskFlow({
    store,
    ports,
    settings,
    now,
    starting,
    rerouting,
    timings,
    projectList,
    access,
    start,
    async placeElsewhere(taskId, route) {
      timings.enter(taskId, "computers");
      const placed = await placement.placeElsewhere(taskId, route);
      if (placed) timings.elsewhere(taskId, placed.computer);
      return placed;
    },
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
    restart: (task, room, current) => moveTask({ store, ports, start, starting, announce }, task, room, current),
    alert: (task, exhausted) => say({ role: "event", kind: "failed", taskId: task.id, text: markExhausted(store, task.id, exhausted, now()) }),
  });

  let importing = null;

  const readMemory = () => readMemoryInto({ store, ports, settings, now });

  function startInBackground(taskId, route) {
    starting.add(taskId);
    store.updateTask(taskId, () => ({
      state: "routing",
      step: null,
      projectPath: route.projectPath,
      title: route.title,
      sessionId: null,
      limit: null,
      error: null,
    }));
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

  async function dropChat(task, requireConfirmation = false) {
    const chatKey = chatKeyOf(task);
    if (!chatKey) return;
    limitWatch.forget(chatKey);
    if (requireConfirmation) {
      await ports.stop(chatKey);
      const archived = await ports.archive(task.projectPath, task.sessionId);
      await archived?.stopped;
      return;
    }
    await ports.stop(chatKey).catch(() => {});
    await ports.archive(task.projectPath, task.sessionId).catch(() => {});
  }

  placement.resumeReserved();

  function learn(kind) {
    store.update((current) => ({ ...current, memory: { ...current.memory, trust: recordTrust(current.memory.trust, kind, "corrected"), updatedAt: now() } }));
  }

  const startIdea = ideaStarter({ store, settings, now, addTask, flow, learning });
  const ideas = createIdeas({ store, settings, now, startTask: startIdea, notify });

  return {
    snapshot: () => ({ ...store.read(), canResolveSuggestions: true }),
    settings: () => settings(),
    memoryFor: (projectPath) => memoryForTask(store.read().memory.notes, projectPath),
    learnFromBabysitting: (text, project, source) => learning.fromBabysitting(text, project, source),
    projects,
    computers: () => placement.computers(),
    saveSettings(patch) {
      if (typeof patch !== "object" || patch === null || Array.isArray(patch)) throw new Error("Orchestrator settings must be an object");
      store.update((current) => ({ ...current, settings: normalizeOrchestratorSettings({ ...current.settings, ...patch }) }));
      return store.read().settings;
    },
    acceptSuggestion(entry, prompt, executionGrant) {
      const message = { id: randomUUID(), at: now(), role: "user", text: prompt, taskId: entry.id, sourceChatId: entry.chatId, pending: true };
      const id = addTask(prompt, executionGrant.permissionMode, [], settings().outcome, prompt, null, {
        id: entry.id,
        message,
        sourceChatId: entry.chatId,
        executionGrant,
        execution: true,
      });
      void learning.after(routeAndStart(id, message.id), message);
    },
    ...createTaskSend({ store, settings, ports, addTask, now, learning, flow, access, callTimings: timings.calls, ideas }),
    proposeIdea: (input, origin) => ideas.propose(input, origin),
    proposeIdeas: (entries, options) => ideas.proposeBatch(entries, options),
    ideaTitles: (projectPath) => ideas.titles(projectPath),
    resolveIdea: (messageId, action) => ideas.resolve(messageId, action),
    react: (messageId, emoji) => ownerReaction(store, messageId, emoji, now()),
    ideasTick: () => ideas.tick(),
    ...flow.actions,
    stopMessage: (messageId) => flow.stopMessage(messageId),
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
    reroute: createReroute({ store, starting, rerouting, placement, learn, dropChat, routeAndStart, startInBackground }),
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
    callBoard: () => flow.callBoard(),
    /** A turn a realtime call answered itself: what the caller said and the answer, folded into the call's row. */
    recordCallTurn(call, heard, said) {
      const id = typeof call === "string" ? call.slice(0, 64) : "";
      const words = typeof heard === "string" ? heard.trim().slice(0, 4000) : "";
      const answer = typeof said === "string" ? said.trim().slice(0, 4000) : "";
      if (!id || !words || !answer) return;
      const asked = say({ role: "user", text: words, call: id });
      if (asked) say({ role: "bot", text: answer, answers: asked.id });
    },
    capacity: () => placement.capacity(),
    heldFiles: (request) => placement.heldFiles(request),
    startHere: (request) => placement.startHere(request),
    cancelHandoff: (request) => placement.cancelHandoff(request),
    isStarting: (taskId) => starting.has(taskId),
    observe: (chatKey, event) => [limitWatch, assistant, timings, taskReports].forEach((watcher) => watcher.observe(chatKey, event)),
    limitRouting: (chatKey) => limitWatch.routing(chatKey),
    openAssistant: () => assistant.open(),
    queueRemoved: flow.queueRemoved,
    assistantTools: (chatId) => assistant.tools(chatId),
    taskForChat(projectPath, sessionId) {
      return store.read().tasks.find((task) => task.projectPath === projectPath && task.sessionId === sessionId) ?? null;
    },
  };
}

module.exports = { createOrchestrator, readHints };
