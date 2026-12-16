#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { LOAD_AGENT, leavePaths, registeredName } from "./steps.mjs";

const { values } = parseArgs({ options: { yes: { type: "boolean", short: "y" }, help: { type: "boolean" } } });
const paths = leavePaths(os.homedir());
if (values.help) {
  console.log(`npm run runner:leave [-- --yes]

Stops this Mac being a build computer: uninstalls GitHub's runner and deletes ${paths.runner} (its work folder too),
and stops reporting load to the console. Then remove it in the console (Runners), so GitHub forgets its runner.`);
  process.exit(0);
}

const runnerFile = join(paths.runner, ".runner");
const name = existsSync(runnerFile) ? registeredName(readFileSync(runnerFile, "utf8")) : null;
const found = [paths.runner, paths.loadAgent, paths.loadScript, paths.consoleEnv].filter((path) => existsSync(path));
if (!found.length) {
  console.log("This Mac isn't a build computer.");
  process.exit(0);
}
if (!values.yes) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(
    `Remove ${name ?? "this Mac"} as a build computer? This deletes:\n${found.map((path) => `  ${path}`).join("\n")}\n[y/N] `,
  );
  prompt.close();
  if (!/^y(es)?$/i.test(answer.trim())) process.exit(1);
}

if (existsSync(join(paths.runner, ".service"))) {
  const service = join(paths.runner, "svc.sh");
  for (const action of ["stop", "uninstall"]) spawnSync(service, [action], { cwd: paths.runner, stdio: "inherit" });
}
spawnSync("launchctl", ["bootout", `gui/${process.getuid()}/${LOAD_AGENT}`], { stdio: "ignore" });
for (const path of found) rmSync(path, { recursive: true, force: true });

console.log(
  `\n${name ?? "This Mac"} no longer runs builds or reports its load.${name ? ` Remove ${name} in the console (Runners) so GitHub forgets its runner.` : ""}`,
);
