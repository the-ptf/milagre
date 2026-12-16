// A stand-in Claude Code CLI for the agent:models differential: `auth status` reports FAKE_LOGGED_IN, and a
// stream-json session answers `initialize` with a fixed model list, then waits for its input to end.
const { createInterface } = require("node:readline");

if (process.argv[2] === "auth" && process.argv[3] === "status") {
  process.stdout.write(`Checking…\n${JSON.stringify({ loggedIn: process.env.FAKE_LOGGED_IN !== "0", apiProvider: "firstParty" })}\n`);
  process.exit(0);
}

const MODELS = [
  { value: "default", displayName: "Default (recommended)", description: "Opus 5.5 with 1M context.", resolvedModel: "claude-opus-5-5[1m]" },
  {
    value: "claude-opus-5-5[1m]",
    displayName: "Opus 5.5",
    description: "Most capable for complex work.",
    supportsEffort: true,
    supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"],
    supportsFastMode: true,
  },
  { value: "sonnet", displayName: "", description: " Balanced. ", resolvedModel: "claude-sonnet-5-20260301", supportsEffort: false, supportedEffortLevels: ["low"] },
  { value: "haiku", displayName: "Haiku 4.5", resolvedModel: "claude-haiku-4-5-20251001", supportsEffort: true },
  { value: "claude-sonnet-5", displayName: "Duplicate" },
  { value: "gpt-5", displayName: "Not Claude" },
];

const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);
createInterface({ input: process.stdin }).on("line", (line) => {
  let frame;
  try {
    frame = JSON.parse(line);
  } catch {
    return;
  }
  if (frame.type === "control_request" && frame.request?.subtype === "initialize")
    send({
      type: "control_response",
      response: { subtype: "success", request_id: frame.request_id, response: { commands: [], models: MODELS, account: {} } },
    });
  else if (frame.type === "control_request")
    send({ type: "control_response", response: { subtype: "success", request_id: frame.request_id, response: {} } });
});
process.stdin.on("end", () => process.exit(0));
