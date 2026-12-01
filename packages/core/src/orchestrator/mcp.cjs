const { z } = require("zod");

function orchestratorMcpMethods({ send, read, saveSettings, answer }) {
  return {
    async orchestratorConversation({ limit = 30 } = {}) {
      const { settings, messages } = await read();
      return settings.enabled ? messages.slice(-limit) : [];
    },
    orchestratorAnswer: ({ taskId, answer: text }, assertActive) => {
      assertActive();
      return answer(taskId, text);
    },
    orchestratorSend: ({ prompt, replyTo, analysis }, assertActive) => {
      assertActive();
      return send(prompt, { ...(replyTo ? { replyTo } : {}), ...(analysis ? { analysis } : {}) });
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

function orchestratorTools({ read, act, host, assertActive }) {
  return [
    act(
      "orchestrator_outcome",
      "Set the required outcome for new Orchestrator tasks: pull-request (PR created), merged (PR merged), or reply (agent finished). Existing tasks keep their recorded outcome. Merging still requires the owner's approval.",
      "create",
      { outcome: z.enum(["pull-request", "merged", "reply"]) },
      (args) => host.orchestratorOutcome(args, assertActive),
    ),
    read(
      "orchestrator_tasks",
      "List the Orchestrator's tasks with each one's prompt, Project, role, model, account, computer, required outcome and routing state. Empty while the Orchestrator is off in Settings › Church.",
      {},
      () => host.orchestratorTasks(),
    ),
    read(
      "orchestrator_conversation",
      "Read the owner's conversation with the Orchestrator, newest last: their messages, its replies and briefs (summary, assumptions and the expanded prompt it gave the agent), and when tasks started, failed or were cancelled. Empty while the Orchestrator is off.",
      { limit: z.number().int().min(1).max(150).optional() },
      (args) => host.orchestratorConversation(args),
    ),
    act(
      "orchestrator_answer",
      "Answer the question the Orchestrator asked before starting a task (a task in state needs-answer, from orchestrator_tasks). The task then starts after the owner's wait-before-start window.",
      "create",
      { taskId: z.string().min(1), answer: z.string().min(1).max(2000) },
      (args) => host.orchestratorAnswer(args, assertActive),
    ),
    act(
      "orchestrator_send",
      "Hand a request to the Orchestrator: it picks the Project, role, model, account and computer, then starts it as a task Chat that stays off the sidebar until the user moves it there. Use it when work belongs to another Project or the right one is unclear. For analysis only, pass analysis to choose the provider and model for this request; it reports findings without code changes or a PR. Fails while the Orchestrator is off in Settings › Church.",
      "create",
      {
        prompt: z.string().min(1).max(20000),
        analysis: z
          .object({ provider: z.enum(["claude", "codex", "antigravity", "kiro", "grok", "pi"]), model: z.string().min(1).max(120).optional() })
          .optional(),
        replyTo: z.string().optional().describe("Id of a message in orchestrator_conversation this replies to; a reply to a task's message goes to that task"),
      },
      (args) => host.orchestratorSend(args, assertActive),
    ),
  ];
}

module.exports = { orchestratorMcpMethods, orchestratorTools };
