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
import { ShortcutKeys } from "../primitives/ShortcutKeys";
import { Mascot } from "../orchestrator/Mascot";
import { TraySlot } from "./PromptMenu";

export function WorkSuggestionTray({ source, onOpenChat, onOpenAngelo }: { source: string; onOpenChat?: (key: string) => void; onOpenAngelo?: () => void }) {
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
  const { entry, accepted, busy, error, act, setHovered, task, canUndo } = useWorkSuggestion(snapshot, unqualifyKey(source), (id, action) =>
    bridge.resolveWorkSuggestion(id, action),
  );
  const keydown = useEvent((event: KeyboardEvent) => {
    const row = root.current;
    const wrap = row?.closest("[data-composer-wrap]");
    if (!row?.offsetWidth || !wrap || !entry || accepted || event.isComposing || event.repeat || event.defaultPrevented) return;
    if (!(wrap.contains(event.target as Node) || (event.target === document.body && document.querySelectorAll("[data-work-suggestion]").length === 1))) return;
    if (isModalOpen() || document.querySelector('[role="menu"]') || wrap.querySelector("[data-prompt-menu]")) return;
    const accept = event.key === "Enter" && (event.metaKey || event.ctrlKey);
    if (!accept && event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void act(accept ? "accept" : "dismiss");
  });
  useEffect(() => {
    document.addEventListener("keydown", keydown, true);
    return () => document.removeEventListener("keydown", keydown, true);
  }, [keydown]);
  const taskKey =
    task?.projectPath && task.sessionId != null ? chatKey(task.projectPath, task.sessionId, task.remoteComputerId || computerOfKey(source)) : null;
  const open = taskKey && onOpenChat ? () => onOpenChat(taskKey) : !isRemoteKey(source) ? onOpenAngelo : undefined;
  if (!slot) return null;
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
            <span role="status" title={entry.title} className="min-w-0 flex-1 truncate text-13 text-ink">
              <strong className="font-medium">{snapshot.settings.name}</strong> · {accepted ? "Accepted as a separate task." : `Separate task? ${entry.title}`}
            </span>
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
                <Button size={28} disabled={busy} onClick={() => void act("accept")}>
                  Accept <ShortcutKeys plain shortcut={shortcutModifier + "Enter"} />
                </Button>
              </>
            )}
          </div>
          <InlineError>{error}</InlineError>
        </motion.div>
      )}
    </AnimatePresence>,
    slot,
  );
}
