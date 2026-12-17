const { createDirectRunner } = require("./direct-run.cjs");
const { antigravityWindowQuota } = require("../antigravity-usage.cjs");
const { secretReaches } = require("@milagre/shared/secrets");
const { createVoice, toWire } = require("../orchestrator/voice.cjs");
const { originId } = require("@milagre/shared/project-origin");
const { ANGELO_NOTICE_CHAT, ANGELO_NOTICE_PREFIX } = require("@milagre/shared/orchestrator");
const os = require("node:os");
const path = require("node:path");
const { chatKey, projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { createOrchestratorStore } = require("../orchestrator/store.cjs");
const { createOrchestrator } = require("../orchestrator/service.cjs");
const { createAutopilot } = require("../orchestrator/autopilot.cjs");
const { createMemorySync } = require("../orchestrator/memory-sync.cjs");
const { routineRuns } = require("../orchestrator/execution-grant.cjs");
const { createTaskImages } = require("../orchestrator/images.cjs");
const { uploadsRoot } = require("../mobile-uploads.cjs");
const { createTaskSweep } = require("../orchestrator/task-sweep.cjs");
const { createTaskTools } = require("../orchestrator/task-tools.cjs");
const { wireScout } = require("./scout-wiring.cjs");
const { createIdeaFollowUps } = require("../orchestrator/idea-follow-ups.cjs");
const { IDEA_ACTIONS } = require("@milagre/shared/orchestrator-ideas");
const { createRulesLane } = require("../orchestrator/rules-lane.cjs");
const { chatStatus } = require("../orchestrator/task-status.cjs");
const { replyAfter } = require("../linked-tools.cjs");
const { SWEEP_MS } = require("../done-sweep.cjs");
const { ROUTE_SCHEMA } = require("../orchestrator/router.cjs");
const { TRIAGE_SCHEMA, triageModel } = require("../orchestrator/call-triage.cjs");
const { readBoard } = require("../orchestrator/call-board.cjs");
const { createRealtimeTools, realtimeSession, startRealtime } = require("../orchestrator/realtime.cjs");
const { REALTIME_KEY_SECRET } = require("@milagre/shared/orchestrator-voice");
const { LEARN_SCHEMA } = require("../orchestrator/memory-learn.cjs");
const { claudeModel, codexModel } = require("../git-text.cjs");
const { pullRequestUrls } = require("../merged-work.cjs");
const { mergedClean, worktreeStatus } = require("../worktree-cleanup.cjs");

const QUESTION_SCHEMA = {
  type: "object",
  properties: { answers: { type: "object" }, confidence: { type: "number" }, summary: { type: "string" } },
  required: ["answers", "confidence", "summary"],
};

const FLOW_SCHEMA = {
  type: "object",
  properties: { design: { type: "boolean" }, approve: { type: "boolean" }, confidence: { type: "number" }, summary: { type: "string" } },
  required: ["design", "approve", "confidence", "summary"],
};

const MEMORY_SCHEMA = {
  type: "object",
  properties: {
    notes: {
      type: "array",
      items: {
        type: "object",
        properties: { text: { type: "string" }, group: { type: "string" }, source: { type: "string" } },
        required: ["text", "group", "source"],
        additionalProperties: false,
      },
    },
  },
  required: ["notes"],
  additionalProperties: false,
};

/**
 * The account the router runs on: the computer's selected one, else a signed-in one when that is signed out, since a
 * signed-out Codex retries its 401s for about 15 s before failing. Null when none of the provider's accounts is signed in.
 */
function routerAccount(snapshot, provider) {
  const group = snapshot?.providers?.find((entry) => entry.provider === provider);
  if (!group) return "default";
  const chosen = group.accounts.find((account) => account.id === group.selectedId);
  if (chosen?.state !== "signed-out") return group.selectedId;
  return group.accounts.find((account) => account.state === "ready")?.id ?? null;
}

function claudeSignedIn(snapshot) {
  const group = snapshot?.providers?.find((entry) => entry.provider === "claude");
  return Boolean(group && group.installed !== false && routerAccount(snapshot, "claude") !== null);
}

const ACCOUNT_RECHECK_MS = 60_000;

function routerModels({ accounts, routing, clientVersion, now = Date.now }) {
  let checked = -Infinity;
  /** Checks the accounts in the background, at most once a minute, so a sign-in in the CLI reaches the next message. */
  const recheck = (refresh) => {
    if (now() - checked < ACCOUNT_RECHECK_MS) return;
    checked = now();
    void accounts.list(refresh).catch(() => {});
  };
  const getCommand = (provider) => async () => {
    const snapshot = accounts.snapshot();
    const accountId = routerAccount(snapshot, provider);
    if (accountId !== snapshot.providers.find((entry) => entry.provider === provider)?.selectedId) recheck(true);
    else if (!snapshot.providers.some((entry) => entry.accounts.some((account) => account.state !== "unknown"))) recheck(false);
    if (accountId === null) throw new Error("no account is signed in");
    const status = await routing.forAccount(provider, accountId);
    if (status?.problem) throw new Error(status.problem);
    return status;
  };
  const make = (router, outputSchema) => {
    if (router.provider === "claude") return claudeModel({ getCommand: getCommand("claude"), model: router.model, thinking: { type: "disabled" } });
    if (router.provider === "codex") return codexModel({ getCommand: getCommand("codex"), clientVersion, outputSchema, model: router.model });
    return null;
  };
  // One model per router and schema, so a process prepared ahead of a call is the one that call finds.
  const made = new Map();
  return (router, outputSchema = ROUTE_SCHEMA) => {
    if (!made.has(outputSchema)) made.set(outputSchema, new Map());
    const models = made.get(outputSchema);
    const key = `${router.provider}:${router.model ?? ""}`;
    if (!models.has(key)) {
      for (const model of models.values()) model?.release?.();
      models.clear();
      models.set(key, make(router, outputSchema));
    }
    return models.get(key);
  };
}

function windowsUsage(windows) {
  const resets = windows.filter((window) => window.usedPercent >= 100).map((window) => Date.parse(window.resetsAt));
  return {
    usedPercent: windows.length ? Math.max(0, ...windows.map((window) => window.usedPercent)) : null,
    ...(resets.length && resets.every(Number.isFinite) ? { resetsAt: new Date(Math.max(...resets)).toISOString() } : {}),
  };
}

/**
 * A cached window whose reset has passed is skipped: its reading is from before the reset, so it would show a free account as full.
 * An Antigravity account also carries each quota's usage, since its Gemini and partner models have separate limits.
 */
function signedInAccountUsage(snapshot, now = Date.now()) {
  return (snapshot?.providers ?? [])
    .filter((entry) => entry.account?.state === "ready")
    .map((entry) => {
      const windows = (entry.windows ?? []).filter((window) => Number.isFinite(window.usedPercent) && !(Date.parse(window.resetsAt) <= now));
      const quotas =
        entry.provider === "antigravity"
          ? {
              quotas: Object.fromEntries(
                ["gemini", "partner"].map((quota) => [quota, windowsUsage(windows.filter((window) => antigravityWindowQuota(window) === quota))]),
              ),
            }
          : {};
      return { provider: entry.provider, accountId: entry.account.id, ...windowsUsage(windows), ...quotas };
    });
}

/** An undefined field is removed: a state patch can't carry undefined, so the Chat's viewers would keep the old value. */
function withTaskChat(state, sessionId, orchestrator) {
  const session = state.sessions[sessionId];
  if (!session) return state;
  const merged = Object.fromEntries(Object.entries({ ...session.orchestrator, ...orchestrator }).filter(([, value]) => value !== undefined));
  return { ...state, sessions: { ...state.sessions, [sessionId]: { ...session, orchestrator: merged } } };
}

function markTaskChat(updateProject, projectPath, sessionId, orchestrator) {
  return updateProject(projectPath, (state) => withTaskChat(state, sessionId, orchestrator), { chats: [] });
}

function taskAccountsFor({ states, accounts, routing, agentCli }) {
  const pinned = (chatId, provider) => states.states.get(projectOfKey(chatId))?.sessions?.[sessionIdFromKey(chatId)]?.orchestrator?.accounts?.[provider];
  return {
    selected: (chatId, provider) => pinned(chatId, provider) ?? accounts.selected(provider, projectOfKey(chatId)),
    cli: (chatId, provider) => {
      const accountId = pinned(chatId, provider);
      return accountId ? routing.forAccount(provider, accountId) : agentCli(provider, projectOfKey(chatId));
    },
  };
}

/** The Chat queue entry that holds the message Angelo sent there as `clientMessageId`, if it hasn't started. */
async function queuedId(states, key, clientMessageId) {
  const session = (await states.get(projectOfKey(key)))?.sessions?.[sessionIdFromKey(key)];
  return session?.queued?.find((entry) => entry.clientMessageId === clientMessageId)?.id ?? null;
}

/**
 * A lookup in its Chat's queue, found by the message id Angelo sent it under; removed only when it hasn't started.
 * `interruptTurn` interrupts the Chat only while its running turn is the one that message started (`starter`) and no
 * newer message steered it, deciding and interrupting inside the Project's state update so no message the owner sends can land in between. A turn still
 * waiting for a provider handoff's brief has the handoff cancelled instead, as Stop does.
 */
function lookupQueue(states, commands, chats = null, agents = null) {
  return {
    interruptTurn: async (key, clientMessageId) => {
      const sessionId = sessionIdFromKey(key);
      let interrupted = false;
      await states.update(
        projectOfKey(key),
        (state) => {
          if (chats?.activeTurn(key)?.starter !== clientMessageId) return state;
          const said = state.messages.findLast((message) => message.session_id === sessionId && message.role === "user");
          if (said?.clientMessageId !== clientMessageId) return state;
          interrupted = true;
          const stopping = chats.preparing?.has(key) ? chats.cancelHandoff(key) : agents?.interrupt(key);
          void stopping?.catch((error) => console.warn("Milagre couldn't stop a lookup's turn:", error.message));
          return state;
        },
        { chats: [sessionId] },
      );
      return interrupted;
    },
    queued: async (key, clientMessageId) => Boolean(await queuedId(states, key, clientMessageId)),
    removeQueued: async (key, clientMessageId) => {
      const id = await queuedId(states, key, clientMessageId);
      return Boolean(id) && (await commands.get("chat:queue-remove")({}, key, id)) === true;
    },
  };
}

async function readAssistantReply(states, chats, { projectPath, sessionId }, messageId, duplicate) {
  let result;
  await states.update(
    projectPath,
    (state) => {
      const active = duplicate ? Boolean(chats.activeTurn(chatKey(projectPath, sessionId)) || chats.willResume(state.sessions[sessionId])) : undefined;
      result = replyAfter(state, sessionId, messageId, active);
      return state;
    },
    { chats: [sessionId] },
  );
  return result;
}

/** The task sweep's ports for moving a task's Chat to Done once its pull requests merged. */
function mergedTaskPorts({ states, patchChat, byUrls }) {
  return {
    pullRequests: byUrls,
    pullRequestUrls,
    workMerged: async (projectPath, sessionId, heads) => {
      const state = await states.get(projectPath);
      const worktree = state.worktrees[state.sessions[sessionId]?.worktree_id];
      if (!worktree?.base || worktree.path === projectPath) return true;
      return mergedClean(await worktreeStatus(worktree.path, worktree.base).catch(() => null), worktree.path, heads);
    },
    markDone: (projectPath, sessionId, mergedAt) => patchChat(projectPath, sessionId, { done: true }, { family: true, mergedAt }),
  };
}

function wireRoutines({ routines, orchestrator, scout, commands, answerQuestion, stopChat, executionScopeForChat, scopeStates }) {
  routines?.useOrchestrator?.(
    routineRuns(
      (prompt, run) => (scout.owns(run.routineId) ? scout.run(prompt, run) : orchestrator.sendFromRoutine(prompt, run)),
      executionScopeForChat,
      async (chatId) => (await scopeStates.loadWithMembers(projectOfKey(chatId)))?.sessions?.[sessionIdFromKey(chatId)],
    ),
  );
  routines?.useAngelo?.({
    settings: () => orchestrator.settings(),
    memory: (projectPath) => orchestrator.memoryFor(projectPath),
    learn: (text, project, source) => orchestrator.learnFromBabysitting(text, project, source),
    stop: stopChat,
    answer: (chatId, requestId, answers, images, summary) => answerQuestion({ chatId, requestId, answers, images, summary }),
  });
  commands.handle("babysit:status", (_event, chatId) => routines?.babysitStatus(String(chatId)) ?? null);
  commands.handle("babysit:act", (_event, chatId, action, input) => routines.babysitAct(chatId, action, input ?? {}));
}

function isTaskChat(store, projectPath, session, taskId) {
  if (!session || session.archived || session.readOnlyReason || typeof taskId !== "string" || !taskId || session.orchestrator?.taskId !== taskId) return false;
  const task = store.task(taskId);
  return Boolean(
    task &&
    !task.remoteTaskId &&
    !task.remoteComputerId &&
    (task.state === "started" || task.state === "failed") &&
    task.projectPath === projectPath &&
    task.sessionId === session.id,
  );
}

/**
 * The notice for a message Angelo posted on its own (a reply after working on it, or an idea), or null: the Chat that did
 * the work (`source`) may be snoozed, which holds back finished work but not a failure (`urgent`), as for that Chat's own push.
 */
function angeloNotice(message, { source = null, urgent = false, title = null } = {}, { name, sessionOf, now = Date.now() }) {
  if (!urgent && source && Number(sessionOf(source)?.snoozed_until) > now) return null;
  return { chatId: ANGELO_NOTICE_CHAT, requestId: `${ANGELO_NOTICE_PREFIX}${message.id}`, title: title ?? name, body: message.text, ...(source && { source }) };
}

/** The rules lane of a task's checks: it reads the task behind a Chat, messages it, and blocks it when a rule fails. */
function rulesLane({ store, orchestrator, updateProject }) {
  return createRulesLane({
    store,
    taskFor: (chatId) => orchestrator.taskForChat(projectOfKey(chatId), sessionIdFromKey(chatId)),
    messageTask: (taskId, text) => orchestrator.messageTask(taskId, text),
    block: (chatId, reason) => markTaskChat(updateProject, projectOfKey(chatId), sessionIdFromKey(chatId), { blocked: { reason, at: Date.now() } }),
  });
}

function registerOrchestrator(
  { commands, dataDir, emit, chats, agents, states, accounts, routing, agentCli, version, doneSettings, shutdown, pullRequests, validation, secrets },
  {
    projectRegistry,
    projectName,
    updateProject,
    defaultProjectBase,
    stopChat,
    archiveChat,
    patchChat,
    respondPermission,
    answerQuestion,
    remote,
    git,
    routines,
    notifyWaiting,
  },
  { heldState, scopeStates, executionScopeForChat, aside },
) {
  let memorySync = null;
  let scout = null;
  const byUrls = async (urls) => (await pullRequests?.byUrls(urls)) ?? [];
  const store = createOrchestratorStore({
    file: path.join(dataDir, "orchestrator.json"),
    emit: (channel, value) => {
      emit(channel, value);
      memorySync?.changed();
      scout?.storeChanged();
    },
  });
  memorySync = createMemorySync({ store, remote, schedule: (run, ms) => setTimeout(run, ms).unref() });
  setTimeout(() => void memorySync.pushNow().catch(() => {}), 15_000).unref();
  const routerCall = routerModels({ accounts, routing, clientVersion: version });
  const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error("timed out")), ms).unref?.())]);
  const voice = createVoice({ dataDir, onChange: (state) => emit("voice:model", state) });
  commands.handle("voice:status", () => voice.status());
  commands.handle("voice:prepare", () => voice.prepare());
  commands.handle("voice:synthesize", async (_event, text, options) => toWire(await voice.synthesize(text, options ?? {})));
  commands.handle("voice:cancel", () => voice.cancel());
  commands.handle("orchestrator:call:warm", (_event, options) => orchestrator.warmCall(options ?? {}));
  commands.handle("orchestrator:assistant:open", () => orchestrator.openAssistant());
  const images = createTaskImages({ dir: path.join(dataDir, "orchestrator-images") });
  const messageImages = createTaskImages({ dir: path.join(dataDir, "orchestrator-message-images") });
  const runDirect = createDirectRunner({
    projects: async () => (await projectRegistry().list()).map((project) => ({ path: project.path, name: project.name || projectName(project.path) })),
    models: (scope) => commands.get("agent:models")({}, scope),
    createWorktree: async (projectPath, title) =>
      (await commands.get("worktree:create")({}, { projectPath, baseBranch: await defaultProjectBase(projectPath), prompt: title })).worktreeId,
    send: async (request) => {
      const { sessionId, started } = await chats.send(request);
      void started?.catch?.((error) => console.warn("A direct Chat failed to start:", error.message));
      return { sessionId };
    },
  });
  commands.handle("chat:run", (_event, request) => runDirect(request));
  const orchestrator = createOrchestrator({
    store,
    ports: {
      runDirect,
      images,
      messageImages,
      uploadsRoot: () => uploadsRoot(dataDir),
      models: (projectPath) => commands.get("agent:models")({}, projectPath),
      taskStatus: (task, prs) => {
        const key = chatKey(task.projectPath, task.sessionId);
        return chatStatus(states.states.get(task.projectPath)?.sessions?.[task.sessionId], chats.runs?.[key], chats.busyChats?.().has(key) ?? false, prs);
      },
      taskPullRequests: (task) => pullRequestUrls(states.states.get(task.projectPath)?.sessions?.[task.sessionId]),
      pullRequests: byUrls,
      projects: async () => (await projectRegistry().list()).map((project) => ({ path: project.path, name: project.name || projectName(project.path) })),
      selectedAccount: (provider, projectPath) => accounts.selected(provider, projectPath) ?? null,
      accountUsage: async () => signedInAccountUsage(await commands.get("usage:accounts:cached")({})),
      accountAvailable: async (provider, id) => {
        const group = (await accounts.list()).providers.find((entry) => entry.provider === provider);
        const state = group?.accounts.find((account) => account.id === id)?.state;
        return group?.installed !== false && (state === "ready" || state === "unknown");
      },
      createWorktree: async (projectPath, title) =>
        (await commands.get("worktree:create")({}, { projectPath, baseBranch: await defaultProjectBase(projectPath), prompt: title })).worktreeId,
      projectWorktree: async (projectPath) => Object.values((await states.get(projectPath)).worktrees).find((worktree) => worktree.path === projectPath)?.id,
      emptyChat: async (projectPath, worktreeId, { title, orchestrator }) => {
        const sessionId = await chats.emptyChat(projectPath, worktreeId, { title });
        await markTaskChat(updateProject, projectPath, sessionId, orchestrator);
        return sessionId;
      },
      send: async (request) => {
        const { started, sessionId, duplicate } = await chats.send(request);
        void started?.catch?.((error) => console.warn("[orchestrator] a task's first turn failed to start:", error.message));
        return { sessionId, duplicate };
      },
      setHidden: (projectPath, sessionId, hidden) => markTaskChat(updateProject, projectPath, sessionId, { hidden }),
      chatKey,
      stop: stopChat,
      ...lookupQueue(states, commands, chats, agents),
      archive: (projectPath, sessionId) => archiveChat(projectPath, sessionId),
      unarchive: (projectPath, sessionId) => commands.get("chat:patch")({}, projectPath, sessionId, { archived: false }),
      hasQueued: async (projectPath, sessionId) => Boolean((await states.get(projectPath))?.sessions?.[sessionId]?.queued?.length),
      deleteChat: (projectPath, sessionId) => commands.get("chat:delete")({}, projectPath, sessionId),
      placeChat: async (projectPath, sessionId, column) => {
        await commands.get("chat:patch")({}, projectPath, sessionId, { done: column === "done" });
        await markTaskChat(updateProject, projectPath, sessionId, { column: column === "done" ? undefined : column });
      },
      routerCall: (router) => routerCall(router),
      triageCall: (router) => {
        const fast = triageModel(router, { claude: claudeSignedIn(accounts.snapshot()) });
        return fast ? routerCall(fast, TRIAGE_SCHEMA) : null;
      },
      board: () =>
        readBoard({
          busy: chats.busyChats?.() ?? new Set(),
          runs: chats.runs ?? {},
          sessionOf: (key) => states.states.get(projectOfKey(key))?.sessions?.[sessionIdFromKey(key)],
          projectName,
          pullRequests: commands.get("pull-requests:list") ? () => commands.get("pull-requests:list")({}, { state: "open" }) : null,
          withTimeout,
        }),
      chatsHome: async () => (await commands.get("chats:ensure")({})).path,
      chatExists: async ({ projectPath, sessionId }) => {
        const session = (await states.get(projectPath).catch(() => null))?.sessions?.[sessionId];
        return Boolean(session && !session.archived);
      },
      sendStatus: (projectPath, messageId) => chats.sendStatus(projectPath, messageId),
      replyAfter: (chat, messageId, duplicate) => readAssistantReply(states, chats, chat, messageId, duplicate),
      serviceNames: async () =>
        (
          (await commands
            .get("connectors:list")({})
            .catch(() => null)) ?? []
        )
          .map((connector) => connector.name)
          .filter(Boolean),
      speakAhead: (lines, voices) => voice.ahead(lines, voices),
      notify: (message, meta) => {
        const sessionOf = (key) => heldState(projectOfKey(key))?.sessions?.[sessionIdFromKey(key)];
        const notice = angeloNotice(message, meta, { name: store.read().settings.name, sessionOf });
        if (notice) notifyWaiting?.(notice);
      },
      memoryCall: (router) => routerCall(router, MEMORY_SCHEMA),
      learnCall: (router) => routerCall(router, LEARN_SCHEMA),
      remote,
      originOf: async (projectPath) => (await git.text(projectPath, ["remote", "get-url", "origin"])).trim().replace(/\.git$/, "") || null,
      capacity: async () => {
        const load = os.loadavg()[0] / Math.max(1, os.cpus().length);
        const memory = (
          await commands
            .get("computer:resources:read")({}, {})
            .catch(() => null)
        )?.memory;
        const secrets = await commands
          .get("secrets:list")({})
          .then((list) => list.filter((secret) => secret.unattended).map(({ name, projects }) => ({ name, projects })))
          .catch(() => null);
        return {
          cpu: Math.min(1, load),
          memoryFree: memory?.total ? memory.available / memory.total : os.freemem() / os.totalmem(),
          agents: chats.busyChats?.().size ?? 0,
          ...(secrets ? { secrets } : {}),
        };
      },
      requiredSecrets: async (origin) =>
        (
          await commands
            .get("secrets:list")({})
            .catch(() => [])
        )
          .filter((secret) => secret.unattended && secretReaches(secret, { origin: originId(origin), unattended: true }))
          .map((secret) => secret.name),
      secretsReaching: (secrets, origin) =>
        (Array.isArray(secrets) ? secrets : [])
          .filter(
            (secret) => secret && typeof secret === "object" && secretReaches({ ...secret, unattended: true }, { origin: originId(origin), unattended: true }),
          )
          .map((secret) => secret.name),
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref()),
      withTimeout,
    },
  });
  scout = wireScout({ store, orchestrator, routines, commands, agents, routing, accounts, pullRequests, shutdown });
  wireRoutines({ routines, orchestrator, scout, commands, answerQuestion, stopChat, executionScopeForChat, scopeStates });
  registerTaskCommands(commands, orchestrator, memorySync, store, heldState);
  registerRealtimeCommands(commands, orchestrator, store, secrets);
  const taskSweep = createTaskSweep({
    store,
    ports: {
      doneSettings: () => doneSettings.read(),
      busy: () => chats.busyChats?.() ?? new Set(),
      heldState: (projectPath) => states.states.get(projectPath),
      chatKey,
      archive: (projectPath, sessionId) => archiveChat(projectPath, sessionId),
      ...mergedTaskPorts({ states, patchChat, byUrls: pullRequests ? byUrls : null }),
      images,
      remote,
      withTimeout,
    },
  });
  taskSweep.start(SWEEP_MS);
  shutdown?.stop(() => taskSweep.stop());
  const autopilot = createAutopilot({
    store,
    ports: {
      sessionOf: (chatId) => states.states.get(projectOfKey(chatId))?.sessions?.[sessionIdFromKey(chatId)],
      respondPermission,
      answerQuestion,
      note: (chatId, summary) =>
        void chats.addNote(chatId, { body: `Angelo answered for you: ${summary}.`, context: { kind: "orchestrator-answer", summary } }),
      questionCall: (router) => routerCall(router, QUESTION_SCHEMA),
      flowCall: (router) => routerCall(router, FLOW_SCHEMA),
      runPrompt: (routine) => routines?.runPrompt(routine),
      flowApproval: (runId, stepId) => routines?.flowApproval(runId, stepId) ?? null,
      approveFlow: (runId, summary) => routines?.autopilotApprove(runId, summary),
      planFlow: (runId, stepId, plan) => routines?.autopilotPlan(runId, stepId, plan),
    },
  });
  routines?.onApprovalWaiting((waiting) => autopilot.considerFlow(waiting));
  const suggestions = require("../orchestrator/work-suggestions.cjs").createWorkSuggestions({
    store,
    orchestrator,
    executionScopeForChat,
    sessionOf: (chatId) => heldState(projectOfKey(chatId))?.sessions?.[sessionIdFromKey(chatId)],
  });
  commands.handle("orchestrator:suggestion:resolve", (_event, id, action) => suggestions.resolve(id, action));
  const followUps = wireIdeas({ commands, store, orchestrator, heldState, shutdown, aside });
  const taskTools = createTaskTools({
    taskOf: (chatId) => states.states.get(projectOfKey(chatId))?.sessions?.[sessionIdFromKey(chatId)]?.orchestrator ?? null,
    mark: (chatId, patch) => markTaskChat(updateProject, projectOfKey(chatId), sessionIdFromKey(chatId), patch),
  });
  const watcher = {
    queueRemoved: orchestrator.queueRemoved,
    observe(chatId, event) {
      autopilot.observe(chatId, event);
      orchestrator.observe(chatId, event);
      taskTools.observe(chatId, event);
      followUps.observe(chatId, event);
    },
    limitRouting: (chatId) => orchestrator.limitRouting(chatId),
    tools: (chatId) => [...taskTools.definitions(chatId), ...suggestions.tools(chatId), ...orchestrator.assistantTools(chatId)],
    close: () => autopilot.close(),
  };
  validation?.useTaskChecks(rulesLane({ store, orchestrator, updateProject }));
  return {
    isTaskChat: (projectPath, session, taskId) => isTaskChat(store, projectPath, session, taskId),
    taskAccounts: taskAccountsFor({ states, accounts, routing, agentCli }),
    autopilot: watcher,
  };
}

