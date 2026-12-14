import { useEffect, useState } from "react";
import { ipcErrorMessage } from "@milagre/shared/result";
import { formatPairingCode } from "@milagre/shared/relay-crypto";
import { allowDetail, allowQuestion } from "../lib/pending-devices";
import { usePendingDevices } from "../lib/use-pending-devices";
import { Button } from "./primitives/Button";
import { Dialog } from "./primitives/Dialog";
import { InlineError } from "./primitives/InlineError";

const ARM_MS = 500;

export function DeviceAllowPrompt() {
  const { requests, answer: answerDevice } = usePendingDevices();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const request = requests[0];
  const [armedKey, setArmedKey] = useState<string | null>(null);
  const requestKey = request?.key;
  useEffect(() => {
    if (!requestKey) return;
    const timer = setTimeout(() => setArmedKey(requestKey), ARM_MS);
    return () => clearTimeout(timer);
  }, [requestKey]);
  const armed = requestKey !== undefined && armedKey === requestKey;
  const error = failure && failure.key === request?.key ? failure.message : null;

  async function answer(allow: boolean) {
    if (!request || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await answerDevice(request.key, allow);
    } catch (cause) {
      setFailure({ key: request.key, message: ipcErrorMessage(cause) });
    } finally {
      setBusy(false);
    }
  }

  if (!request) return null;
  return (
    <Dialog
      data-computer-allow
      role="alertdialog"
      title={allowQuestion(request)}
      description={allowDetail(request)}
      onEscape={() => void answer(false)}
      dismissOnScrim={false}
      width={400}
      actions={
        <>
          <Button variant="ghost" disabled={busy || !armed} onClick={() => void answer(false)}>
            Deny
          </Button>
          <Button disabled={busy || !armed} onClick={() => void answer(true)}>
            Allow
          </Button>
        </>
      }
    >
      {request.code && (
        <p
          data-device-allow-code
          aria-label={`Code ${request.code.split("").join(" ")}`}
          className="mt-4 text-center font-mono text-26 tabular-nums tracking-widest text-ink"
        >
          {formatPairingCode(request.code)}
        </p>
      )}
      <InlineError size={12} className="mt-3">
        {error}
      </InlineError>
    </Dialog>
  );
}
