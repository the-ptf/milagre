import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { chatKey } from "@milagre/shared/agent-runs";
import { computerOfKey, unqualifyKey } from "@milagre/shared/chat-scopes";
import type { OrchestratorSnapshot } from "@milagre/shared/orchestrator";
import { useWorkSuggestion } from "@milagre/shared/work-suggestion";
import { bridgeForKey, isRemoteKey, onComputerConnection } from "../../lib/computer-bridge";
import { DURATION, EASE_OUT, useMotionScale } from "../../lib/ease";
import { isModalOpen } from "../../lib/modal";
import { shortcutModifier } from "../../lib/shortcut-hints";
import { useEvent } from "../../lib/stable";
import { Button } from "../primitives/Button";
import { InlineError } from "../primitives/InlineError";
import { ScrollArea } from "../primitives/ScrollArea";
import { ShortcutKeys } from "../primitives/ShortcutKeys";
import { Mascot } from "../orchestrator/Mascot";
import { TraySlot } from "./PromptMenu";

export function WorkSuggestionTray({
  source,
  hidden,
  onOpenChat,
  onOpenAngelo,
}: {
  source: string;
  hidden: boolean;
  onOpenChat?: (key: string) => void;
  onOpenAngelo?: () => void;
}) {
  const slot = useContext(TraySlot);
  const bridge = bridgeForKey(source);
  const [snapshot, setSnapshot] = useState<OrchestratorSnapshot | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const speed = useMotionScale();
  useEffect(() => {
    let revision = 0;
    let active = true;
    const refresh = () => {
      const ticket = ++revision;
      void bridge
        .readOrchestrator?.()
        .then((value) => {
          if (active && ticket === revision) setSnapshot(value);
        })
        .catch(() => {});
    };
    const off = bridge.onOrchestrator?.((value) => {
      revision++;
      setSnapshot(value);
    });
    refresh();
    const disconnect = isRemoteKey(source) ? onComputerConnection(source, refresh, () => setSnapshot(null)) : undefined;
    return () => {
      active = false;
      off?.();
      disconnect?.();
    };
  }, [source, bridge]);
  const { entry, accepted, busy, error, act, accept, expanded, toggleBrief, setHovered, task, canUndo } = useWorkSuggestion(
    snapshot,
    unqualifyKey(source),
    (id, action) => bridge.resolveWorkSuggestion(id, action),
    hidden || !slot,
  );
  const keydown = useEvent((event: KeyboardEvent) => {
    const row = root.current;
    const wrap = row?.closest("[data-composer-wrap]");
    if (hidden || !row?.offsetWidth || !wrap || !entry || accepted || event.isComposing || event.repeat || event.defaultPrevented) return;
    if (!(wrap.contains(event.target as Node) || (event.target === document.body && document.querySelectorAll("[data-work-suggestion]").length === 1))) return;
    if (isModalOpen() || document.querySelector('[role="menu"]') || wrap.querySelector("[data-picker-panel]")) return;
    const wantsAccept = event.key === "Enter" && (event.metaKey || event.ctrlKey);
    if (!wantsAccept && event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void (wantsAccept ? accept() : act("dismiss"));
  });
  useEffect(() => {
    document.addEventListener("keydown", keydown, true);
    return () => document.removeEventListener("keydown", keydown, true);
  }, [keydown]);
  const taskKey =
    task?.projectPath && task.sessionId != null ? chatKey(task.projectPath, task.sessionId, task.remoteComputerId || computerOfKey(source)) : null;
  const open = taskKey && onOpenChat ? () => onOpenChat(taskKey) : !isRemoteKey(source) ? onOpenAngelo : undefined;
  if (!slot || hidden) return null;
  return createPortal(
    <AnimatePresence>
      {entry && snapshot && (
        <motion.div
          key={entry.id}
          ref={root}
          data-work-suggestion
          initial={{ opacity: 0, y: speed ? 8 : 0 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: speed ? 20 : 0 }}
          transition={{ duration: DURATION.slow * speed, ease: EASE_OUT }}
          onPointerEnter={(e) => {
            if (e.pointerType === "mouse") setHovered(true);
          }}
          onPointerLeave={() => setHovered(false)}
          className="rounded-t-window bg-surface px-2 pt-1.5 pb-5 shadow-raised"
        >
          <div className="flex min-h-8 items-center gap-2">
            <Mascot size={20} color={snapshot.settings.mascotColor} avatar={snapshot.settings.mascotAvatar} />
            <div role="status" className="min-w-0 flex-1 truncate text-13 text-ink">
              {accepted ? (
                <>
                  <strong className="font-medium">{snapshot.settings.name}</strong> · Accepted as a separate task.
                </>
              ) : (
                <button type="button" aria-expanded={expanded} title={entry.title} className="block w-full truncate text-left" onClick={toggleBrief}>
                  <strong className="font-medium">{snapshot.settings.name}</strong> · Separate task? {entry.title}
                </button>
              )}
            </div>
            {accepted ? (
              <>
                <Button size={28} variant="quiet" disabled={busy || !canUndo} onClick={() => void act("undo")}>
                  Undo
                </Button>
                <Button size={28} variant="secondary" onClick={open} disabled={!open}>
                  Open
                </Button>
              </>
            ) : (
              <>
                <Button size={28} variant="quiet" disabled={busy} onClick={() => void act("dismiss")}>
                  Not now <ShortcutKeys plain shortcut="Esc" />
                </Button>
                <Button size={28} disabled={busy} onClick={() => void accept()}>
                  Accept <ShortcutKeys plain shortcut={shortcutModifier + "Enter"} />
                </Button>
              </>
            )}
          </div>
          {expanded && (
            <ScrollArea className="max-h-32 px-1 text-13 whitespace-pre-wrap">
              {entry.title}
              {"\n"}
              {entry.brief}
              {"\n"}Permission mode: {entry.permissionMode}
            </ScrollArea>
          )}
          <InlineError>{error}</InlineError>
        </motion.div>
      )}
    </AnimatePresence>,
    slot,
  );
}
