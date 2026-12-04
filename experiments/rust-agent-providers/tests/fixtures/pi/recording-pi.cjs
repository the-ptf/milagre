// The fake Pi from packages/core, recording each launch's arguments, folder and environment in FAKE_LAUNCHES first.
const fs = require("node:fs");
const path = require("node:path");

if (process.env.FAKE_LAUNCHES) {
  const launch = { args: process.argv.slice(2), cwd: process.cwd(), env: process.env };
  fs.appendFileSync(process.env.FAKE_LAUNCHES, `${JSON.stringify(launch)}\n`);
}
require(path.join(__dirname, "..", "..", "..", "..", "..", "packages", "core", "src", "agents", "fixtures", "fake-pi-agent.cjs"));
