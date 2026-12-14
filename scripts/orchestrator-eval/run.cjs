#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { routeTask } = require("../../packages/core/src/orchestrator/router.cjs");
const { taskLines } = require("../../packages/core/src/orchestrator/task-flow.cjs");
const { claudeModel } = require("../../packages/core/src/git-text.cjs");
const { learnFrom } = require("../../packages/core/src/orchestrator/memory-learn.cjs");

const CASES = path.join(__dirname, "cases.json");
const HELP = `Usage: node scripts/orchestrator-eval/run.cjs [--learn] [--runs 3] [--case <id>] [--model claude-haiku-4-5] [--out results.json]

Sends every case's message through the Orchestrator's router with a real model (Claude Agent SDK, thinking off, as the
host does) and grades intent, Project, follow-up target and reply rules. --learn grades what the Orchestrator would remember
from each message instead. Real model calls: about 1 cent per case on Haiku.`;

const ID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const URL = /https?:\/\/|\b[a-z0-9-]+\.(dev|com|io|app|cloud)\b/i;

function gradeChoices(expect, route) {
  const failures = [];
  const choices = (route.choices ?? []).map((choice) => choice.toLowerCase());
  if (expect.choices && choices.length < expect.choices) failures.push(`${choices.length} choices, expected ${expect.choices}`);
  if (expect.choices === 0 && choices.length) failures.push(`asks "${route.reply}" though the message said which`);
  for (const words of expect.choiceMentions ?? [])
    if (!choices.some((choice) => [words].flat().some((word) => choice.includes(word.toLowerCase()))))
      failures.push(`no choice mentions "${[words].flat().join(" or ")}"`);
  return failures;
}

/** What's wrong with one routed answer, as short lines; empty when it passes. */
function grade(expect, route, titles = new Map()) {
  const failures = [];
  const intents = [expect.intent].flat();
  if (!intents.includes(route.intent)) failures.push(`intent ${route.intent}, expected ${intents.join(" or ")}`);
  if ((route.intent === "task" || route.intent === "run") && "project" in expect && ![expect.project].flat().includes(route.projectPath))
    failures.push(`project ${route.projectPath}, expected ${[expect.project].flat().join(" or ")}`);
  if (route.intent === "followup" && expect.task && route.followUp !== expect.task) failures.push(`follow-up to ${route.followUp}, expected ${expect.task}`);
  const reply = route.reply ?? "";
  if (route.intent !== "task" && !reply.trim()) failures.push("no reply");
  if (URL.test(reply)) failures.push(`reply has a link: ${reply.match(URL)[0]}`);
  if (ID.test(reply)) failures.push("reply shows a task id");
  const shown = [reply, ...(route.tasks ?? []).map((id) => titles.get(id) ?? "")].join(" ").toLowerCase();
  for (const words of expect.mentions ?? []) if (!shown.includes(words.toLowerCase())) failures.push(`reply doesn't mention "${words}"`);
  for (const id of expect.absentTasks ?? []) if ((route.tasks ?? []).includes(id)) failures.push(`lists task ${titles.get(id) ?? id}`);
  for (const words of expect.absent ?? []) if (reply.includes(words)) failures.push(`reply leaks "${words}"`);
  failures.push(...gradeChoices(expect, route));
  if (route.intent === "task" && route.projectPath && !route.brief) failures.push("task without a brief");
  if (route.brief && URL.test(route.brief.prompt)) failures.push("brief prompt has a link");
  const brief = [route.title, route.brief?.summary, route.brief?.prompt].join(" ").toLowerCase();
  for (const words of expect.briefMentions ?? [])
    if (![words].flat().some((word) => brief.includes(word.toLowerCase()))) failures.push(`brief doesn't mention "${[words].flat().join(" or ")}"`);
  return failures;
}

/** What's wrong with what the Orchestrator learned from one message; empty when it passes. */
function gradeLearned(expect, changes) {
  const failures = [];
  const added = changes?.add ?? [];
  const updated = changes?.update ?? [];
  const forgot = changes?.forget ?? [];
  const texts = [...added.map((entry) => entry.text), ...updated.map((entry) => entry.text)];
  if (expect.none && changes) failures.push(`learned ${JSON.stringify(changes)}, expected nothing`);
  if (expect.add !== undefined && added.length !== expect.add) failures.push(`added ${added.length}, expected ${expect.add}`);
  if (expect.update && !updated.some((entry) => entry.id === expect.update)) failures.push(`didn't update ${expect.update}`);
  for (const id of expect.changes ?? []) if (!updated.some((entry) => entry.id === id) && !forgot.includes(id)) failures.push(`didn't update or forget ${id}`);
  for (const words of expect.mentions ?? [])
    if (!texts.some((value) => value.toLowerCase().includes(words.toLowerCase()))) failures.push(`no note mentions "${words}"`);
  for (const words of expect.absent ?? []) if (texts.some((value) => value.includes(words))) failures.push(`a note keeps "${words}"`);
  if ("project" in expect && added.some((entry) => entry.project !== expect.project))
    failures.push(`notes for ${added.map((entry) => entry.project).join(", ")}, expected ${expect.project ?? "all work"}`);
  return failures;
}

