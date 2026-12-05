const { setTimeout: delay } = require("node:timers/promises");

async function waitUntil(check, { timeoutMs = 3000, intervalMs = 10 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

async function pollUntil(read, { tries, delayMs, message }) {
  for (let i = 0; i < tries; i++) {
    const value = await read();
    if (value) return value;
    await delay(delayMs);
  }
  throw new Error(message);
}

function waitForOutput(child, { timeoutMs = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    let stderr = "";
    const diagnostic = () => (stderr ? `\n${stderr}` : "");
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout?.off("data", output);
      child.stderr?.off("data", errorOutput);
      child.off("close", closed);
      child.off("error", failed);
    };
    const output = (chunk) => {
      cleanup();
      resolve(chunk);
    };
    const errorOutput = (chunk) => {
      stderr = (stderr + String(chunk)).slice(-16384);
    };
    const closed = (code, signal) => {
      cleanup();
      reject(new Error(`Fixture exited before output (code ${code}, signal ${signal})${diagnostic()}`));
    };
    const failed = (error) => {
      cleanup();
      reject(new Error(`Fixture launch failed: ${error.message}${diagnostic()}`, { cause: error }));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Fixture startup timed out after ${timeoutMs}ms${diagnostic()}`));
    }, timeoutMs);
    child.stdout?.once("data", output);
    child.stderr?.on("data", errorOutput);
    child.once("close", closed);
    child.once("error", failed);
  });
}

function fakeTurnSession(options, turns) {
  return {
    turnActive: false,
    startTurn: async (request) => {
      turns.push(request);
      options.emit({ type: "turn-started", turnId: "turn" });
      return { turnId: "turn" };
    },
    interrupt: async () => options.emit({ type: "turn-cancelled" }),
    close: async () => {},
  };
}

module.exports = { waitUntil, waitForOutput, pollUntil, fakeTurnSession };
