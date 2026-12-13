import { useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowRight01Icon,
  ArrowUp01Icon,
  Brain01Icon,
  CheckmarkCircle02Icon,
  DashedLineCircleIcon,
  GitCommitIcon,
  GitMergeIcon,
  HelpCircleIcon,
  Message01Icon,
  SlidersHorizontalIcon,
  ViewOffIcon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import {
  babysitClock,
  babysitFoot,
  babysitGroups,
  babysitMergeTarget,
  babysitRow,
  babysitWatchAction,
  type AngeloBabysitGroup,
  type AngeloBabysitStatus,
} from "@milagre/shared/angelo-babysit";
import { BABYSIT_LEVELS } from "@milagre/shared/babysit";
import { unqualifyKey } from "@milagre/shared/chat-scopes";
import { useBabysitStatus } from "../../lib/angelo-babysit";
import { bridgeForKey } from "../../lib/computer-bridge";
import { DURATION, EASE_OUT, useMotionScale } from "../../lib/ease";
import { useMascotLook } from "../../lib/orchestrator-store";
import { QuestionCard } from "../agents/QuestionCard";
import { Button } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { ScrollArea } from "../primitives/ScrollArea";
import { Mascot } from "../orchestrator/Mascot";
import { TraySlot } from "./PromptMenu";

const GROUP_ICONS: Record<AngeloBabysitGroup["icon"], IconSvgElement> = {
  commit: GitCommitIcon,
  message: Message01Icon,
  skip: ViewOffIcon,
  quiet: DashedLineCircleIcon,
};
const BADGES = {
  "needs-you": ["Needs you", "bg-orange-tint text-orange-ink"],
  ready: ["Ready", "bg-green-tint text-green-ink"],
  merged: ["Merged", "bg-purple-tint text-purple-ink"],
  closed: ["Closed", "bg-field text-ink-2"],
  paused: ["Paused", "bg-field text-ink-2"],
} as const;
const CARD_TONES: Partial<Record<AngeloBabysitStatus["state"], string>> = {
  "needs-you": "bg-orange-tint shadow-[0_0_0_1px_color-mix(in_oklab,var(--orange)_22%,transparent)]",
  ready: "bg-green-tint shadow-[0_0_0_1px_color-mix(in_oklab,var(--green)_20%,transparent)]",
  merged: "bg-purple-tint shadow-[0_0_0_1px_color-mix(in_oklab,var(--purple)_20%,transparent)]",
};

type Act = (work: () => Promise<unknown>) => void;

function Sep() {
  return <span className="mx-1.5 text-ink-4">·</span>;
}

function Chip({ icon, children }: { icon: IconSvgElement; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-chip bg-field px-1.5 py-0.5 text-11 text-ink-2">
      <Icon icon={icon} size={12} />
      {children}
    </span>
  );
}

function NowCard({ status, act, source, busy, mergeButton }: { busy: boolean; status: AngeloBabysitStatus; act: Act; source: string; mergeButton: ReactNode }) {
  const bridge = bridgeForKey(source);
  const chatId = unqualifyKey(source);
  const pr = `#${status.pr.number}`;
  const level = BABYSIT_LEVELS.find((entry) => entry.level === status.level);
  const why = (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {level && (
        <Chip icon={SlidersHorizontalIcon}>
          Level {level.level} · {level.title}
        </Chip>
      )}
      {status.memory && <Chip icon={Brain01Icon}>Using your memory</Chip>}
    </div>
  );
  let icon: IconSvgElement = Wrench01Icon;
  let title: ReactNode = `Watching ${pr}`;
  let body: ReactNode = "Angelo runs a pass when its checks, reviews or branch change.";
  let actions: ReactNode = null;
  const attention = status.attention;
  if (status.state === "needs-you" && attention) {
    icon = HelpCircleIcon;
    const handBack = (
      <Button size={28} variant="quiet" onClick={() => act(() => bridge.babysitAct(chatId, "hand-back", { routineId: status.routineId }))}>
        I'll do it in this Chat
      </Button>
    );
    if (attention.kind === "question") {
      title = "Angelo needs your answer";
      body = null;
      actions = (
        <>
          <QuestionCard
            key={attention.requestId}
            request={attention}
            waiting={0}
            answering={busy ? "answered" : null}
            onAnswer={(answers, images) =>
              act(() => bridge.babysitAct(chatId, "answer", { routineId: status.routineId, requestId: attention.requestId, answers, images }))
            }
          />
          {handBack}
        </>
      );
    } else {
      title = attention.title;
      body = attention.detail ? <code className="font-mono text-12 break-all">{attention.detail}</code> : null;
      actions = (
        <>
          <Button size={28} onClick={() => act(() => bridge.respondToPermission(status.runnerChatId ?? "", attention.requestId, "allow"))}>
            Allow
          </Button>
          <Button size={28} variant="secondary" onClick={() => act(() => bridge.respondToPermission(status.runnerChatId ?? "", attention.requestId, "deny"))}>
            Deny
          </Button>
          {handBack}
        </>
      );
    }
  } else if (status.state === "working") {
    title = `Working on ${pr}`;
    body = status.working?.summary ?? null;
  } else if (status.state === "ready") {
    icon = CheckmarkCircle02Icon;
    title = `${pr} is ready to merge`;
    const checks = status.checks?.total ? `${status.checks.total} of ${status.checks.total} checks pass` : "Nothing is failing";
    body = `${checks}${status.approved ? " · approved" : ""}. Merging waits for you.`;
    actions = mergeButton;
  } else if (status.state === "merged" || status.state === "closed" || status.state === "ended") {
    icon = status.state === "merged" ? GitMergeIcon : CheckmarkCircle02Icon;
    title = status.state === "merged" ? `Merged ${pr}` : status.state === "closed" ? `${pr} was closed` : `Stopped watching ${pr}`;
    body = status.stopReason === "own-rule" ? "Your stop rule was met." : "Angelo stopped babysitting it.";
  } else if (status.state === "held") {
    title = `${pr} is back in this Chat`;
    body = "Angelo holds its passes until your next turn here ends.";
    actions = (
      <Button size={28} variant="secondary" onClick={() => act(() => bridge.babysitAct(chatId, "resume", { routineId: status.routineId }))}>
        Let Angelo go on
      </Button>
    );
  } else if (status.state === "asking") {
    title = `Babysit ${pr} for you?`;
    body = "Angelo will handle every pass for this PR in its own Chat and report here until you stop watching.";
    actions = (
      <>
        <Button size={28} onClick={() => act(() => bridge.babysitAct(chatId, "accept", { routineId: status.routineId }))}>
          Let Angelo babysit it
        </Button>
        <Button size={28} variant="quiet" onClick={() => act(() => bridge.babysitAct(chatId, "decline", { routineId: status.routineId }))}>
          Not now
        </Button>
      </>
    );
  } else if (status.state === "paused") {
    title = `Babysitting ${pr} is paused`;
    body = "No passes run until you resume it.";
  }
  return (
    <div className={`shrink-0 rounded-card px-3 py-2.5 ${CARD_TONES[status.state] ?? "bg-inset shadow-[0_0_0_1px_var(--line-strong)]"}`}>
      <h3 className="flex items-start gap-1.5 text-13 font-semibold text-ink">
        <span className="mt-0.5 shrink-0 text-ink-3">
          <Icon icon={icon} size={14} />
        </span>
        <span className="min-w-0">{title}</span>
      </h3>
      {body && <div className="mt-1 line-clamp-4 text-13 whitespace-pre-wrap text-ink-2">{body}</div>}
      {why}
      {actions && <div className="mt-2.5 flex flex-wrap gap-1.5">{actions}</div>}
    </div>
  );
}

function Group({ group, speed }: { group: AngeloBabysitGroup; speed: number }) {
  const [open, setOpen] = useState(group.kind === "fixed");
  const count = group.times?.length ?? group.items.length;
  return (
    <div className="shrink-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-7 w-full items-center gap-2 rounded-control px-1.5 text-left text-13 text-ink transition-colors duration-fast hover:bg-hover"
      >
        <span className={group.kind === "fixed" ? "text-green" : "text-ink-3"}>
          <Icon icon={GROUP_ICONS[group.icon]} size={14} />
        </span>
        <span className="flex-1">{group.label}</span>
        <span className="text-12 text-ink-3">{count}</span>
        <motion.span className="text-ink-3" animate={{ rotate: open ? 90 : 0 }} transition={{ duration: DURATION.base * speed, ease: EASE_OUT }}>
          <Icon icon={ArrowRight01Icon} size={14} />
        </motion.span>
      </button>
      <motion.div
        initial={false}
        animate={{ height: open ? "auto" : 0, opacity: open ? 1 : 0 }}
        transition={{ duration: DURATION.base * speed, ease: EASE_OUT }}
        className="overflow-hidden"
      >
        <div className="flex flex-col gap-0.5 pt-0.5 pr-1.5 pb-1 pl-7">
          {group.times ? (
            <div className="text-12 text-ink-2">{group.times.map(babysitClock).join(", ")} · none of them wrote in this Chat</div>
          ) : (
            group.items.map((item) => (
              <div key={`${item.at}:${item.text}`} className="flex gap-2 text-12 text-ink-2">
                <span className="min-w-0 flex-1">{item.text}</span>
                {item.sha && <span className="shrink-0 font-mono text-11 text-ink-3">{item.sha}</span>}
                <span className="shrink-0 text-11 text-ink-3">{babysitClock(item.at)}</span>
              </div>
            ))
          )}
        </div>
      </motion.div>
    </div>
  );
}

/**
 * Angelo babysitting the PR this sidebar Chat opened: one row above the composer that grows upward in place into what
 * it is doing now, what needs the owner, and its passes grouped by what they did. Its passes run in Angelo's own
 * hidden Chat, so this Chat's transcript stays quiet.
 */
export function BabysitTray({ source, hidden }: { source: string; hidden: boolean }) {
  const slot = useContext(TraySlot);
  const status = useBabysitStatus(source);
  if (!slot || hidden) return null;
  return createPortal(<AnimatePresence>{status && <TrayCard key={status.routineId} status={status} source={source} />}</AnimatePresence>, slot);
}

function TrayCard({ status, source }: { status: AngeloBabysitStatus; source: string }) {
  const look = useMascotLook();
  const speed = useMotionScale();
  const [open, setOpen] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const mergeId = JSON.stringify(babysitMergeTarget(status));
  const confirming = confirmingId === mergeId;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = status.state;
  const [seenState, setSeenState] = useState(state);
  if (seenState !== state) {
    setSeenState(state);
    setConfirmingId(null);
    if (state === "needs-you" || state === "asking") setOpen(true);
  }
  const bridge = bridgeForKey(source);
  const chatId = unqualifyKey(source);
  const act: Act = (work) => {
    setBusy(true);
    setError(null);
    void work()
      .then((result) => {
        if (result && typeof result === "object" && "ok" in result && result.ok === false)
          throw new Error((result as { message?: string }).message ?? "GitHub didn't do it.");
        return result;
      })
      .catch((cause: Error) => setError(cause.message))
      .finally(() => setBusy(false));
  };
  const merge = () => {
    if (!confirming) return setConfirmingId(mergeId);
    setConfirmingId(null);
    act(() => bridge.babysitAct(chatId, "merge", babysitMergeTarget(status)));
  };
  const row = babysitRow(status);
  const badge = row.badge ? BADGES[row.badge] : null;
  const watchAction = babysitWatchAction(status);
  const mergeButton = (
    <Button size={28} disabled={busy || !status.pr.head} onClick={merge}>
      {open && <Icon icon={GitMergeIcon} size={14} />}
      {confirming ? "Confirm merge" : "Merge"}
    </Button>
  );
  const rowAction =
    status.state === "ready" && !open ? (
      mergeButton
    ) : status.state === "needs-you" && !open ? (
      <Button size={28} variant="secondary" onClick={() => setOpen(true)}>
        Answer
      </Button>
    ) : watchAction === "resume" ? (
      <Button size={28} variant="secondary" disabled={busy} onClick={() => act(() => bridge.updateRoutine(status.routineId, { enabled: true }))}>
        Resume
      </Button>
    ) : watchAction === "dismiss" ? (
      <Button size={28} variant="quiet" disabled={busy} onClick={() => act(() => bridge.babysitAct(chatId, "dismiss", { routineId: status.routineId }))}>
        Dismiss
      </Button>
    ) : null;
  const footAction =
    watchAction === "stop" || watchAction === "resume" ? (
      <Button size={24} variant="quiet" disabled={busy} onClick={() => act(() => bridge.deleteRoutine(status.routineId))}>
        Stop watching
      </Button>
    ) : watchAction === "pause" ? (
      <Button size={24} variant="quiet" disabled={busy} onClick={() => act(() => bridge.updateRoutine(status.routineId, { enabled: false }))}>
        Pause
      </Button>
    ) : null;
  const groups = babysitGroups(status);
  return (
    <motion.div
      data-babysit-tray={status.state}
      initial={{ opacity: 0, y: speed ? 8 : 0 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: speed ? 20 : 0 }}
      transition={{ duration: DURATION.slow * speed, ease: EASE_OUT }}
      className="rounded-t-window bg-surface px-2 pt-1.5 pb-5 shadow-raised"
    >
      <div className="flex min-h-8 items-center gap-2">
        <Mascot
          size={20}
          color={look.color}
          avatar={look.avatar}
          mood={state === "working" ? "thinking" : state === "ready" || state === "merged" ? "happy" : "idle"}
        />
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center truncate text-left text-13 text-ink"
        >
          <strong className="font-medium">{look.name}</strong>
          <Sep />
          {badge && <span className={`mr-1.5 shrink-0 rounded-chip px-1.5 text-10 leading-[14px] font-semibold ${badge[1]}`}>{badge[0]}</span>}
          <span className="truncate">{row.text}</span>
          {row.detail && (
            <>
              <Sep />
              <span className="truncate text-ink-2">{row.detail}</span>
            </>
          )}
          {row.tally && (
            <>
              <Sep />
              <span className="truncate text-ink-3">{row.tally}</span>
            </>
          )}
        </button>
        {rowAction}
        <motion.button
          type="button"
          aria-label={open ? "Fold" : "Expand"}
          onClick={() => setOpen(!open)}
          animate={{ rotate: open ? 180 : 0 }}
          transition={{ duration: DURATION.slow * speed, ease: EASE_OUT }}
          className="flex size-6 shrink-0 items-center justify-center rounded-chip text-ink-3 hover:bg-hover"
        >
          <Icon icon={ArrowUp01Icon} size={14} />
        </motion.button>
      </div>
      <motion.div
        initial={false}
        inert={!open}
        animate={{ height: open ? "auto" : 0 }}
        transition={{ duration: DURATION.slow * speed, ease: EASE_OUT }}
        className="overflow-hidden"
      >
        <motion.div
          initial={false}
          animate={{ opacity: open ? 1 : 0, y: open || !speed ? 0 : 6 }}
          transition={{ duration: DURATION.base * speed, ease: EASE_OUT, delay: open ? 0.06 * speed : 0 }}
        >
          <ScrollArea className="flex max-h-[300px] flex-col gap-2 px-0.5 pt-1.5 pb-1">
            <NowCard status={status} act={act} source={source} busy={busy} mergeButton={open ? mergeButton : null} />
            {groups.map((group) => (
              <Group key={group.kind} group={group} speed={speed} />
            ))}
          </ScrollArea>
          <div className="flex items-center gap-1 border-t border-line px-0.5 pt-1.5 text-11 text-ink-3">
            <span className="min-w-0 flex-1 truncate">{babysitFoot(status)}</span>
            {footAction}
          </div>
        </motion.div>
      </motion.div>
      <InlineError>{error}</InlineError>
    </motion.div>
  );
}
