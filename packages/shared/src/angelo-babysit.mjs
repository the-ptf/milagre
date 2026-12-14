export const SIDEBAR_BABYSIT_DESCRIPTION =
  "Angelo watches new PRs in a separate Chat. Turning this off leaves existing watches and retries in place. Use Pause or Stop watching above the composer.";

export function babysitWatchAction({ state, paused, endedAt }) {
  if (state === "merged" || state === "closed" || state === "ended") return "dismiss";
  if (endedAt != null) return "stop";
  if (paused || state === "paused") return "resume";
  if (state === "asking" || state === "ready") return "stop";
  return "pause";
}

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const GROUPS = [
  { kind: "fixed", label: "Fixed and pushed", icon: "commit" },
  { kind: "answered", label: "Review threads answered", icon: "message" },
  { kind: "left", label: "Left alone", icon: "skip" },
];

/** "2 fixes, 1 reply": what Angelo did on the PR, for the ready row. */
export function babysitTally(items) {
  const fixes = items.filter((item) => item.kind === "fixed").length;
  const replies = items.filter((item) => item.kind === "answered").length;
  const parts = [fixes && plural(fixes, "fix", "fixes"), replies && plural(replies, "reply", "replies")].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

/** The tray's pass history, newest first per group: fixes, answered threads, things left alone, then quiet passes. */
export function babysitGroups(status) {
  const groups = GROUPS.map((group) => ({ ...group, items: status.items.filter((item) => item.kind === group.kind) })).filter((group) => group.items.length);
  if (status.quiet.length) groups.push({ kind: "quiet", label: "Passes with nothing to do", icon: "quiet", items: [], times: status.quiet });
  return groups;
}

export function babysitMergeTarget({ routineId, pr: { repo, number, head } }) {
  return { routineId, repo, number, head };
}

const firstLine = (text) =>
  String(text ?? "")
    .split("\n")
    .find((line) => line.trim())
    ?.trim() ?? null;

/** The collapsed row: an optional badge and the line after "Angelo ·". */
export function babysitRow(status) {
  const pr = `#${status.pr.number}`;
  const tally = babysitTally(status.items);
  switch (status.state) {
    case "needs-you":
      return {
        badge: "needs-you",
        text: status.attention?.kind === "question" ? status.attention.questions[0].question : (status.attention?.title ?? "Angelo is waiting for you"),
      };
    case "ready":
      return { badge: "ready", text: `${pr} can merge`, tally };
    case "merged":
      return { badge: "merged", text: `${pr} · stopped watching` };
    case "closed":
      return { badge: "closed", text: `${pr} closed without merging` };
    case "paused":
      return { badge: "paused", text: `Babysitting ${pr} is paused` };
    case "held":
      return { badge: null, text: `Handed ${pr} back to this Chat until your turn ends` };
    case "asking":
      return { badge: null, text: `Babysit ${pr} for you?` };
    case "ended":
      return { badge: null, text: `Stopped babysitting ${pr}` };
    case "working":
      return { badge: null, text: `Babysitting ${pr}`, detail: status.working?.title ?? firstLine(status.working?.summary) ?? "working on it" };
    default:
      return { badge: null, text: `Babysitting ${pr}`, detail: status.latest ?? "watching for changes" };
  }
}

const clock = (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** The line at the foot of the open tray. */
export function babysitFoot(status) {
  const passes = plural(status.passes, "pass", "passes");
  if (status.paused || status.state === "paused") return `Paused · ${passes}`;
  if (status.state === "needs-you") return `Waiting on you · ${passes}`;
  if (status.state === "merged" || status.state === "closed" || status.state === "ended") return `Watched since ${clock(status.since)} · ${passes}`;
  const hold = status.takeOver === "now" ? "" : " · sending here holds its next pass";
  return `Watching since ${clock(status.since)} · ${passes}${hold}`;
}

export const babysitClock = clock;
