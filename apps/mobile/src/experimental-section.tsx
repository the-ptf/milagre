import { FLEET_SETTING_DESCRIPTION } from "@milagre/shared/fleet";
import { useFleetSetting } from "./fleet-setting";
import { REVIEW_AGENT_DESCRIPTION } from "@milagre/shared/pr-review";
import { useReviewAgent } from "./review-agent";
import { useState } from "react";
import { Text, View } from "react-native";
import { space } from "./design-tokens";
import { useSession } from "./session";
import { Toggle, useStyles } from "./ui";
import { useTheme } from "./theme";
import { WORKSPACE_TABS_DESCRIPTION, WORKSPACE_TABS_LABEL } from "@milagre/shared/workspace-tabs";
import { useWorkspaceTabs } from "./workspace-tabs-store";
import { OrchestratorChurchRow } from "./orchestrator-church-row";

export function ExperimentalSection() {
  const [fleet, setFleet] = useFleetSetting();
  const [fleetError, setFleetError] = useState("");
  const styles = useStyles();
  const { colors } = useTheme();
  const [workspaceTabs, setWorkspaceTabs] = useWorkspaceTabs();
  const session = useSession();
  const reviewAgent = useReviewAgent(session.client);
  return (
    <View style={{ gap: space.md }}>
      <View style={[styles.card, { gap: space.xs }]}>
        <Toggle
          title="Fleet"
          selected={fleet}
          onPress={() => {
            setFleetError("");
            setFleet(!fleet).catch(() => setFleetError("Milagre couldn't save this on the phone, so it may change back after a restart. Try again."));
          }}
        />
        <Text style={styles.caption}>{FLEET_SETTING_DESCRIPTION}</Text>
        {!!fleetError && <Text style={[styles.caption, { color: colors.redInk }]}>{fleetError}</Text>}
      </View>
      <OrchestratorChurchRow />
      <View style={[styles.card, { gap: space.xs }]}>
        <Toggle title={WORKSPACE_TABS_LABEL} selected={workspaceTabs} onPress={() => setWorkspaceTabs(!workspaceTabs)} />
        <Text style={styles.caption}>{WORKSPACE_TABS_DESCRIPTION}</Text>
      </View>
      {reviewAgent.enabled !== null && (
        <View style={[styles.card, { gap: space.xs }]}>
          <Toggle
            title="Review agent"
            selected={reviewAgent.enabled}
            disabled={reviewAgent.saving}
            onPress={() => void reviewAgent.save(!reviewAgent.enabled)}
          />
          <Text style={styles.caption}>{REVIEW_AGENT_DESCRIPTION}</Text>
          {!!reviewAgent.error && <Text style={[styles.caption, { color: colors.redInk }]}>{reviewAgent.error}</Text>}
        </View>
      )}
    </View>
  );
}
