import { onFleetInvitation } from "../../lib/fleet-invitation";
import { useComputers } from "../../lib/computers";
import { routeName } from "@milagre/shared/computer-map";
import { useEffect, useMemo, useState } from "react";
import { ComputerIcon, SmartphoneIcon } from "@hugeicons/core-free-icons";
import { useFleet } from "@milagre/shared/use-fleet";
import { fleetQr } from "@milagre/shared/fleet-qr";
import type { FleetCommand, FleetMember } from "@milagre/shared/fleet";
import { Group } from "./SettingsGroup";
import { Icon, SECONDARY_BUTTON } from "./settings-parts";
import { SettingCheckbox } from "../primitives/Checkbox";
import { updateSettings } from "../../lib/settings";
const command = (input: FleetCommand) => window.milagre.fleetCommand(input);
async function connect(member: FleetMember) {
  await window.milagre.fleetConnect(member.id);
  updateSettings({ otherComputers: true });
}
export function FleetSettings() {
  const { computers } = useComputers();
  function routeFor(member: FleetMember) {
    const host = computers.find((c) => c.hostId === member.host?.hostId);
    return host?.state === "online" ? routeName(host.route, host) : "";
  }
  const ui = useFleet({ command, connect });
  useEffect(() => onFleetInvitation(ui.setLink), [ui.setLink]);
  const [projects, setProjects] = useState<{ path: string; name: string }[]>([]);
  const [pairs, setPairs] = useState<{ key: string; name: string | null }[]>([]);
  const [reviewKeys, setReviewKeys] = useState<string[]>([]);
  const myId = ui.me?.id;
  useEffect(() => {
    if (myId) {
      void window.milagre
        .listProjects()
        .then(setProjects)
        .catch(() => {});
      void window.milagre
        .listDevices()
        .then(setPairs)
        .catch(() => {});
    }
  }, [myId]);
  const map = ui.map;
  const inviteLink = ui.invitation?.link;
  const qr = useMemo(() => (inviteLink ? fleetQr(inviteLink) : null), [inviteLink]);
  return (
    <Group>
      <div className="grid gap-3 p-3 text-12 text-ink">
        {ui.me && (
          <div className="rounded-card bg-canvas p-3">
            <div className="mb-3 flex items-center justify-between">
              <span className="font-medium">Fleet connections</span>
              {ui.me.role !== "member" && (
                <button className={SECONDARY_BUTTON} disabled={ui.busy} onClick={ui.invite}>
                  + Add device
                </button>
              )}
            </div>
            <p className="mb-3 text-ink-2">This computer shares all its Projects with your Fleet. Choose which in Settings › Fleet.</p>
            <div className="relative" style={{ height: map.rows * 56 }}>
              <svg aria-hidden className="absolute inset-0 size-full" viewBox={`0 0 100 ${map.rows * 56}`} preserveAspectRatio="none">
                {map.lines.map(({ from, to, highlight, dashed }) => (
                  <path
                    key={from.member.id + to.member.id}
                    d={
                      from.side === 0
                        ? `M30 ${from.row * 56 + 24} C48 ${from.row * 56 + 24} 52 ${to.row * 56 + 24} 64 ${to.row * 56 + 24}`
                        : `M90 ${from.row * 56 + 24} Q109 ${(from.row + to.row) * 28 + 24} 90 ${to.row * 56 + 24}`
                    }
                    stroke={from.member.pending ? "var(--orange)" : highlight ? "var(--ink-3)" : "var(--line-strong)"}
                    fill="none"
                    strokeDasharray={dashed ? "4 3" : undefined}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </svg>
              {map.nodes.map(({ member, side, row, label }) => (
                <button
                  key={member.id}
                  onClick={() => ui.select(member.id)}
                  aria-pressed={member.id === ui.selected}
                  style={{
                    left: side ? "63%" : "1%",
                    top: row * 56,
                    width: "29%",
                  }}
                  className={`absolute ${member.pending ? "border border-dashed border-orange" : ""} flex h-12 min-w-0 items-center gap-2 rounded-card bg-surface px-2 text-left shadow-card ${ui.selected === member.id ? "ring-1 ring-ink" : ""}`}
                >
                  <Icon icon={side ? ComputerIcon : SmartphoneIcon} size={16} />
                  <span className="grid min-w-0">
                    <b className="truncate font-medium">{member.name}</b>
                    <span className="truncate text-11 text-ink-3">{member.id === ui.me?.id ? "This computer" : routeFor(member) || label}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
        {ui.needsLink && (
          <input
            aria-label="Fleet invitation"
            placeholder="Paste Fleet invitation"
            className="rounded-control border border-line-strong bg-field p-2"
            value={ui.link}
            onChange={(e) => ui.setLink(e.target.value)}
          />
        )}
        {qr && ui.invitation && (
          <div className="grid justify-items-start gap-2">
            <svg aria-label="Fleet invitation QR code" width="144" height="144" viewBox={`0 0 ${qr.size} ${qr.size}`}>
              <rect width="100%" height="100%" fill="white" />
              <path d={qr.path} fill="black" />
            </svg>
            <span>Scan within 10 minutes.</span>
            <button className={SECONDARY_BUTTON} onClick={() => void ui.perform(() => navigator.clipboard.writeText(ui.invitation!.link))}>
              Copy invitation
            </button>
          </div>
        )}
        {ui.sections.map((s) => (
          <section key={s.title} className="grid gap-1.5">
            <h3 className="font-medium">{s.title}</h3>
            {s.detail && <p className="text-ink-2">{s.detail}</p>}
            <div className="flex flex-wrap gap-2">
              {s.actions.map((a) => (
                <button disabled={ui.busy} aria-pressed={a.selected} className={SECONDARY_BUTTON} key={a.label} onClick={a.run}>
                  {a.selected ? "✓ " : ""}
                  {a.label}
                </button>
              ))}
            </div>
          </section>
        ))}
        {ui.me && (
          <section className="grid gap-1.5">
            <h3 className="font-medium">Shared with your Fleet</h3>
            <p className="text-ink-2">All Projects are shared, including new ones. Untick a Project to keep it on this computer only.</p>
            {!projects.length && <p className="text-ink-3">Open a Project on this computer to share it.</p>}
            {projects.map((p) => (
              <label className="flex items-center gap-2" key={p.path}>
                <SettingCheckbox
                  label={p.name}
                  checked={!ui.state!.excluded.includes(p.path)}
                  onChange={(on) =>
                    ui.run({
                      op: "exclude",
                      excluded: on ? ui.state!.excluded.filter((path) => path !== p.path) : [...ui.state!.excluded, p.path],
                    })
                  }
                />
                {p.name}
              </label>
            ))}
          </section>
        )}
        {ui.me && pairs.some((p) => ui.members.some((m) => m.key === p.key) && !ui.state?.migrated.includes(p.key)) && (
          <section className="grid gap-2">
            <h3 className="font-medium">Review existing pairings</h3>
            <p className="text-ink-2">Selected devices will use their Fleet permissions on this computer.</p>
            {pairs
              .filter((p) => ui.members.some((m) => m.key === p.key) && !ui.state?.migrated.includes(p.key))
              .map((p) => (
                <label key={p.key} className="flex items-center gap-2">
                  <SettingCheckbox
                    label={p.name ?? "Paired device"}
                    checked={reviewKeys.includes(p.key)}
                    onChange={(on) => setReviewKeys(on ? [...reviewKeys, p.key] : reviewKeys.filter((k) => k !== p.key))}
                  />
                  {p.name ?? "Paired device"}
                </label>
              ))}
            <button className={SECONDARY_BUTTON} disabled={ui.busy || !reviewKeys.length} onClick={() => ui.run({ op: "migrate", keys: reviewKeys })}>
              Use Fleet access for selected devices
            </button>
          </section>
        )}
        {ui.error && (
          <p role="alert" className="text-red-ink">
            {ui.error}
          </p>
        )}
      </div>
    </Group>
  );
}
