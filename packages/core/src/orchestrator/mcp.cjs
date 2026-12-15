const crypto = require("node:crypto");
const { isDirectRun } = require("@milagre/shared/direct-run");
const { z } = require("zod");
const { executionGrant } = require("./execution-grant.cjs");
const { REACT_TOOL } = require("@milagre/shared/orchestrator-reactions");

const handoffKey = (context, requestId, prompt) =>
  requestId
    ? crypto
        .createHash("sha256")
        .update(JSON.stringify([context?.caller ?? context?.connectionId ?? null, requestId, prompt]))
        .digest("hex")
    : null;

/** The card in the calling Chat when Angelo routes its handoff outside the Chat's grant; approving it widens that task's grant only. */
function accessAsk(context, requestScope, assertActive) {
  if (!context?.caller || !requestScope) return null;
  return async (projectPath, task) => {
    assertActive();
    await requestScope(context.caller, projectPath, context.grant, (name) => ({
      title: `Let Angelo start this task in "${name}"?`,
      description: `Angelo routed the task this Chat handed it to "${name}", which this Chat can't reach. Allow lets Angelo start it there.`,
      detail: JSON.stringify({ projectPath, task: task?.title ?? null }, null, 2),
    }));
    assertActive();
  };
}

function orchestratorMcpMethods({ send, read, saveSettings, answer, react, runDirect, callerMode, requestScope }) {
  return {
    directRun: (request, assertActive) => {
      assertActive();
      return runDirect({ ...request, permissionMode: "ask" });
    },
    async orchestratorConversation({ limit = 30 } = {}) {
      const { settings, messages } = await read();
      return settings.enabled ? messages.slice(-limit) : [];
    },
    orchestratorAnswer: ({ taskId, answer: text }, assertActive) => {
      assertActive();
      return answer(taskId, text);
    },
    async orchestratorReact({ messageId, emoji }, assertActive, currentScope) {
      assertActive();
      if (currentScope?.()?.projectPaths !== "*")
        throw new Error("Angelo's conversation spans every Project: reacting needs a connection granted All Projects in Milagre Settings > Milagre.");
      if (!(await read()).settings.enabled) throw new Error("Angelo is off.");
      react(messageId, emoji);
      return { messageId, emoji };
    },
    orchestratorSend: async ({ prompt, replyTo, analysis, execution, requestId }, assertActive, context) => {
      assertActive();
      const grant = execution || context?.caller ? await executionGrant(context, callerMode, assertActive) : null;
      const options = {
        ...(replyTo ? { replyTo } : {}),
        ...(analysis ? { analysis } : {}),
        ...(execution ? { execution } : {}),
        ...(isDirectRun(prompt) ? { permissionMode: "ask" } : {}),
      };
      const requestAccess = accessAsk(context, requestScope, assertActive);
      if (!execution) return requestAccess ? send(prompt, options, grant, { key: null, requestAccess, wait: false }) : send(prompt, options, grant);
      const handoff = { key: handoffKey(context, requestId, prompt), requestAccess };
      const task = await send(prompt, options, grant, handoff);
      if (task?.state === "failed") throw new Error(`The task did not start: ${task.error ?? "Angelo couldn't start it."}`);
      return task;
    },
    orchestratorOutcome: ({ outcome }, assertActive) => {
      assertActive();
      return saveSettings({ outcome });
    },
    async orchestratorTasks() {
      const { settings, tasks } = await read();
      return settings.enabled ? tasks : [];
    },
  };
}

