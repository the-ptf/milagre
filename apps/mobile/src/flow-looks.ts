import {
  AlarmClockOffIcon,
  BotIcon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  Comment01Icon,
  DashedLineCircleIcon,
  FlashIcon,
  GitForkIcon,
  GitPullRequestIcon,
  HourglassIcon,
  MinusSignCircleIcon,
  PauseCircleIcon,
  RepeatIcon,
  SecurityCheckIcon,
  StopCircleIcon,
  UnavailableIcon,
} from "./icon-data.ts";
import { clock, runDuration, runTitle } from "@milagre/shared/routines";
import {
  autopilotPlan,
  durationText,
  flattenSteps,
  flowRunText,
  needsAnswer,
  stepSubtitle,
  type FlowReadable,
  type FlowRunRow,
} from "@milagre/shared/routine-flows";
import type { FlowApproval, FlowStep, FlowStepKind, FlowStepRun, Routine, RoutineRun, RoutineTrigger } from "@milagre/shared/model";
import type { IconData, Tone } from "./icons";

export type StepLook = { icon: IconData; tone: Tone; tint: Tone };

const LOOKS: Record<FlowStepKind, StepLook> = {
  agent: { icon: BotIcon, tone: "accent", tint: "accentTint" },
  if: { icon: GitForkIcon, tone: "ink2", tint: "field" },
  loop: { icon: RepeatIcon, tone: "purple", tint: "purpleTint" },
  ask: { icon: SecurityCheckIcon, tone: "orange", tint: "orangeTint" },
  wait: { icon: HourglassIcon, tone: "purple", tint: "purpleTint" },
  "pull-request": { icon: GitPullRequestIcon, tone: "green", tint: "greenTint" },
  "linear-comment": { icon: Comment01Icon, tone: "green", tint: "greenTint" },
};

export const stepLook = (kind: FlowStepKind): StepLook => LOOKS[kind] ?? LOOKS.agent;
export const TRIGGER_LOOK: StepLook = { icon: FlashIcon, tone: "purple", tint: "purpleTint" };

export function triggerTitle(trigger: RoutineTrigger | { kind: string }): string {
  if (trigger.kind === "schedule") return "On a schedule";
  if (trigger.kind === "webhook") return "Webhook";
  if (trigger.kind === "skill") return "Skill";
  if (trigger.kind !== "linear") return "Trigger";
  const event = (trigger as Extract<RoutineTrigger, { kind: "linear" }>).event;
  if (event === "label-added") return "Linear label added";
  if (event === "assigned") return "Linear issue assigned";
  if (event === "state") return "Linear issue moved";
  return "Linear comment";
}

/** What a test's value can be for a field that takes only some values; empty when any text goes. */
export function valueOptions(field: FlowReadable | undefined): { id: string; title: string }[] {
  if (field?.type === "choice") return (field.choices ?? []).map((choice) => ({ id: choice, title: choice }));
  if (field?.type !== "yes-no") return [];
  return [
    { id: "true", title: "yes" },
    { id: "false", title: "no" },
  ];
}

const own = (step: FlowStep) => {
  if (step.kind !== "if") return JSON.stringify(step);
  const { yes: _yes, otherwise: _otherwise, ...rest } = step;
  return JSON.stringify(rest);
};

export function changedStepIds(published: FlowStep[], draft: FlowStep[]): Set<string> {
  const before = new Map(flattenSteps(published).map((entry) => [entry.step.id, entry]));
  const changed = new Set<string>();
  for (const entry of flattenSteps(draft)) {
    const old = before.get(entry.step.id);
    if (!old || own(old.step) !== own(entry.step) || old.parentId !== entry.parentId || old.branch !== entry.branch || old.index !== entry.index)
      changed.add(entry.step.id);
  }
  return changed;
}

export function runNumber(routine: Pick<Routine, "runCount"> & { runs?: RoutineRun[] }, run: RoutineRun): number | null {
  if (run.flow?.dryRun) return null;
  const counted = (routine.runs ?? []).filter((item) => !item.flow?.dryRun).sort((a, b) => b.startedAt - a.startedAt);
  const newer = counted.findIndex((item) => item.id === run.id);
  if (newer < 0) return null;
  const total = Math.max(routine.runCount ?? 0, counted.length);
  return total - newer;
}

export function runName(routine: Pick<Routine, "runCount"> & { runs?: RoutineRun[] }, run: RoutineRun) {
  const number = runNumber(routine, run);
  return number === null ? "Test run" : `Run ${number}`;
}

