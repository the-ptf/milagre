import { useEffect, useState } from "react";
import { DashboardSpeed02Icon, SecurityWarningIcon } from "@hugeicons/core-free-icons";
import { switchOrder } from "@milagre/shared/account-list";
import type { AccountsSnapshot } from "@milagre/shared/model";
import { ipcErrorMessage } from "@milagre/shared/result";
import { bridgeFor } from "../../lib/computer-bridge";
import { DetailHeader, DetailRow } from "../accounts/account-parts";
import { Button } from "../primitives/Button";
import { Checkbox, SettingCheckbox } from "../primitives/Checkbox";
import { Dialog } from "../primitives/Dialog";
import { Icon } from "../primitives/Icon";
import { ProviderLogo } from "../ProviderLogo";

export function useLimitSettings(computerId: string) {
  const bridge = bridgeFor(computerId);
  const [autoSwitch, setAutoSwitch] = useState<boolean | null>(null);
  const [resumeAtReset, setResumeAtReset] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let live = true;
    void Promise.resolve()
      .then(() => bridge.readLimitAutoSwitch())
      .then(
        (value) => live && setAutoSwitch(value?.autoSwitch === true),
        () => live && setAutoSwitch(false),
      );
    void Promise.resolve()
      .then(() => bridge.readLimitResumeAtReset())
      .then(
        (value) => live && typeof value?.resumeAtReset === "boolean" && setResumeAtReset(value.resumeAtReset),
        () => {},
      );
    return () => {
      live = false;
    };
  }, [bridge]);
  async function save(run: () => Promise<void>) {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await run();
    } catch (failure) {
      setError(`Could not save: ${ipcErrorMessage(failure)}`);
    } finally {
      setSaving(false);
    }
  }
  return {
    autoSwitch,
    resumeAtReset,
    error,
    saving,
    saveAutoSwitch: (next: boolean) => save(async () => setAutoSwitch((await bridge.saveLimitAutoSwitch(next)).autoSwitch)),
    saveResumeAtReset: (next: boolean) => save(async () => setResumeAtReset((await bridge.saveLimitResumeAtReset(next)).resumeAtReset)),
  };
}

function BanRiskDialog({ onConfirm, onClose }: { onConfirm: () => void; onClose: () => void }) {
  const [understood, setUnderstood] = useState(false);
  return (
    <Dialog
      role="alertdialog"
      width={480}
      data-ban-risk
      title={
        <span className="flex items-center gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-red-tint text-red-ink">
            <Icon icon={SecurityWarningIcon} size={16} />
          </span>
          Switch accounts automatically?
        </span>
      }
      description="When a Chat hits its plan's limit, Milagre moves the Project to your next signed-in account and keeps going."
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep it off
          </Button>
          <Button variant="danger" disabled={!understood} onClick={onConfirm}>
            Turn on anyway
          </Button>
        </>
      }
    >
      <div className="mt-4 grid gap-3">
        <div role="alert" className="grid gap-1 rounded-control bg-red-tint p-3">
          <p className="text-13 font-medium text-red-ink">This can get your accounts suspended or banned</p>
          <p className="text-12 text-ink-2">
            Anthropic and OpenAI don't allow using several accounts to get around usage limits. If they detect it, they can suspend or ban every account
            involved. Milagre can't prevent that.
          </p>
        </div>
        <p className="text-12 text-ink-3">
          Safer: <span className="font-medium text-ink">Continue when the limit resets</span> waits for the same account.
        </p>
        <label className="flex items-center gap-2 text-13 text-ink">
          <Checkbox checked={understood} onCheckedChange={setUnderstood} />I understand the risk to these accounts
        </label>
      </div>
    </Dialog>
  );
}

export function UsageLimitsDetail({ limits, snapshot }: { limits: ReturnType<typeof useLimitSettings>; snapshot: AccountsSnapshot | null }) {
  const [confirming, setConfirming] = useState(false);
  const providers = switchOrder(snapshot);
  return (
    <section aria-label="Usage limits" data-usage-limits className="min-w-0">
      <DetailHeader
        icon={
          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-card bg-field text-ink-2">
            <Icon icon={DashboardSpeed02Icon} size={18} />
          </span>
        }
        title="Usage limits"
        status={<span className="text-12 text-ink-3">What a Chat does when its plan's limit is reached</span>}
      />
      {limits.resumeAtReset !== null && (
        <DetailRow
          label="Continue when the limit resets"
          description="When no other account can take over, continue the Chat at the reset time, up to a day later."
        >
          <div className="flex justify-end">
            <SettingCheckbox
              label="Continue when the limit resets"
              checked={limits.resumeAtReset}
              disabled={limits.saving}
              onChange={(next) => void limits.saveResumeAtReset(next)}
            />
          </div>
        </DetailRow>
      )}
      {limits.autoSwitch !== null && (
        <DetailRow
          label="Switch accounts at usage limits"
          description="Move the Project to the next signed-in account and keep going. Providers may suspend accounts that do this."
        >
          <div className="flex justify-end">
            <SettingCheckbox
              label="Switch accounts at usage limits"
              checked={limits.autoSwitch}
              disabled={limits.saving}
              onChange={(next) => (next ? setConfirming(true) : void limits.saveAutoSwitch(false))}
            />
          </div>
        </DetailRow>
      )}
      {limits.autoSwitch && (
        <DetailRow
          label="Switch order"
          description={
            providers.length
              ? "Each provider moves to its next signed-in account, in list order. A limited one is skipped until it resets."
              : "Nothing to switch to yet: sign in to a second account of the same provider."
          }
          stacked={providers.length > 0}
        >
          {providers.length > 0 && (
            <ul className="grid gap-1.5">
              {providers.map(({ provider, names }) => (
                <li key={provider} className="flex flex-wrap items-center gap-x-1.5 text-13 text-ink">
                  <ProviderLogo provider={provider} size={14} />
                  {names.join(" → ")}
                </li>
              ))}
            </ul>
          )}
        </DetailRow>
      )}
      {limits.error && (
        <p role="alert" className="px-6 py-3 text-12 text-red-ink">
          {limits.error}
        </p>
      )}
      {confirming && (
        <BanRiskDialog
          onClose={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void limits.saveAutoSwitch(true);
          }}
        />
      )}
    </section>
  );
}
