const { randomUUID } = require("node:crypto");
const { MODEL_CATALOG } = require("@milagre/shared/model-catalog");
const { PROVIDERS } = require("@milagre/shared/providers");
const { ipcErrorMessage } = require("@milagre/shared/result");
const { createAdvisorReads } = require("../advisor-reads.cjs");
const { createLinkedMcpServer } = require("../linked-mcp-server.cjs");
const { createGithubIssues } = require("../github-issues.cjs");
const { createScout } = require("../orchestrator/scout.cjs");
const { createScoutRoutine } = require("../orchestrator/scout-routine.cjs");
const { createScoutSignals } = require("../orchestrator/scout-signals.cjs");

const INVESTIGATION_MS = 10 * 60_000;
const ENDS = new Set(["turn-completed", "turn-cancelled", "turn-failed"]);

const recommendedModel = (provider) =>
  MODEL_CATALOG.find((item) => item.provider === provider && item.recommended)?.id ?? MODEL_CATALOG.find((item) => item.provider === provider)?.id ?? null;

/**
 * The read-only investigations of Angelo's morning scout: a side session like a /btw question (`analysisOnly`, so it reads
 * and can't change anything) in the Project's folder, with the advisor reads and the tools it is given. `investigate`
 * resolves when the session's turn ends, or after `timeoutMs`, when the session is interrupted.
 */
function createScoutInvestigator({ agents, routing, accounts, timeoutMs = INVESTIGATION_MS }) {
  const transports = new Map();
  const server = createLinkedMcpServer({ toolsFor: (id) => transports.get(id) ?? [] });

  /** Claude when it is signed in, else the first provider with a usable account, on the Project's own account. */
  async function target(projectPath) {
    const snapshot = accounts.snapshot();
    const selection = routing.selection(projectPath);
    for (const provider of ["claude", ...PROVIDERS.filter((entry) => entry !== "claude")]) {
      const group = snapshot?.providers?.find((entry) => entry.provider === provider);
      const model = recommendedModel(provider);
      const accountId = selection[provider];
      if (!group || group.installed === false || !model || group.accounts.find((account) => account.id === accountId)?.state !== "ready") continue;
      const cli = await routing.forAccount(provider, accountId);
      if (!cli.problem) return { provider, model, accountId, cli };
    }
    return null;
  }

  async function investigate({ projectPath, prompt, tools = [] }) {
    const chosen = await target(projectPath);
    if (!chosen) throw new Error("No signed-in provider is available to look into this Project.");
    const requestId = randomUUID();
    const all = [...createAdvisorReads({ roots: [projectPath] }), ...tools];
    transports.set(requestId, all);
    let ended;
    const done = new Promise((resolve) => (ended = resolve));
    let session = null;
    let timer;
    try {
      session = agents.createSession(chosen.provider, {
        ...chosen.cli,
        cwd: projectPath,
        accountId: chosen.accountId,
        analysisOnly: true,
        sideChat: true,
        ephemeral: true,
        linked: { tools: all, url: () => server.url(requestId), toolsAvailable: () => {} },
        emit: (event) => ENDS.has(event.type) && ended(event),
      });
      const timedOut = new Promise((resolve) => (timer = setTimeout(() => resolve({ type: "timeout" }), timeoutMs)));
      timer.unref?.();
      const started = session.startTurn({ model: chosen.model, permissionMode: "ask", prompt, images: [], canStart: () => true }).then(
        () => done,
        (error) => ({ type: "turn-failed", message: ipcErrorMessage(error) }),
      );
      const event = await Promise.race([started, timedOut]);
      if (event.type === "timeout") await session.interrupt().catch(() => {});
      else if (event.type === "turn-failed") throw new Error(event.message || "The scout's session failed.");
    } finally {
      clearTimeout(timer);
      transports.delete(requestId);
      await session?.close().catch(() => {});
    }
  }

  return { investigate, close: () => server.close() };
}

/**
 * Angelo's daily scout: its Runs (`run`, for the "Daily scout" Routine's `routineId`), and the Routine itself, kept in
 * step with the `ideasScout` setting from now on: at once, and whenever that setting or the Routines change.
 */
function wireScout({ store, orchestrator, routines, commands, agents, routing, accounts, pullRequests, shutdown }) {
  const investigator = createScoutInvestigator({ agents, routing, accounts });
  shutdown?.close(() => investigator.close());
  const scout = createScout({
    settings: () => store.read().settings,
    projects: async () => {
      const hidden = new Set((await commands.get("project:recent")({})).filter((entry) => entry.hidden).map((entry) => entry.path));
      return (await orchestrator.projects()).filter((project) => project.included && !hidden.has(project.path));
    },
    signals: createScoutSignals({ pullRequests: async () => (await pullRequests?.openList?.())?.items ?? [], issues: createGithubIssues() }),
    investigate: investigator.investigate,
    ideas: {
      proposeBatch: (entries, options) => orchestrator.proposeIdeas(entries, options),
      titles: (projectPath) => orchestrator.ideaTitles(projectPath),
    },
  });
  const routine = routines ? createScoutRoutine({ store, routines }) : null;
  const wantedState = () => {
    const { settings, ideas } = store.read();
    return `${settings.enabled && settings.ideasScout}:${ideas.scoutRoutineId}`;
  };
  let seen = null;
  const reconcile = () => {
    seen = wantedState();
    return routine?.reconcile();
  };
  routines?.watch?.(() => void routine?.reconcile());
  void reconcile();
  return {
    run: scout.run,
    owns: (routineId) => routine?.isScout(routineId) === true,
    reconcile,
    /** Called on every change of the Orchestrator's state: the Routine only needs a look when the setting or its id moved. */
    storeChanged: () => seen !== wantedState() && void reconcile(),
  };
}

module.exports = { createScoutInvestigator, wireScout };
