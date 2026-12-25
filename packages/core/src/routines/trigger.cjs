const { normalizeBabysitSettings } = require("@milagre/shared/babysit");
const { ROUTINE_SKILL_NAME } = require("@milagre/shared/routines");

const LINEAR_EVENTS = ["assigned", "label-added", "state", "comment"];
const HOOK_ID = /^[0-9a-f]{64}$/i;
const PR_REPO = /^[^/\s]+(\/[^/\s]+){2,}$/;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function checkText(value, field, max = Infinity) {
  if (typeof value !== "string" || value.trim() === "" || value.length > max) {
    throw new Error(`${field} must be a non-empty string${max === Infinity ? "" : ` of at most ${max} characters`}`);
  }
  return value;
}

function checkFlag(value, field) {
  if (typeof value !== "boolean") throw new Error(`${field} must be true or false`);
  return value;
}

function isHttpUrl(value) {
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

const lower = (value) => String(value ?? "").toLowerCase();

const watchesPullRequest = (routine, repo, number) =>
  !routine.completedAt && routine.trigger.kind === "pull-request" && routine.trigger.number === number && lower(routine.trigger.repo) === lower(repo);

function checkTrigger(value, current) {
  if (!isObject(value)) throw new Error(current ? "trigger must be an object" : "A Routine needs a trigger");
  if (current && value.kind !== current.trigger.kind) throw new Error("Can't change a Routine's trigger kind");
  if (current?.angelo && (!watchesPullRequest(current, value.repo, value.number) || value.url !== current.trigger.url))
    throw new Error("Create a new Angelo watch for a different pull request.");
  switch (value.kind) {
    case "schedule":
      return { kind: "schedule", cron: checkText(value.cron, "cron"), timezone: checkText(value.timezone, "timezone") };
    case "linear": {
      if (!LINEAR_EVENTS.includes(value.event)) throw new Error(`event must be one of ${LINEAR_EVENTS.join(", ")}`);
      const trigger = { kind: "linear", workspace: checkText(value.workspace, "workspace"), event: value.event };
      for (const key of ["team", "label", "state"]) if (value[key] !== undefined) trigger[key] = checkText(value[key], key);
      if (trigger.event === "label-added" && trigger.label === undefined) throw new Error("A label-added trigger needs a label");
      if (trigger.event === "state" && trigger.state === undefined) throw new Error("A state trigger needs a state");
      return trigger;
    }
    case "webhook": {
      if (typeof value.hookId !== "string" || !HOOK_ID.test(value.hookId)) throw new Error("hookId must be 64 hex characters");
      return { kind: "webhook", hookId: value.hookId.toLowerCase(), signed: value.signed === undefined ? false : checkFlag(value.signed, "signed") };
    }
    case "pull-request": {
      if (typeof value.url !== "string" || !isHttpUrl(value.url)) throw new Error("url must be an http(s) address");
      if (typeof value.repo !== "string" || !PR_REPO.test(value.repo)) throw new Error("repo must look like host/owner/repo");
      if (!Number.isInteger(value.number) || value.number < 1) throw new Error("number must be a positive whole number");
      return { kind: "pull-request", url: value.url, repo: value.repo, number: value.number, settings: normalizeBabysitSettings(value.settings) };
    }
    case "skill": {
      const name = checkText(value.name, "skill").trim();
      if (!ROUTINE_SKILL_NAME.test(name)) throw new Error("skill must be a skill name: up to 64 letters, numbers, dots, dashes and underscores");
      return { kind: "skill", name };
    }
    default:
      throw new Error("trigger kind must be schedule, linear, webhook, pull-request or skill");
  }
}

module.exports = { LINEAR_EVENTS, checkFlag, checkText, checkTrigger, isObject, watchesPullRequest };