module.exports = {
  angeloNotice,
  claudeSignedIn,
  isTaskChat,
  lookupQueue,
  readAssistantReply,
  registerOrchestrator,
  registerTaskCommands,
  routerAccount,
  routerModels,
  signedInAccountUsage,
  withTaskChat,
};

/** A realtime call's three commands: start it (a client secret, or the answer to a desktop's WebRTC offer), run its tools, and keep its turns. */
function registerRealtimeCommands(commands, orchestrator, store, secrets) {
  const askedFor = (taskId) => store.read().messages.findLast((message) => message.role === "user" && message.taskId === taskId)?.id ?? null;
  const tools = createRealtimeTools({
    context: () => orchestrator.callBoard(),
    send: async (text, options) => ({ messageId: askedFor((await orchestrator.send(text, options))?.id) }),
    answerIdea: (messageId, action) => {
      const idea = orchestrator.resolveIdea(messageId, action);
      return { status: idea?.status ?? null, messageId: idea?.taskId ? askedFor(idea.taskId) : null };
    },
  });
  commands.handle("orchestrator:realtime:start", async (_event, options) => {
    const settings = orchestrator.settings();
    if (!settings.enabled || !settings.realtimeVoice) throw new Error("Realtime voice is off in Settings › Angelo › Voice calls.");
    const sdp = typeof options?.sdp === "string" && options.sdp ? options.sdp : null;
    const [key, context] = await Promise.all([secrets?.vault.hostValue(REALTIME_KEY_SECRET, "realtime voice call") ?? null, orchestrator.callBoard()]);
    return startRealtime({ key, sdp, session: realtimeSession({ settings, context, transport: sdp ? "webrtc" : "websocket" }) });
  });
  commands.handle("orchestrator:realtime:tool", (_event, call, name, args) =>
    tools(String(call ?? ""), String(name ?? ""), args && typeof args === "object" && !Array.isArray(args) ? args : {}),
  );
  commands.handle("orchestrator:realtime:turn", (_event, call, heard, said) => orchestrator.recordCallTurn(call, heard, said));
}

