// The fake Pi from packages/core, recording each launch's arguments, folder and environment in FAKE_LAUNCHES first.
// FAKE_ESCAPE names a file where it records a child it starts in a group of its own; FAKE_DEAF lists commands it
// never sees (so a Stop has to stop it); FAKE_STUBBORN makes it ignore SIGTERM.
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

if (process.env.FAKE_LAUNCHES) {
  const launch = { args: process.argv.slice(2), cwd: process.cwd(), env: process.env };
  fs.appendFileSync(process.env.FAKE_LAUNCHES, `${JSON.stringify(launch)}\n`);
}
if (process.env.FAKE_ESCAPE) {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e9)"], { detached: true, stdio: "ignore" });
  fs.appendFileSync(process.env.FAKE_ESCAPE, `${child.pid}\n`);
  child.unref();
}
if (process.env.FAKE_STUBBORN) process.on("SIGTERM", () => {});
if (process.env.FAKE_DEAF) {
  const deaf = new Set(process.env.FAKE_DEAF.split(","));
  const on = process.stdin.on.bind(process.stdin);
  process.stdin.on = (name, listener) => {
    if (name !== "data") return on(name, listener);
    let buffer = "";
    return on(name, (chunk) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      const heard = lines.filter((line) => !deaf.has(JSON.parse(line).type));
      if (heard.length) listener(heard.map((line) => `${line}\n`).join(""));
    });
  };
}
require(path.join(__dirname, "..", "..", "..", "..", "..", "packages", "core", "src", "agents", "fixtures", "fake-pi-agent.cjs"));
