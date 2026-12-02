import { plainTaskOutput } from "./chat-activity.mjs";
import { providerName } from "./providers.mjs";

const INPUT_LIMIT = 4000;
const SECRET = /(?:password|secret|token|authorization|api[_-]?key|credential)/i;

/** Small, bounded tool identity and arguments; large design documents and file contents stay out of snapshots. */
export function toolMetadata(server, name, input) {
  const source = { name: String(name).slice(0, 160), ...(server ? { server: String(server).slice(0, 160) } : {}) };
  let args;
  if (input != null && !["design_show", "design_apply", "artifact_show", "html_render", "html_preview"].includes(name)) {
    try {
      args = JSON.stringify(input, (key, value) => (SECRET.test(key) ? "[redacted]" : value), 2);
      if (args?.length > INPUT_LIMIT) args = `${args.slice(0, INPUT_LIMIT)}\n… input truncated`;
    } catch {}
  }
  return { source, ...(args && args !== "{}" ? { input: args } : {}) };
}

export function stepSource(step) {
  const server = step.source?.server ?? /^Used `[^`]+` from ([\w .:-]+)$/.exec(step.title)?.[1];
  if (server === "milagre") return { id: "server:milagre", label: "Milagre", kind: "other", linear: false, milagre: true };
  if (server) {
    const linear = /(?:^|[_\s-])linear(?:$|[_\s-])/i.test(server);
    return { id: `server:${server.toLowerCase()}`, label: linear ? "Linear" : server, kind: "other", linear, milagre: false };
  }
  return {
    id: step.kind,
    label:
      {
        shell: "Shell",
        setup: "Setup",
        read: "Read files",
        edit: "Edit files",
        search: "Search",
        thinking: "Thoughts",
        image: "Images",
        artifact: "Designs",
        other: "Tool",
      }[step.kind] ?? "Tool",
    kind: step.kind,
    linear: false,
    milagre: false,
  };
}

export function activitySources(steps, limit = 4) {
  const sources = new Map();
  for (const step of steps) {
    const source = stepSource(step);
    if (!sources.has(source.id)) sources.set(source.id, source);
  }
  return [...sources.values()].slice(0, limit);
}

export function formatStepDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1).replace(/\.0$/, "")}s`;
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function stepDuration(step, now) {
  return step.status === "running"
    ? step.startedAt == null
      ? ""
      : formatStepDuration(Math.max(0, now - step.startedAt))
    : formatStepDuration(step.durationMs);
}

/** Wall time spans the calls; parallel durations are never added together. */
export function activityDuration(steps, active, now) {
  const starts = steps.flatMap((step) => (Number.isFinite(step.startedAt) ? [step.startedAt] : []));
  if (!starts.length) return "";
  const ends = steps.flatMap((step) => (Number.isFinite(step.endedAt) ? [step.endedAt] : []));
  if (!active && !ends.length) return "";
  return formatStepDuration(Math.max(0, (active ? now : Math.max(...ends)) - Math.min(...starts)));
}

export function stepSections(step, detail = step.detail) {
  const text = detail ?? "";
  if ((step.kind === "shell" || step.kind === "setup") && text.startsWith("$ ")) {
    if (step.input && text.startsWith(`$ ${step.input}\n`))
      return { inputLabel: "Command", input: step.input, outputLabel: "Output", output: text.slice(step.input.length + 3) };
    const newline = text.indexOf("\n");
    return {
      inputLabel: "Command",
      input: text.slice(2, newline < 0 ? undefined : newline),
      outputLabel: "Output",
      output: newline < 0 ? "" : text.slice(newline + 1),
    };
  }
  return {
    inputLabel: step.kind === "shell" || step.kind === "setup" ? "Command" : "Input",
    input: step.input ?? step.file ?? "",
    outputLabel: step.kind === "edit" ? "Changes" : "Output",
    output: text,
  };
}