function registerTaskCommands(commands, orchestrator, memorySync, store, heldState) {
  commands.handle("chat:task-target", (_event, projectPath, sessionId, taskId) => {
    if (!Number.isSafeInteger(sessionId) || sessionId < 1) return false;
    const session = heldState(projectPath)?.sessions[sessionId];
    return session?.id === sessionId && isTaskChat(store, projectPath, session, taskId);
  });
  commands.handle("orchestrator:read", () => orchestrator.snapshot());
  commands.handle("orchestrator:projects", () => orchestrator.projects());
  commands.handle("orchestrator:computers", () => orchestrator.computers());
  commands.handle("orchestrator:settings:save", (_event, patch) => orchestrator.saveSettings(patch));
  commands.handle("orchestrator:send", (event, prompt, options) =>
    orchestrator.send(prompt, options ?? {}, event?.localMcp?.executionGrant, event?.localMcp?.handoff, { typed: !event?.localMcp }),
  );
  commands.handle("orchestrator:task:project", (_event, taskId, projectPath) => orchestrator.pickProject(String(taskId), String(projectPath)));
  commands.handle("orchestrator:task:sidebar", (_event, taskId, shown) => orchestrator.showInSidebar(String(taskId), shown === true));
  commands.handle("orchestrator:task:undo", (_event, taskId) => orchestrator.undo(String(taskId)));
  commands.handle("orchestrator:task:move", (_event, taskId, column) => orchestrator.move(String(taskId), String(column)));
  commands.handle("orchestrator:task:delete", (_event, taskId) => orchestrator.remove(String(taskId)));
  commands.handle("orchestrator:task:reroute", (_event, taskId, change) => orchestrator.reroute(String(taskId), change ?? {}));
  commands.handle("orchestrator:task:dismiss", (_event, taskId) => orchestrator.dismiss(String(taskId)));
  commands.handle("orchestrator:task:answer", (_event, taskId, answer) => orchestrator.answer(String(taskId), answer));
  commands.handle("orchestrator:task:start", (_event, taskId) => orchestrator.startNow(String(taskId)));
  commands.handle("orchestrator:task:cancel", (_event, taskId) => orchestrator.cancel(String(taskId)));
  commands.handle("orchestrator:task:checks", (_event, taskId, change) => orchestrator.changeChecks(String(taskId), change));
  commands.handle("orchestrator:task:message", (_event, taskId, text) => orchestrator.messageTask(String(taskId), text));
  commands.handle("orchestrator:memory:import", () => orchestrator.importMemory());
  commands.handle("orchestrator:capacity", () => orchestrator.capacity());
  commands.handle("orchestrator:files:held", (_event, request) => orchestrator.heldFiles(request ?? {}));
  commands.handle("orchestrator:statuses", () => orchestrator.statuses());
  commands.handle("orchestrator:message:stop", (_event, messageId) => orchestrator.stopMessage(String(messageId)));
  commands.handle("orchestrator:message:images", (_event, messageId) => orchestrator.messageImages(String(messageId)));
  commands.handle("orchestrator:message:react", (_event, messageId, emoji) => orchestrator.react(String(messageId), typeof emoji === "string" ? emoji : null));
  commands.handle("orchestrator:cancel-handoff", (_event, request) => orchestrator.cancelHandoff(request ?? {}));
  commands.handle("orchestrator:start-here", (_event, request) => orchestrator.startHere(request ?? {}));
  commands.handle("orchestrator:memory:save", (_event, notes) => orchestrator.saveMemoryNotes(notes));
  commands.handle("orchestrator:memory:forget", () => orchestrator.forgetMemory());
  commands.handle("orchestrator:memory:merge", (_event, memory) => memorySync.merge(memory));
}

