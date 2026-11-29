import { createPortal } from "react-dom";
import { Alert02Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { PASSWORD_WARNING } from "@milagre/shared/browser-sign-ins";
import { Button, IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { removePasswordWarning, usePasswordWarning } from "../../lib/browser-login-offers";
import { browserWebview } from "../../lib/browser-webviews";
import { useAnchorRect } from "./SaveLoginCard";

const CARD_WIDTH = 308;

export function PasswordWarningCard({ tabId, anchor }: { tabId: string; anchor: HTMLElement | null }) {
  const warning = usePasswordWarning(tabId);
  const rect = useAnchorRect(anchor, Boolean(warning));
  if (!warning || !rect) return null;
  const dismiss = () => removePasswordWarning(tabId);
  const reload = () => {
    removePasswordWarning(tabId);
    browserWebview(tabId)?.reload();
  };
  return createPortal(
    <div
      role="alertdialog"
      aria-label={PASSWORD_WARNING.title}
      data-password-warning
      style={{ top: rect.top, right: rect.right, width: CARD_WIDTH }}
      className="fixed z-[60] flex flex-col gap-3 rounded-card bg-surface p-4 shadow-raised"
    >
      <div className="flex items-center gap-2">
        <Icon icon={Alert02Icon} size={16} className="shrink-0 text-orange-ink" />
        <h2 className="min-w-0 flex-1 truncate text-15 font-semibold text-ink">{PASSWORD_WARNING.title}</h2>
        <IconButton label={PASSWORD_WARNING.dismiss} icon={Cancel01Icon} size={24} onClick={dismiss} />
      </div>
      <p className="text-13 text-ink-2">{PASSWORD_WARNING.body(warning.standing)}</p>
      <div className="flex items-center justify-end gap-2">
        <Button variant={warning.standing ? "primary" : "secondary"} size={28} onClick={dismiss}>
          {PASSWORD_WARNING.dismiss}
        </Button>
        {!warning.standing && (
          <Button size={28} data-password-warning-reload onClick={reload}>
            {PASSWORD_WARNING.reload}
          </Button>
        )}
      </div>
    </div>,
    document.body,
  );
}