function options(args) {
  const result = { runs: 1, cases: [], model: "claude-haiku-4-5", out: null };
  for (let i = 0; i < args.length; i++) {
    const next = () => {
      if (!args[i + 1] || args[i + 1].startsWith("--")) throw Error(`${args[i]} needs a value`);
      return args[++i];
    };
    if (args[i] === "--runs") result.runs = Math.max(1, Number(next()) || 1);
    else if (args[i] === "--case") result.cases.push(next());
    else if (args[i] === "--model") result.model = next();
    else if (args[i] === "--out") result.out = path.resolve(next());
    else if (args[i] === "--help") result.help = true;
    else if (args[i] === "--learn") result.learn = true;
    else throw Error(`Unknown option ${args[i]}\n\n${HELP}`);
  }
  return result;
}

function claudeBinary() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  return execFileSync("/bin/sh", ["-c", "command -v claude"], { encoding: "utf8" }).trim();
}

async function main() {
  const opts = options(process.argv.slice(2));
  if (opts.help) return console.log(HELP);
  const corpus = JSON.parse(fs.readFileSync(CASES, "utf8"));
  const { DEFAULT_ROLES } = await import("../../packages/shared/src/orchestrator.mjs");
  const command = claudeBinary();
  const call = claudeModel({ getCommand: async () => command, model: opts.model, thinking: { type: "disabled" } });
  const statuses = new Map(corpus.tasks.map((task) => [task.id, task.status]));
  const tasks = taskLines(
    corpus.tasks.map((task) => ({ ...task, projectPath: task.project })),
    corpus.projects,
    statuses,
  );
  const cases = (opts.learn ? corpus.learn : corpus.cases).filter((entry) => !opts.cases.length || opts.cases.includes(entry.id));
  const jobs = cases.flatMap((entry) => Array.from({ length: opts.runs }, (_, run) => ({ entry, run })));
  const results = [];
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const { entry, run } = jobs[next++];
      const started = Date.now();
      if (opts.learn) {
        const changes = await learnFrom({
          call,
          message: entry.message,
          conversation: entry.conversation ?? [],
          notes: corpus.learnNotes,
          projects: corpus.projects,
        });
        const failures = gradeLearned(entry.expect, changes);
        results.push({ id: entry.id, run, ms: Date.now() - started, failures, changes });
        console.log(`${failures.length ? "FAIL" : "pass"}  ${entry.id}#${run + 1}  ${failures.join("; ")}`);
        continue;
      }
      const route = await routeTask({
        prompt: entry.message,
        projects: corpus.projects,
        roles: DEFAULT_ROLES,
        notes: corpus.notes,
        call,
        conversation: entry.conversation ?? [],
        earlier: entry.earlier ?? [],
        tasks,
        cancelled: entry.cancelled ?? [],
        photos: entry.photos ?? 0,
        images: (entry.images ?? []).map((file) => ({ dataUrl: `data:image/png;base64,${fs.readFileSync(path.join(__dirname, file)).toString("base64")}` })),
        name: "Bochecha",
        services: corpus.services ?? [],
        spoken: entry.spoken ?? null,
      });
      const failures =
        route.by === "model"
          ? grade(entry.expect, route, new Map(corpus.tasks.map((task) => [task.id, task.title])))
          : ["the model didn't answer (keyword fallback)"];
      results.push({ id: entry.id, run, ms: Date.now() - started, failures, route });
      console.log(`${failures.length ? "FAIL" : "pass"}  ${entry.id}#${run + 1}  ${failures.join("; ")}`);
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  const passed = results.filter((result) => !result.failures.length).length;
  const slow = Math.max(...results.map((result) => result.ms));
  console.log(`\n${passed}/${results.length} passed (${Math.round((passed / results.length) * 100)}%), slowest ${(slow / 1000).toFixed(1)} s`);
  if (opts.out) fs.writeFileSync(opts.out, JSON.stringify({ model: opts.model, results }, null, 2) + "\n");
}

if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });

module.exports = { grade, gradeLearned };