const IDEAS_TICK_MS = 60_000;

/** Angelo's ideas: Do it and Not now from the apps, follow-up reviews after its tasks, and held ideas posted when their time comes. */
function wireIdeas({ commands, store, orchestrator, heldState, shutdown, aside }) {
  commands.handle("orchestrator:idea:resolve", (_event, messageId, action) => {
    if (!IDEA_ACTIONS.includes(action)) throw new Error("Unknown idea action.");
    return orchestrator.resolveIdea(String(messageId), action);
  });
  const timer = setInterval(() => {
    try {
      orchestrator.ideasTick();
    } catch (error) {
      console.warn("[orchestrator] couldn't post held ideas:", error.message);
    }
  }, IDEAS_TICK_MS);
  timer.unref?.();
  shutdown?.stop(() => clearInterval(timer));
  return createIdeaFollowUps({
    store,
    settings: () => store.read().settings,
    now: () => Date.now(),
    taskOfChat: (chatId) => orchestrator.taskForChat(projectOfKey(chatId), sessionIdFromKey(chatId)),
    sessionOf: (chatId) => heldState(projectOfKey(chatId))?.sessions?.[sessionIdFromKey(chatId)],
    aside,
    ideas: { propose: (input, origin) => orchestrator.proposeIdea(input, origin), titles: (projectPath) => orchestrator.ideaTitles(projectPath) },
  });
}