export type FlowRunState = "you" | "running" | "waiting" | "paused" | "failed" | "ended" | "done";

export function flowRunState(run: RoutineRun): FlowRunState {
  const flow = run.flow;
  if (!flow) {
    if (run.status === "running") return "running";
    if (run.status === "failed") return "failed";
    if (run.status === "ended") return "ended";
    return "done";
  }
  if (needsAnswer(run)) return "you";
  if (flow.status === "paused") return "paused";
  if (flow.status === "waiting") return "waiting";
  if (flow.status === "running") return "running";
  if (flow.status === "failed") return "failed";
  if (flow.status === "ended") return "ended";
  return "done";
}

export type FlowRunFilter = "all" | "you" | "stopped";
export function flowRunMatches(run: RoutineRun, filter: FlowRunFilter) {
  if (filter === "all") return true;
  const state = flowRunState(run);
  return filter === "you" ? state === "you" || state === "paused" : state === "failed";
}

export const flowRunTitle = (run: RoutineRun, routineName: string) => runTitle(run, routineName);

export function triggerRunLine(run: RoutineRun) {
  const event = run.event;
  const at = clock(run.startedAt);
  if (event?.kind === "linear") {
    if (event.change === "label-added") return `Label added at ${at}`;
    if (event.change === "comment") return event.comment?.author ? `Comment by ${event.comment.author} at ${at}` : `New comment at ${at}`;
    if (event.change === "assigned") return `Assigned at ${at}`;
    return event.issue.state ? `Moved to ${event.issue.state} at ${at}` : `Moved at ${at}`;
  }
  if (event?.kind === "webhook") return `Delivery at ${at}`;
  if (event?.kind === "skill") return `/${event.name} at ${at}`;
  return `Started at ${at}`;
}

const firstLine = (text: string | undefined) =>
  text
    ?.split("\n")
    .find((line) => line.trim())
    ?.trim() ?? "";

function approvalLine(step: FlowStep, approval: FlowApproval, now: number) {
  const plan = autopilotPlan(approval, now);
  if (plan) return `Autopilot approves at ${clock(plan.at)}`;
  if (step.kind === "pull-request") return `Waiting for you since ${clock(approval.askedAt)}`;
  const left = Math.max(1, Math.ceil((approval.expiresAt - Math.max(now, approval.askedAt)) / 3_600_000));
  return `No answer in ${left} h ends the Run`;
}

function approvedLine(approval: FlowApproval, run: FlowStepRun) {
  return approval.by === "autopilot" && run.summary ? run.summary : `Approved at ${clock(approval.decidedAt ?? approval.askedAt)}`;
}

export function stepRunLine(row: Extract<FlowRunRow, { kind: "step" }>, now: number): string {
  const { step, status, run } = row;
  if (status === "not-taken") return "Not taken";
  if (status === "not-run") return "Did not run";
  if (status === "skipped") return run?.summary?.trim() || "Skipped";
  if (status === "pending" || !run) return stepSubtitle(step);
  const approval = run.approval;
  if (approval?.decision === "expired") return `Expired after ${Math.max(1, Math.round((approval.expiresAt - approval.askedAt) / 3_600_000))} h`;
  if (approval?.decision === "rejected") return approval.reason ? `Rejected: ${approval.reason}` : "Rejected";
  if (status === "failed") {
    const tries = (run.tries?.length ?? 0) + 1;
    const error = firstLine(run.error);
    return tries > 1 ? `Failed ${tries} times${error ? `, ${error}` : ""}` : error || "Failed";
  }
  if (status === "waiting") {
    if (approval && !approval.decision) return approvalLine(step, approval, now);
    if (step.kind === "wait") {
      if (step.until.kind === "time") return run.waitUntil ? `Waits until ${clock(run.waitUntil)}` : `Waits ${durationText(step.until.minutes)}`;
      const until = run.waitUntil ? `, up to ${clock(run.waitUntil)}` : "";
      return step.until.kind === "linear-state" ? `Waiting for ${step.until.state}${until}` : `Waiting for a review${until}`;
    }
    return "Waiting";
  }
  if (status === "running") {
    const since = run.startedAt !== undefined ? ` for ${runDuration(now - run.startedAt)}` : "";
    return step.kind === "agent" ? `Running${since}${step.chat === "own" ? " in its own Chat" : ""}` : `Running${since}`;
  }
  if (step.kind === "if") return run.taken === "yes" ? "Took Yes" : run.taken === "otherwise" ? "Took Otherwise" : "Done";
  const receipt = run.receipt;
  if (receipt?.kind === "pull-request") {
    const what = `${receipt.draft ? "draft " : ""}#${receipt.number}`;
    return receipt.matched ? `Found ${what} by branch, receipt kept` : `Opened ${what} at ${clock(receipt.at)}, receipt kept`;
  }
  if (receipt?.kind === "linear-comment") return `Posted to ${receipt.issue} at ${clock(receipt.at)}`;
  if (approval?.decision === "approved") return approvedLine(approval, run);
  if (run.summary?.trim()) return run.summary.trim();
  if (step.kind === "agent") {
    return run.startedAt !== undefined && run.endedAt !== undefined ? `Done in ${runDuration(run.endedAt - run.startedAt)}` : "Done";
  }
  return "Done";
}

