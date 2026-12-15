const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const {
  normalizeOrchestratorSettings,
  normalizeOrchestratorTasks,
  normalizeOrchestratorMemory,
  normalizeOrchestratorMessages,
  normalizeOrchestratorAssistant,
  normalizeOrchestratorRunners,
} = require("@milagre/shared/orchestrator");
const { normalizeOrchestratorIdeas } = require("@milagre/shared/orchestrator-ideas");

const { qualifyKey } = require("@milagre/shared/chat-scopes");

function qualifyReceivedSources(rows, received) {
  return Array.isArray(rows)
    ? rows.map((row) => (row?.sourceChatId && received?.[row.taskId ?? row.id] ? { ...row, sourceChatId: qualifyKey("peer", row.sourceChatId) } : row))
    : rows;
}

function savedSuggestions(value) {
  return Array.isArray(value)
    ? value.filter(
        (entry) =>
          entry &&
          typeof entry.id === "string" &&
          typeof entry.chatId === "string" &&
          typeof entry.title === "string" &&
          typeof entry.brief === "string" &&
          ["pending", "accepted", "dismissed"].includes(entry.status),
      )
    : [];
}

function fresh() {
  return {
    settings: normalizeOrchestratorSettings(null),
    tasks: [],
    suggestions: [],
    memory: normalizeOrchestratorMemory(null),
    messages: [],
    assistant: null,
    runners: {},
    ideas: normalizeOrchestratorIdeas(null),
  };
}

function createOrchestratorStore({ file, emit = () => {} }) {
  let cache = null;
  let ledger = null;
  function read() {
    if (cache) return cache;
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      const saved = raw?.suggestionHandoffs;
      if (typeof saved?.id === "string" && saved.received && typeof saved.received === "object") ledger = saved;
      for (const task of Array.isArray(raw?.tasks) ? raw.tasks : []) {
        if (!task?.pendingHandoff?.origin) continue;
        ledger ??= { id: randomUUID(), received: {} };
        ledger.outgoing = { ...ledger.outgoing, [task.id]: task.pendingHandoff };
      }
      cache = {
        settings: normalizeOrchestratorSettings(raw?.settings),
        suggestions: savedSuggestions(raw?.suggestions),
        tasks: normalizeOrchestratorTasks(qualifyReceivedSources(raw?.tasks, ledger?.received)),
        memory: normalizeOrchestratorMemory(raw?.memory),
        messages: normalizeOrchestratorMessages(qualifyReceivedSources(raw?.messages, ledger?.received)),
        assistant: normalizeOrchestratorAssistant(raw?.assistant),
        runners: normalizeOrchestratorRunners(raw?.runners),
        ideas: normalizeOrchestratorIdeas(raw?.ideas),
      };
    } catch {
      cache = fresh();
    }
    return cache;
  }
  function keepCorrupt() {
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      return;
    }
    try {
      JSON.parse(text);
    } catch {
      fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
    }
  }
  function write(next, { receipt, reservation } = {}) {
    const value = {
      settings: normalizeOrchestratorSettings(next.settings),
      suggestions: savedSuggestions(next.suggestions).filter(
        (entry) => next.settings.enabled && next.settings.suggestSeparateWorkInChats && (!entry.automated || next.settings.suggestionScope === "all"),
      ),
      tasks: normalizeOrchestratorTasks(next.tasks),
      memory: normalizeOrchestratorMemory(next.memory),
      messages: normalizeOrchestratorMessages(next.messages),
      assistant: normalizeOrchestratorAssistant(next.assistant),
      runners: normalizeOrchestratorRunners(next.runners),
      ideas: normalizeOrchestratorIdeas(next.ideas),
    };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    keepCorrupt();
    const temp = `${file}.${randomUUID()}.tmp`;
    const previous = ledger ?? { id: randomUUID(), received: {} };
    const outgoing = { ...previous.outgoing };
    if (reservation) outgoing[reservation.id] = reservation.handoff;
    for (const id of Object.keys(outgoing)) if (!outgoing[id] || !value.tasks.some((task) => task.id === id && task.remoteTaskId)) delete outgoing[id];
    const suggestionHandoffs = { ...previous, outgoing, received: receipt ? { ...previous.received, [receipt.id]: receipt } : previous.received };
    fs.writeFileSync(temp, JSON.stringify({ ...value, suggestionHandoffs }), { mode: 0o600 });
    fs.renameSync(temp, file);
    ledger = suggestionHandoffs;
    cache = value;
    emit("orchestrator:changed", value);
    return value;
  }
  return {
    read,
    update: (change, options) => write(change(read()), options),
    handoffLedgerId() {
      const state = read();
      if (!ledger) write(state);
      return ledger.id;
    },
    handoffReceipt(id) {
      read();
      const receipt = ledger?.received[id];
      return typeof receipt === "string" ? { digest: receipt } : receipt;
    },
    pendingHandoff(id) {
      read();
      return ledger?.outgoing?.[id];
    },
    task: (taskId) => read().tasks.find((task) => task.id === taskId) ?? null,
    updateTask(taskId, change, options) {
      const current = read();
      const tasks = current.tasks.map((task) => {
        if (task.id !== taskId) return task;
        const next = { ...task, ...change(task) };
        const receipt = ledger?.received[taskId];
        if (next.state !== "routing" && receipt?.route) options = { ...options, receipt: { id: taskId, digest: receipt.digest } };
        return next;
      });
      return write({ ...current, tasks }, options);
    },
    addMessage(message) {
      const task = message.taskId && read().tasks.find((entry) => entry.id === message.taskId);
      const entry = {
        id: randomUUID(),
        at: Date.now(),
        kind: "text",
        text: "",
        taskId: null,
        images: 0,
        pending: false,
        brief: null,
        ...message,
        ...(task ? { sourceChatId: task.sourceChatId ?? null } : {}),
      };
      write({ ...read(), messages: [...read().messages, entry] });
      return read().messages.find((item) => item.id === entry.id) ?? null;
    },
    updateMessage: (messageId, change) =>
      write({ ...read(), messages: read().messages.map((message) => (message.id === messageId ? { ...message, ...change(message) } : message)) }),
  };
}

module.exports = { createOrchestratorStore };
