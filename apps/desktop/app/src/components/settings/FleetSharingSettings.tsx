import { useEffect, useState } from "react";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import { ipcErrorMessage } from "@milagre/shared/result";
import type { FleetSnapshot, FleetState } from "@milagre/shared/fleet";
import { bridgeFor } from "../../lib/computer-bridge";
import { runFleet } from "../../lib/fleet-store";
import { Button } from "../primitives/Button";
import { SettingCheckbox } from "../primitives/Checkbox";
import { InlineError } from "../primitives/InlineError";
import { Group, Row } from "./SettingsGroup";

const local = () => bridgeFor(LOCAL_COMPUTER);

export function FleetSharingSettings({ state, snapshot }: { state: FleetState; snapshot: FleetSnapshot }) {
  const [projects, setProjects] = useState<{ path: string; name: string }[]>([]);
  const [pairs, setPairs] = useState<{ key: string; name: string | null }[]>([]);
  const [review, setReview] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void local()
      .listProjects()
      .then(setProjects)
      .catch(() => {});
    void local()
      .listDevices()
      .then(setPairs)
      .catch(() => {});
  }, []);
  const run = (command: Parameters<typeof runFleet>[0]) => {
    if (busy) return;
    setBusy(true);
    setError("");
    runFleet(command)
      .catch((cause) => setError(ipcErrorMessage(cause)))
      .finally(() => setBusy(false));
  };
  const reviewable = pairs.filter((pair) => snapshot.members.some((member) => member.key === pair.key) && !state.migrated.includes(pair.key));
  return (
    <>
      <Group title="Shared with your fleet" footer="All Projects are shared, including new ones. Untick a Project to keep it on this computer only.">
        {projects.length === 0 && <p className="px-4 py-3 text-12 text-ink-3">Open a Project on this computer to share it.</p>}
        {projects.map((project) => (
          <Row key={project.path} label={project.name}>
            <SettingCheckbox
              label={`Share ${project.name}`}
              checked={!state.excluded.includes(project.path)}
              disabled={busy}
              onChange={(on) =>
                run({ op: "exclude", excluded: on ? state.excluded.filter((path) => path !== project.path) : [...state.excluded, project.path] })
              }
            />
          </Row>
        ))}
      </Group>
      {reviewable.length > 0 && (
        <Group title="Review existing pairings" footer="Selected devices use their fleet access on this computer instead of their direct pairing.">
          {reviewable.map((pair) => (
            <Row key={pair.key} label={pair.name ?? "Paired device"}>
              <SettingCheckbox
                label={pair.name ?? "Paired device"}
                checked={review.includes(pair.key)}
                onChange={(on) => setReview(on ? [...review, pair.key] : review.filter((key) => key !== pair.key))}
              />
            </Row>
          ))}
          <div className="flex justify-end px-4 py-2">
            <Button variant="secondary" size={28} disabled={busy || !review.length} onClick={() => run({ op: "migrate", keys: review })}>
              Use fleet access
            </Button>
          </div>
        </Group>
      )}
      <InlineError size={12} className="mt-2 px-1">
        {error}
      </InlineError>
    </>
  );
}