/** The Project a Link Chat's link_worktree_create step names, or null for another step or unreadable arguments. */
export function linkWorktreeProject(step) {
  if (step.source?.name !== "link_worktree_create") return null;
  try {
    const project = JSON.parse(step.input ?? "{}").project;
    return typeof project === "string" && project.trim() ? project.trim() : "";
  } catch {
    return "";
  }
}

/** Words beside the running mark and turn timer, only for Worktree creation and setup. */
export function runStatusLabel(steps = []) {
  const running = steps.filter((step) => step.status === "running");
  const creating = running.findLast((step) => linkWorktreeProject(step) !== null);
  const project = creating ? linkWorktreeProject(creating) : null;
  if (running.some((step) => step.kind === "setup")) return project ? `Running setup in ${project}` : "Running Worktree setup";
  if (creating) return project ? `Creating Worktree in ${project}` : "Creating Worktree";
  return null;
}

export function sendStatusLabel({ creatingWorktree = false, sent = false, provider }) {
  if (creatingWorktree) return "Creating Worktree";
  return sent ? `Starting ${providerName(provider)}` : "Sending";
}

export function currentActivityStep(steps, waitingIds = []) {
  const running = steps.filter((step) => step.status === "running");
  return running.find((step) => waitingIds.includes(step.id)) ?? running.findLast((step) => step.kind !== "thinking") ?? running.at(-1);
}

