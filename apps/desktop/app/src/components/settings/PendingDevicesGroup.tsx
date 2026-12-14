import { useState } from "react";
import { LaptopIcon, SmartphoneIcon } from "@hugeicons/core-free-icons";
import { ipcErrorMessage } from "@milagre/shared/result";
import { formatPairingCode } from "@milagre/shared/relay-crypto";
import { allowQuestion } from "../../lib/pending-devices";
import { usePendingDevices } from "../../lib/use-pending-devices";
import { Group } from "./SettingsGroup";
import { Button } from "../primitives/Button";
import { InlineError } from "../primitives/InlineError";
import { Icon } from "./settings-parts";

/** Phones and computers waiting for Allow, each with the code its own screen shows. Hidden while none waits. */
export function PendingDevicesGroup() {
  const { requests, answer } = usePendingDevices();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!requests.length) return null;
  const respond = (key: string, allow: boolean) => {
    setBusy(key);
    setError(null);
    answer(key, allow)
      .catch((cause: unknown) => setError(ipcErrorMessage(cause)))
      .finally(() => setBusy(null));
  };
  return (
    <Group>
      {requests.map((request) => (
        <div key={request.key} data-device-pending={request.kind ?? "computer"} className="flex min-h-12 items-center gap-3 px-4 py-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-control bg-hover text-ink-2">
            <Icon icon={request.kind === "phone" ? SmartphoneIcon : LaptopIcon} size={15} />
          </span>
          <div className="grid min-w-0 flex-1 gap-0.5">
            <span className="truncate text-13 font-medium text-ink">{allowQuestion(request)}</span>
            <span className="text-12 text-ink-3">
              {request.code ? (
                <>
                  Allow it only if it shows <span className="font-mono tabular-nums text-ink-2">{formatPairingCode(request.code)}</span>
                </>
              ) : (
                "Waiting for approval"
              )}
            </span>
          </div>
          <span className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size={28} disabled={busy !== null} onClick={() => respond(request.key, false)}>
              Deny
            </Button>
            <Button size={28} disabled={busy !== null} data-device-pending-allow onClick={() => respond(request.key, true)}>
              Allow
            </Button>
          </span>
        </div>
      ))}
      <InlineError size={12} className="px-4 py-3">
        {error}
      </InlineError>
    </Group>
  );
}