function orchestratorTools({ read, act, host, assertActive, caller, currentScope, connectionId, grant }) {
  return [
    act(
      "chat_run",
      "Run work directly on the provider the user requested, without Angelo or a task. Starts a visible Chat in a new Worktree. Use for coding, analysis or commands the user wants that provider to perform. Supports Claude, Codex, Antigravity, Kiro, Grok, OpenCode and Pi. Use agent:models to find exact model ids and supported options. The Project account and Ask permissions apply; never substitutes another provider or model.",
      "create",
      {
        projectPath: z.string().min(1),
        prompt: z.string().min(1).max(20000),
        provider: z.enum(["claude", "codex", "antigravity", "kiro", "grok", "opencode", "pi"]),
        model: z.string().min(1).optional(),
        effort: z.string().min(1).optional(),
        fastMode: z.boolean().optional(),
        ultracode: z.boolean().optional(),
      },
      (args) => host.directRun(args, assertActive),
    ),
    act(
      "orchestrator_outcome",
      "Set the required outcome for new Angelo tasks: pull-request (PR created), merged (PR merged), or reply (agent finished). Existing tasks keep their recorded outcome. Merging still requires the owner's approval.",
      "create",
      { outcome: z.enum(["pull-request", "merged", "reply"]) },
      (args) => host.orchestratorOutcome(args, assertActive),
    ),
    read(
      "orchestrator_tasks",
      "List Angelo's tasks with each one's prompt, Project, role, model, account, computer, required outcome and routing state: the newest 30 unless limit says otherwise, prompts cut at 1,000 characters. Pass taskId for one task in full. Empty while Angelo is off in Settings › Church.",
      { taskId: z.string().min(1).optional(), limit: z.number().int().min(1).max(200).default(30) },
      async ({ taskId, limit }) => {
        const tasks = await host.orchestratorTasks();
        if (taskId) return tasks.find((task) => task.id === taskId) ?? null;
        const clip = (text) => (typeof text === "string" && text.length > 1000 ? `${text.slice(0, 1000)}…` : text);
        const shown = tasks.slice(-limit).map((task) => ({ ...task, prompt: clip(task.prompt), request: clip(task.request) }));
        return { tasks: shown, ...(tasks.length > limit ? { more: tasks.length - limit } : {}) };
      },
    ),
    read(
      "orchestrator_conversation",
      "Read the owner's conversation with Angelo, newest last: their messages, its replies and briefs (summary, assumptions and the expanded prompt it gave the agent), and when tasks started, failed or were cancelled. Empty while Angelo is off.",
      { limit: z.number().int().min(1).max(150).optional() },
      (args) => host.orchestratorConversation(args),
    ),
    act(
      "orchestrator_answer",
      "Answer the question Angelo asked before starting a task (a task in state needs-answer, from orchestrator_tasks). The task then starts after the owner's wait-before-start window.",
      "create",
      { taskId: z.string().min(1), answer: z.string().min(1).max(2000) },
      (args) => host.orchestratorAnswer(args, assertActive),
    ),
    act(
      REACT_TOOL,
      "Put the owner's emoji reaction on a message in their conversation with Angelo (an id from orchestrator_conversation), replacing their earlier one; emoji null takes it off. Shown under the message on desktop and phone. A reaction needs no reply. Needs a connection granted All Projects; fails while Angelo is off.",
      "create",
      { messageId: z.string().min(1), emoji: z.string().min(1).max(16).nullable() },
      (args) => host.orchestratorReact(args, assertActive, currentScope),
    ),
    act(
      "orchestrator_send",
      "Hand a request to Angelo: it picks the Project, role, model, account and computer, then starts it as a task Chat that stays off the sidebar until the user moves it there. @project:Name or @computer:Name in the prompt makes that choice instead. Use execution: true to dispatch concrete, actionable analysis findings as a new execution task, including in the same Project; omit analysis and replyTo. With execution the call waits until Angelo has placed the task: if it picks a Project outside this Chat's access, the user approves on a card here first, and an error says when the task did not start. Pure questions and explicit report-only requests must not dispatch execution. Pass analysis to choose the analysis provider and model: that Chat reports findings and dispatches actionable work to separate execution tasks. Fails while Angelo is off in Settings › Church.",
      "create",
      {
        prompt: z.string().min(1).max(20000),
        execution: z.boolean().optional().describe("Always create a new execution task, never an answer or a follow-up to the analysis Chat"),
        analysis: z
          .object({ provider: z.enum(["claude", "codex", "antigravity", "kiro", "grok", "opencode", "pi"]), model: z.string().min(1).max(120).optional() })
          .optional(),
        replyTo: z.string().optional().describe("Id of a message in orchestrator_conversation this replies to; a reply to a task's message goes to that task"),
        requestId: z
          .string()
          .min(1)
          .max(128)
          .optional()
          .describe(
            "With execution: reuse it when retrying the same prompt, so the retry returns that task, or starts it once if it never started, instead of dispatching another",
          ),
      },
      (args) => host.orchestratorSend(args, assertActive, { caller, currentScope, connectionId, grant }),
    ),
  ];
}

module.exports = { orchestratorMcpMethods, orchestratorTools };
