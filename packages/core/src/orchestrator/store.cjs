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
      cache = {
        settings: normalizeOrchestratorSettings(raw?.settings),
        suggestions: savedSuggestions(raw?.suggestions),
        tasks: normalizeOrchestratorTasks(raw?.tasks),
        memory: normalizeOrchestratorMemory(raw?.memory),
        messages: normalizeOrchestratorMessages(raw?.messages),
        assistant: normalizeOrchestratorAssistant(raw?.assistant),
        runners: normalizeOrchestratorRunners(raw?.runners),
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
  function write(next, receipt) {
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
    };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    keepCorrupt();
    const temp = `${file}.${randomUUID()}.tmp`;
    const previous = ledger ?? { id: randomUUID(), received: {} };
    const suggestionHandoffs = receipt ? { ...previous, received: { ...previous.received, [receipt.id]: receipt.digest } } : previous;
    fs.writeFileSync(temp, JSON.stringify({ ...value, suggestionHandoffs }));
    fs.renameSync(temp, file);
    ledger = suggestionHandoffs;
    cache = value;
    emit("orchestrator:changed", value);
    return value;
  }
  return {
    read,
    update: (change, receipt) => write(change(read()), receipt),
    handoffLedgerId() {
      const state = read();
      if (!ledger) write(state);
      return ledger.id;
    },
    handoffReceipt(id) {
      read();
      return ledger?.received[id];
    },
    task: (taskId) => read().tasks.find((task) => task.id === taskId) ?? null,
    updateTask: (taskId, change) => write({ ...read(), tasks: read().tasks.map((task) => (task.id === taskId ? { ...task, ...change(task) } : task)) }),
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