function thinkingHeading(detail = "") {
  const headings = [...detail.matchAll(/^(?:\*\*([^*\n]+)\*\*[ \t]*(?=\n|$)|#{1,6}[ \t]+([^\n]+)\n)/gm)];
  const last = headings.at(-1);
  return last
    ? (last[1] ?? last[2])
        .replace(/[ \t]+#+[ \t]*$/, "")
        .trim()
        .slice(0, 200)
    : "";
}

const MILAGRE_VERBS = new Set(
  "show apply read list set update create delete remove start stop run send open close attach detach lease release link unlink fork edit respond answer reply resolve render preview inspect export validate search connect correct add rename".split(
    " ",
  ),
);
const MILAGRE_NOUN_FIRST = new Set(["browser", "desktop", "simulator"]);

/** A Milagre tool as T3 shows one: "Milagre show artifact", "Milagre start chat", "Milagre browser click", "Milagre design skill". */
function milagreTitle(name, input) {
  if (name === "skill_read") {
    let skill;
    try {
      skill = JSON.parse(input ?? "").name;
    } catch {}
    return typeof skill === "string" && skill ? `Milagre ${skill} skill` : "Milagre skill";
  }
  const words = name.split(/[_-]+/).filter(Boolean);
  const verb = words.at(-1);
  if (words.length > 1 && MILAGRE_VERBS.has(verb) && !MILAGRE_NOUN_FIRST.has(words[0])) words.unshift(words.pop());
  return `Milagre ${words.join(" ")}`;
}

/**
 * Past tense once done ("Wrote a.txt"), "-ing" while it runs ("Writing a.txt"), the plain verb while it waits for
 * approval ("Write a.txt").
 */
export function stepDisplayTitle(step, running = false, waiting = false) {
  if (running && step.kind === "thinking") return thinkingHeading(step.detail) || step.title;
  if (running && step.kind === "shell" && step.description) return step.description;
  let title = step.kind === "thinking" && Number.isFinite(step.durationMs) && step.title.startsWith("Thought for ") ? "Thought" : step.title;
  const project = linkWorktreeProject(step);
  if (project !== null) title = project ? `Created Worktree in ${project}` : "Created Worktree";
  else if (step.source?.server === "milagre" && title.startsWith("Used `")) return milagreTitle(step.source.name, step.input);
  else if (step.source && /^Used (?:`|\w)/.test(title)) {
    const verbs = {
      get_issue: "Read issue",
      list_issues: "Listed issues",
      search_issues: "Searched issues",
      update_issue: "Updated issue",
      save_issue: "Saved issue",
      create_issue: "Created issue",
    };
    const name = step.source.name;
    const words = name.replace(/[_-]+/g, " ");
    let action = verbs[name] ?? words.charAt(0).toUpperCase() + words.slice(1);
    if (stepSource(step).linear && verbs[name] && step.input) {
      try {
        const args = JSON.parse(step.input);
        const key = args.identifier ?? args.id;
        if (typeof key === "string" && /^[A-Z][A-Z0-9]+-\d+$/i.test(key)) action = action.replace(/issue$/, `\`${key}\``);
      } catch {}
    }
    title = `${action}${step.source.server ? ` from ${stepSource(step).label}` : ""}`;
  }
  if (waiting && !running) {
    const verbs = {
      Ran: "Run",
      Read: "Read",
      Edited: "Edit",
      Wrote: "Write",
      Searched: "Search",
      Used: "Use",
      Fetched: "Fetch",
      Listed: "List",
      Updated: "Update",
      Saved: "Save",
      Created: "Create",
    };
    title = title.replace(/^(Ran|Read|Edited|Wrote|Searched|Used|Fetched|Listed|Updated|Saved|Created)\b/, (word) => verbs[word]);
  }
  if (running) {
    const verbs = {
      Ran: "Running",
      Read: "Reading",
      Edited: "Editing",
      Wrote: "Writing",
      Searched: "Searching",
      Used: "Using",
      Fetched: "Fetching",
      Listed: "Listing",
      Updated: "Updating",
      Saved: "Saving",
      Created: "Creating",
    };
    title = title.replace(/^(Ran|Read|Edited|Wrote|Searched|Used|Fetched|Listed|Updated|Saved|Created)\b/, (word) => verbs[word]);
  }
  return title;
}

export function summarizeStep(step) {
  if (step.kind === "thinking") return {};
  const output = plainTaskOutput(stepSections(step).output).trim();
  let tests;
  if (step.kind === "shell") {
    const pass = /^(?:#|ℹ)\s+pass (\d+)\s*$/m.exec(output),
      fail = /^(?:#|ℹ)\s+fail (\d+)\s*$/m.exec(output);
    if (pass && fail) tests = Number(fail[1]) ? `${fail[1]} failed · ${pass[1]} passed` : `${pass[1]} passed`;
    const totals = /^\s*Tests\s+([^\n]+)$/m.exec(output);
    if (!tests && totals && /\d+\s+(?:passed|failed|skipped)/.test(totals[1])) tests = totals[1].trim().slice(0, 80);
  }
  if (step.status === "failed") {
    const lines = output
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const reason =
      lines.find((line) => /\b(?:\w*error|failed|failure|denied|not found|permission|exception)\b|^(?:not ok\b|[✖×]|FAIL(?::|\s+\D))/i.test(line)) ?? lines[0];
    return { summary: tests ?? "Failed", ...(reason ? { error: reason.slice(0, 200) } : {}) };
  }
  if (step.kind === "edit" && output) {
    const lines = output.split("\n");
    const added = lines.filter((line) => line.startsWith("+") && !line.startsWith("+++")).length;
    const removed = lines.filter((line) => line.startsWith("-") && !line.startsWith("---")).length;
    if (added || removed) return { summary: `+${added} -${removed}` };
  }
  if (tests) return { summary: tests };
  if (step.source && (output.startsWith("[") || output.startsWith("{"))) {
    try {
      const items = JSON.parse(output);
      const rows = Array.isArray(items) ? items : (items?.issues ?? items?.results ?? items?.rows);
      if (Array.isArray(rows)) return { summary: `${rows.length} result${rows.length === 1 ? "" : "s"}` };
    } catch {}
  }
  return {};
}

export function waitingStepIds(approvals = []) {
  return approvals.flatMap((request) => (typeof request.stepId === "string" ? [request.stepId] : []));
}
