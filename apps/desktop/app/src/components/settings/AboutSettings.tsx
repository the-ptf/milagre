import { PRIVACY_URL, SUPPORT_URL } from "@milagre/shared/site-links";
import { SettingCheckbox } from "../primitives/Checkbox";
import { ipcErrorMessage } from "@milagre/shared/result";
import { useEffect, useState } from "react";
import type { MilagreBridge, ReleaseChannel, UpdateState } from "../../electron";
import { Select } from "../primitives/Select";
import { buttonClass } from "../primitives/Button";
import { Group, Row } from "./SettingsGroup";
import { AUTO_UPDATE_HINT, AUTO_UPDATE_TITLE } from "@milagre/shared/auto-update";
import { installNote, updateDescription } from "@milagre/shared/app-update";

/**
 * Auto update, kept by the host it reaches: this Mac's (Settings › About, then the update state carries it too) or a
 * paired computer's (its Computer page). Hidden until the host answers; an older one never does.
 */
export function AutoUpdateRow({ bridge }: { bridge: Pick<MilagreBridge, "readAutoUpdate" | "saveAutoUpdate" | "onAutoUpdate"> }) {
  const [autoUpdate, setAutoUpdate] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    bridge.readAutoUpdate().then(
      (value) => live && setAutoUpdate(value?.autoUpdate === true),
      () => live && setAutoUpdate(null),
    );
    // Another device can change it meanwhile.
    const off = bridge.onAutoUpdate((value) => setAutoUpdate(value?.autoUpdate === true));
    return () => {
      live = false;
      off();
    };
  }, [bridge]);
  if (autoUpdate === null) return null;
  const change = async (next: boolean) => {
    setError("");
    setAutoUpdate(next);
    try {
      setAutoUpdate((await bridge.saveAutoUpdate(next)).autoUpdate);
    } catch (cause) {
      setAutoUpdate(!next);
      setError(ipcErrorMessage(cause));
    }
  };
  return (
    <Row label={AUTO_UPDATE_TITLE} description={error || AUTO_UPDATE_HINT}>
      <SettingCheckbox label={AUTO_UPDATE_TITLE} checked={autoUpdate} onChange={(next) => void change(next)} />
    </Row>
  );
}

export function AboutSettings({ update }: { update: UpdateState | null }) {
  const [version, setVersion] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [installError, setInstallError] = useState("");
  const [channel, setChannel] = useState<ReleaseChannel | null>(null);
  useEffect(() => {
    void window.milagre.getAppVersion().then(setVersion);
    void window.milagre.getReleaseChannel().then(setChannel);
  }, []);
  const ready = update?.status === "downloaded";
  const installing = restarting || update?.status === "installing";
  const install = async () => {
    setRestarting(true);
    setInstallError("");
    try {
      await window.milagre.installUpdate();
    } catch {
      setInstallError("Could not restart Milagre. Try again.");
    } finally {
      setRestarting(false);
    }
  };
  const electron = navigator.userAgent.match(/Electron\/([\d.]+)/)?.[1];
  const chrome = navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1];
  return (
    <Group title="Milagre">
      <Row label="Version">
        <span className="tabular-nums">{version ?? "…"}</span>
      </Row>
      <Row
        label="Release channel"
        description={
          channel === "beta"
            ? "Beta gets a build most days main changes. Switch back to Stable any time; you keep the version you have until the next stable release."
            : "Stable gets releases after they have run on Beta."
        }
      >
        <Select<ReleaseChannel>
          label="Release channel"
          value={channel ?? "stable"}
          onChange={(next) => {
            setChannel(next);
            void window.milagre.setReleaseChannel(next);
          }}
          options={[
            { value: "stable", label: "Stable" },
            { value: "beta", label: "Beta" },
          ]}
        />
      </Row>
      <Row
        label={ready ? <UpdateLabel /> : "Updates"}
        description={installError || [updateDescription(update), update && installNote(update)].filter(Boolean).join(" ")}
      >
        <button
          type="button"
          data-about-update={ready ? "install" : "check"}
          disabled={installing || update?.status === "checking" || update?.status === "downloading" || update?.status === "unavailable"}
          onClick={() => void (ready ? install() : window.milagre.checkForUpdates())}
          className={buttonClass({ variant: ready ? "primary" : "secondary", size: 28 })}
        >
          {installing ? "Restarting…" : ready ? "Install & restart" : "Check for updates"}
        </button>
      </Row>
      <AutoUpdateRow bridge={window.milagre} />
      {electron && (
        <Row label="Runtime">
          <span className="tabular-nums">
            Electron {electron} · Chromium {chrome}
          </span>
        </Row>
      )}
      <Row label="License">MIT</Row>
      {[
        { label: "Privacy policy", url: PRIVACY_URL },
        { label: "Support", url: SUPPORT_URL },
      ].map(({ label, url }) => (
        <Row key={url} label={label}>
          <a href={url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
            {url.replace("https://", "")}
          </a>
        </Row>
      ))}
    </Group>
  );
}

function UpdateLabel() {
  return (
    <span className="inline-flex items-center gap-2">
      Update available
      <span aria-hidden="true" className="size-1.5 rounded-full bg-accent" />
    </span>
  );
}