export function outputChips(output: Record<string, string | number | boolean> | undefined): string[] {
  if (!output) return [];
  return Object.entries(output)
    .filter(([, value]) => typeof value !== "string" || value.length <= 40)
    .slice(0, 4)
    .map(([key, value]) => `${key}: ${typeof value === "boolean" ? (value ? "yes" : "no") : value}`);
}

export function runsInProgress(runs: RoutineRun[] | undefined) {
  return (runs ?? []).filter((run) => run.flow && !run.flow.dryRun && ["running", "waiting", "paused"].includes(run.flow.status));
}

export const changeKind = (line: string): "added" | "removed" | "changed" =>
  line.startsWith("Added ") ? "added" : line.startsWith("Removed ") ? "removed" : "changed";

export function runStateLook(run: RoutineRun): { icon: IconData | null; tone: Tone } {
  const state = flowRunState(run);
  if (state === "you") return { icon: PauseCircleIcon, tone: "orange" };
  if (state === "paused") return { icon: PauseCircleIcon, tone: "ink2" };
  if (state === "waiting") return { icon: HourglassIcon, tone: "ink2" };
  if (state === "running") return { icon: null, tone: "accent" };
  if (state === "failed") return { icon: CancelCircleIcon, tone: "red" };
  if (state === "ended") return { icon: /expired/i.test(run.error ?? "") ? AlarmClockOffIcon : StopCircleIcon, tone: "ink2" };
  return { icon: CheckmarkCircle02Icon, tone: "green" };
}

export function stepStateLook(status: FlowStepRun["status"] | "not-taken", run: FlowStepRun | null): { icon: IconData | null; tone: Tone } {
  if (run?.approval?.decision === "expired") return { icon: AlarmClockOffIcon, tone: "ink2" };
  if (run?.approval?.decision === "rejected") return { icon: UnavailableIcon, tone: "ink2" };
  if (status === "done") return { icon: CheckmarkCircle02Icon, tone: "green" };
  if (status === "running") return { icon: null, tone: "accent" };
  if (status === "waiting") return { icon: run?.approval ? PauseCircleIcon : HourglassIcon, tone: "orange" };
  if (status === "failed") return { icon: CancelCircleIcon, tone: "red" };
  if (status === "pending") return { icon: DashedLineCircleIcon, tone: "ink3" };
  return { icon: MinusSignCircleIcon, tone: "ink3" };
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

function runPullRequest(run: RoutineRun) {
  for (const step of Object.values(run.flow?.state ?? {})) if (step.receipt?.kind === "pull-request") return step.receipt;
  return null;
}

export function runSubtitle(routine: Pick<Routine, "runCount"> & { runs?: RoutineRun[] }, run: RoutineRun) {
  const name = runName(routine, run);
  if (!run.flow) {
    const words = { running: "running", acted: "done", quiet: "quiet", failed: "failed", "skipped-busy": "skipped", missed: "missed", ended: "ended" }[
      run.status
    ];
    return `${name}, ${words ?? run.status}`;
  }
  let text = lowerFirst(flowRunText(run));
  const state = flowRunState(run);
  if (state === "failed") {
    const tries = Object.values(run.flow.state).find((step) => step.status === "failed")?.tries?.length ?? 0;
    if (tries) text += ` after ${tries + 1} tries`;
  }
  if (state === "done") {
    const pr = runPullRequest(run);
    if (pr) text += `, ${pr.draft ? "draft " : ""}PR #${pr.number}`;
  }
  return `${name}, ${text}`;
}
