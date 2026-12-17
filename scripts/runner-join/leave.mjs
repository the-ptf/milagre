#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { LOAD_AGENT, leavePaths, registeredName, serviceLogs } from "./steps.mjs";

const { values } = parseArgs({ options: { yes: { type: "boolean", short: "y" }, help: { type: "boolean" } } });
const paths = leavePaths(os.homedir());
if (values.help) {
  console.log(`npm run runner:leave [-- --yes]

Stops this Mac being a build computer: uninstalls GitHub's runner, deletes ${paths.runner} (its work folder too)
and its logs, and stops reporting load to the console. Remove the computer in the console too (Runners, the trash
on its card) so GitHub forgets its runner; either can come first.`);
  process.exit(0);
}

const runnerFile = join(paths.runner, ".runner");
const serviceFile = join(paths.runner, ".service");
const name = existsSync(runnerFile) ? registeredName(readFileSync(runnerFile, "utf8")) : null;
const runnerLogs = existsSync(serviceFile) ? serviceLogs(readFileSync(serviceFile, "utf8"), os.homedir()) : null;
const found = [paths.runner, paths.loadAgent, paths.loadAgentDir, paths.loadLog, paths.consoleEnv, runnerLogs].filter((path) => path && existsSync(path));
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

if (existsSync(serviceFile)) spawnSync(join(paths.runner, "svc.sh"), ["uninstall"], { cwd: paths.runner, stdio: "inherit" });
spawnSync("launchctl", ["bootout", `gui/${process.getuid()}/${LOAD_AGENT}`], { stdio: "ignore" });
for (const path of found) rmSync(path, { recursive: true, force: true });

console.log(
  `\n${name ?? "This Mac"} no longer runs builds or reports its load.${name ? ` If ${name} still shows in the console (Runners), remove it there so GitHub forgets its runner.` : ""}`,
);
