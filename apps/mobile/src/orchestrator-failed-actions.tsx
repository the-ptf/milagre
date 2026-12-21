import type { OrchestratorStore } from "./orchestrator-store";
import { PillButton } from "./ui";

export function FailedTaskActions({
  id,
  store,
  busy,
  act,
}: {
  id: string;
  store: Pick<OrchestratorStore, "act">;
  busy: boolean;
  act: (run: () => Promise<unknown>) => void;
}) {
  return (
    <>
      <PillButton
        title="Re-route"
        size="small"
        variant="secondary"
        disabled={busy}
        onPress={() => act(() => store.act("orchestrator:task:reroute", [id, {}]))}
      />
      <PillButton title="Dismiss" size="small" variant="plain" disabled={busy} onPress={() => act(() => store.act("orchestrator:task:dismiss", [id]))} />
    </>
  );
}
