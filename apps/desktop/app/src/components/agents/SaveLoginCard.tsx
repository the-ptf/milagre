import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Cancel01Icon, KeyRoundIcon } from "@hugeicons/core-free-icons";
import { projectOfKey } from "@milagre/shared/agent-runs";
import { SAVE_LOGIN } from "@milagre/shared/browser-sign-ins";
import { ipcErrorMessage } from "@milagre/shared/result";
import { loginHost } from "@milagre/shared/secrets";
import { Button, IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { Select } from "../primitives/Select";
import { removeLoginOffer, setLoginOfferOpen, useLoginOffer, type LoginOffer } from "../../lib/browser-login-offers";
import { isRemoteKey } from "../../lib/computer-bridge";
import { showToast } from "../../lib/toast";

const CARD_WIDTH = 308;
const DOTS = "••••••••••••••";

type Scope = "all" | "project";

export function SaveLoginKey({ tabId }: { tabId: string }) {
  const offer = useLoginOffer(tabId);
  if (!offer) return null;
  return (
    <div className="absolute inset-y-0 right-0.5 flex items-center">
      <IconButton
        label={SAVE_LOGIN.reopen}
        icon={KeyRoundIcon}
        size={24}
        side="bottom"
        aria-pressed={offer.open}
        data-save-login-key
        onClick={() => setLoginOfferOpen(tabId, !offer.open)}
      />
    </div>
  );
}

export function SaveLoginCard({ chatKey, tabId, anchor }: { chatKey: string; tabId: string; anchor: HTMLElement | null }) {
  const offer = useLoginOffer(tabId);
  const rect = useAnchorRect(anchor, Boolean(offer?.open));
  if (!offer?.open || !rect) return null;
  return createPortal(<Card chatKey={chatKey} tabId={tabId} offer={offer} rect={rect} />, document.body);
}

export function useAnchorRect(anchor: HTMLElement | null, active: boolean) {
  const [rect, setRect] = useState<{ top: number; right: number } | null>(null);
  useLayoutEffect(() => {
    if (!anchor || !active) return;
    let frame = 0;
    const measure = () => {
      const box = anchor.getBoundingClientRect();
      const top = Math.round(box.bottom + 6);
      const right = Math.round(window.innerWidth - box.right + 8);
      setRect((last) => (last && last.top === top && last.right === right ? last : { top, right }));
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [anchor, active]);
  return rect;
}

function Card({ chatKey, tabId, offer, rect }: { chatKey: string; tabId: string; offer: LoginOffer; rect: { top: number; right: number } }) {
  const host = loginHost(offer.origin);
  const projectPath = isRemoteKey(chatKey) ? null : projectOfKey(chatKey);
  const [scope, setScope] = useState<Scope>("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const bridge = window.milagreBrowserPanel;
  const hide = () => setLoginOfferOpen(tabId, false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      hide();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- hide only closes over tabId
  }, [tabId]);
  async function run(action: () => Promise<unknown> | undefined, done?: (result: unknown) => void) {
    setBusy(true);
    setError("");
    try {
      const result = await action();
      removeLoginOffer(tabId);
      done?.(result);
    } catch (failure) {
      setError(ipcErrorMessage(failure));
      setBusy(false);
    }
  }
  const save = () =>
    run(
      () => bridge?.saveLogin?.(offer.token, scope === "project" && projectPath ? { projectPath } : undefined),
      (result) => showToast(SAVE_LOGIN.saved(host, Boolean((result as { replaced?: boolean } | undefined)?.replaced))),
    );
  return (
    <div
      role="dialog"
      aria-label={SAVE_LOGIN.title(host, offer.update)}
      data-save-login
      data-popover-host
      style={{ top: rect.top, right: rect.right, width: CARD_WIDTH }}
      className="fixed z-[60] flex flex-col gap-3 rounded-card bg-surface p-4 shadow-raised"
    >
      <div className="flex items-center gap-2">
        <Icon icon={KeyRoundIcon} size={16} className="shrink-0 text-ink" />
        <h2 className="min-w-0 flex-1 truncate text-15 font-semibold text-ink">{SAVE_LOGIN.title(host, offer.update)}</h2>
        <IconButton label={SAVE_LOGIN.dismiss} icon={Cancel01Icon} size={24} data-save-login-dismiss onClick={hide} />
      </div>
      <div className="flex flex-col gap-1.5 rounded-control bg-page p-2.5">
        <FieldRow label={SAVE_LOGIN.username} value={offer.username || SAVE_LOGIN.noUsername} muted={!offer.username} />
        <FieldRow label={SAVE_LOGIN.password} value={DOTS} />
      </div>
      {!offer.update && (
        <div className="flex h-7 items-center justify-between gap-2">
          <span className="text-12 text-ink-2">{SAVE_LOGIN.scope}</span>
          <Select<Scope>
            label={SAVE_LOGIN.scope}
            value={scope}
            compact
            width={160}
            onChange={setScope}
            options={[{ value: "all", label: SAVE_LOGIN.allProjects }, ...(projectPath ? [{ value: "project" as const, label: SAVE_LOGIN.thisProject }] : [])]}
          />
        </div>
      )}
      <p className="text-11 text-ink-3">{SAVE_LOGIN.note(host)}</p>
      <InlineError size={12}>{error}</InlineError>
      <div className="flex items-center gap-2">
        <Button
          variant="quiet"
          size={28}
          data-save-login-never
          disabled={busy}
          onClick={() => void run(() => bridge?.neverSaveLogin?.(offer.token))}
          className="mr-auto px-0 hover:bg-transparent"
        >
          {SAVE_LOGIN.never}
        </Button>
        <Button variant="secondary" size={28} data-save-login-not-now disabled={busy} onClick={() => void run(() => bridge?.dismissLogin?.(offer.token))}>
          {SAVE_LOGIN.notNow}
        </Button>
        <Button size={28} data-save-login-save disabled={busy} onClick={() => void save()}>
          {offer.update ? SAVE_LOGIN.update : SAVE_LOGIN.save}
        </Button>
      </div>
    </div>
  );
}

function FieldRow({ label, value, muted = false }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-12 text-ink-3">{label}</span>
      <span className={`min-w-0 truncate text-13 ${muted ? "text-ink-3" : "text-ink"}`}>{value}</span>
    </div>
  );
}
