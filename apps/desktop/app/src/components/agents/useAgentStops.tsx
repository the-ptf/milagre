import { useCallback, useState } from "react";
import { StopIcon } from "@hugeicons/core-free-icons";
import { stopAgents, type AgentEntry } from "@milagre/shared/agents-pill";
import { ipcErrorMessage } from "@milagre/shared/result";
import { bridgeForKey } from "../../lib/computer-bridge";
import { Button, IconButton } from "../primitives/Button";
import { Dialog } from "../primitives/Dialog";
import { InlineError } from "../primitives/InlineError";
import Tooltip from "../primitives/Tooltip";
import { HOVER_ONLY } from "./SubagentDetail";

/** Stops Agents pill entries from the parent Chat `chatKey`, asking once when only the parent's whole turn can stop them. */
export function useAgentStops(chatKey: string | null | undefined) {
  const [ask, setAsk] = useState<((yes: boolean) => void) | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const stop = useCallback(
    async (entries: readonly AgentEntry[]) => {
      if (!chatKey) return;
      setBusy(true);
      setError("");
      try {
        await stopAgents(entries, {
          interrupt: (key) => bridgeForKey(key).interruptAgent(key),
          stopAdvisor: (id) => bridgeForKey(chatKey).stopAdvisor(chatKey, id),
          stopSubagent: (id, session) => bridgeForKey(chatKey).stopSubagent(chatKey, id, session),
          confirmSessionStop: () => new Promise<boolean>((resolve) => setAsk(() => resolve)),
        });
      } catch (failure) {
        setError(ipcErrorMessage(failure));
      } finally {
        setBusy(false);
      }
    },
    [chatKey],
  );
  const answer = (yes: boolean) => {
    ask?.(yes);
    setAsk(null);
  };
  const notices = (
    <>
      {error && <InlineError>{error}</InlineError>}
      {ask && (
        <Dialog
          title="Stop this Chat's work?"
          description="This provider cannot stop its subagents on their own. Stopping them also stops the Chat and its other running work."
          onClose={() => answer(false)}
          actions={
            <>
              <Button variant="secondary" onClick={() => answer(false)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={() => answer(true)}>
                Stop all work
              </Button>
            </>
          }
        />
      )}
    </>
  );
  return { stop, busy, notices };
}

export function RowStop({ title, disabled, onStop }: { title: string; disabled: boolean; onStop: () => void }) {
  return (
    <span className={HOVER_ONLY}>
      <Tooltip label="Stop">
        <IconButton label={`Stop ${title}`} icon={StopIcon} size={24} variant="danger-ghost" disabled={disabled} data-agent-stop onClick={onStop} />
      </Tooltip>
    </span>
  );
}
