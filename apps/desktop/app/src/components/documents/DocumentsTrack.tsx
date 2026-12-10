import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { File02Icon } from "@hugeicons/core-free-icons";
import { DURATION, EASE_OUT } from "../../lib/ease";
import { useBridge } from "../../lib/computer-bridge";
import { onDocumentsPanelRequest } from "../../lib/documents-requests";
import { SectionLabel } from "../primitives/SectionLabel";
import { ScrollArea } from "../primitives/ScrollArea";
import Tooltip from "../primitives/Tooltip";
import { PillSlot, StatusPill } from "../primitives/StatusPill";
import { useAnchoredPopover } from "../agents/useAnchoredPopover";
import { dockLayer } from "../agents/dock-area";
import { DocumentsList } from "./DocumentsList";
import { DocumentsOffer } from "./DocumentsOffer";
import { projectOfKey } from "@milagre/shared/agent-runs";

export function DocumentsTrack({ chatId, hidden, readOnly, onClosed }: { chatId: string | null; hidden: boolean; readOnly: boolean; onClosed: () => void }) {
  return chatId && !hidden ? <DocumentsPill key={chatId} chatId={chatId} readOnly={readOnly} onClosed={onClosed} /> : null;
}

function DocumentsPill({ chatId, readOnly, onClosed }: { chatId: string; readOnly: boolean; onClosed: () => void }) {
  const api = useBridge().chatDocuments;
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const reduced = useReducedMotion();
  const [opened, setOpened] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const [pasted, setPasted] = useState("");
  const [revision, setRevision] = useState(0);
  const wasOpened = useRef(false);
  const bounds = useAnchoredPopover({ opened, setOpened, trigger, panel, width: 420, height: 560 });
  useEffect(
    () =>
      onDocumentsPanelRequest((url) => {
        setPasted(url ?? "");
        setOpened(true);
      }),
    [],
  );
  useEffect(
    () =>
      api?.onChanged?.(({ key }) => {
        if (key === chatId || key === projectOfKey(chatId)) setRevision((value) => value + 1);
      }),
    [api, chatId],
  );
  useEffect(() => {
    if (typeof api?.list !== "function") return;
    let live = true;
    void api
      .list({ chatId })
      .then((listing) => {
        if (live) setCount(listing.documents.length + listing.inherited.length);
        return null;
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [api, chatId, revision]);
  const shown = opened || (count ?? 0) > 0;
  useEffect(() => {
    if (wasOpened.current && !shown && document.activeElement === trigger.current) onClosed();
    wasOpened.current = opened;
  }, [opened, shown, onClosed]);
  return (
    <>
      <DocumentsOffer chatId={chatId} readOnly={readOnly} />
      <AnimatePresence initial={false}>
        {shown && (
          <PillSlot key="documents-track" slot="documents-track">
            <Tooltip label="Documents the agent should know about" align="end">
              <StatusPill
                ref={trigger}
                aria-haspopup="dialog"
                aria-expanded={opened}
                aria-controls={opened ? panelId : undefined}
                aria-label={`Documents, ${count ?? 0} attached`}
                onClick={() => {
                  setPasted("");
                  setOpened((value) => !value);
                }}
                icon={File02Icon}
                label="Documents"
                count={count ?? 0}
              />
            </Tooltip>
          </PillSlot>
        )}
      </AnimatePresence>
      {createPortal(
        <AnimatePresence>
          {opened && (
            <motion.div
              key="documents"
              initial={reduced ? false : { opacity: 0, y: 6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: 6, scale: 0.98 }}
              transition={{ duration: DURATION.base, ease: EASE_OUT }}
              ref={panel}
              id={panelId}
              role="dialog"
              aria-label="Documents"
              aria-modal="false"
              tabIndex={-1}
              data-popover-host
              data-slot="documents-popover"
              style={bounds}
              className="fixed z-50 flex flex-col overflow-hidden rounded-card bg-surface text-ink shadow-raised focus:outline-none"
            >
              <header className="shrink-0 px-4 pt-3 pb-1">
                <SectionLabel as="h2">Documents</SectionLabel>
              </header>
              <ScrollArea className="min-h-0 flex-1 px-3 pb-3">
                <DocumentsList api={api} target={{ chatId }} readOnly={readOnly} initialUrl={pasted} onCount={setCount} />
              </ScrollArea>
            </motion.div>
          )}
        </AnimatePresence>,
        dockLayer(),
      )}
    </>
  );
}
