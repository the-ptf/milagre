import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { LINK_PR_HINT, type LinearIssue } from "@milagre/shared/linear";
import { reportChatAction } from "../lib/chat-action";
import { bridgeForKey } from "../lib/computer-bridge";
import { showNotice } from "../lib/notice";
import { useDismiss } from "../lib/use-dismiss";
import { LinearIssuePicker } from "./LinearIssuePicker";

type Target = { projectPath: string; worktreeId: number };

const OPEN = "milagre:link-linear-issue";
const CHANGED = "milagre:linear-links-changed";

/** Opens the Linear issue picker for a Chat's Worktree (the command palette's Link Linear issue…). */
export function requestLinkIssue(target: Target) {
  window.dispatchEvent(new CustomEvent<Target>(OPEN, { detail: target }));
}

export function unlinkIssue(target: Target) {
  const unlinked = async () => {
    await bridgeForKey(target.projectPath).unlinkWorktreeIssue(target);
    window.dispatchEvent(new Event(CHANGED));
  };
  return reportChatAction(unlinked(), "Could not unlink issue", showNotice);
}

function linkIssue(target: Target, issue: LinearIssue) {
  const linked = async () => {
    const result = await bridgeForKey(target.projectPath).linkWorktreeIssue({
      ...target,
      key: issue.key,
      ...(issue.workspace ? { workspace: issue.workspace } : {}),
    });
    window.dispatchEvent(new Event(CHANGED));
    showNotice(result.mode === "renamed" ? `Branch renamed to ${result.branch}.` : `Issue linked. ${LINK_PR_HINT(issue.key)}`);
  };
  return reportChatAction(linked(), "Could not link issue", showNotice);
}

/** Runs `refresh` whenever a Worktree is linked to or unlinked from an issue here. */
export function onLinearLinksChanged(refresh: () => void) {
  window.addEventListener(CHANGED, refresh);
  return () => window.removeEventListener(CHANGED, refresh);
}

/** The picker `requestLinkIssue` opens, at the top of the window. */
export function LinkIssueHost() {
  const [target, setTarget] = useState<Target | null>(null);
  useEffect(() => {
    const open = (event: Event) => setTarget((event as CustomEvent<Target>).detail);
    window.addEventListener(OPEN, open);
    return () => window.removeEventListener(OPEN, open);
  }, []);
  if (!target) return null;
  return <LinkIssuePicker onPick={(issue) => void linkIssue(target, issue)} onClose={() => setTarget(null)} />;
}

function LinkIssuePicker({ onPick, onClose }: { onPick: (issue: LinearIssue) => void; onClose: () => void }) {
  useDismiss(true, onClose, (target) => !!target.closest("[data-picker-panel]"));
  return createPortal(
    <div data-linear-link-picker className="fixed left-1/2 top-16 z-[70] -translate-x-1/2">
      <LinearIssuePicker
        className="w-[420px] max-w-[calc(100vw-2rem)]"
        title="Link a Linear issue"
        onPick={(issue) => {
          onClose();
          onPick(issue);
        }}
        onClose={onClose}
      />
    </div>,
    document.body,
  );
}
