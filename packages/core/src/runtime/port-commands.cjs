function registerPortCommands({ commands, ports }) {
  commands.handle("agent:ports", () => ports.snapshot());
  commands.handle("chat:ports", (_event, chatId) => {
    if (typeof chatId !== "string" || !chatId) throw new Error("A Chat is required to list ports.");
    const snapshot = ports.snapshot();
    return { chatId, ports: Object.hasOwn(snapshot, chatId) ? snapshot[chatId] : [] };
  });
  commands.handle("agent:stop-port", (_event, chatId, pid) => (typeof chatId === "string" && Number.isInteger(pid) ? ports.stopPort(chatId, pid) : false));
}

module.exports = { registerPortCommands };
