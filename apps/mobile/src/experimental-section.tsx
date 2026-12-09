import { FLEET_SETTING_DESCRIPTION } from "@milagre/shared/fleet";
import { useFleetSetting } from "./fleet-setting";
import { REVIEW_AGENT_DESCRIPTION } from "@milagre/shared/pr-review";
import { useReviewAgent } from "./review-agent";
import { Text, View } from "react-native";
import { space } from "./design-tokens";
import { useFloatingInbox, useFloatingInboxActivity } from "./floating-inbox-setting";
import { useSession } from "./session";
import { Toggle, useStyles } from "./ui";
import { useTheme } from "./theme";
import { WORKSPACE_TABS_DESCRIPTION, WORKSPACE_TABS_LABEL } from "@milagre/shared/workspace-tabs";
import { useWorkspaceTabs } from "./workspace-tabs-store";
import { OrchestratorChurchRow } from "./orchestrator-church-row";

export function ExperimentalSection() {
  const [fleet, setFleet] = useFleetSetting();
  const styles = useStyles();
  const { colors } = useTheme();
  const [floatingInbox, setFloatingInbox] = useFloatingInbox();
  const [inboxActivity, setInboxActivity] = useFloatingInboxActivity();
  const [workspaceTabs, setWorkspaceTabs] = useWorkspaceTabs();
  const session = useSession();
  const reviewAgent = useReviewAgent(session.client);
  return (
    <View style={{ gap: space.md }}>
      <View style={[styles.card, { gap: space.xs }]}>
        <Toggle title="Fleet" selected={fleet} onPress={() => setFleet(!fleet)} />
        <Text style={styles.caption}>{FLEET_SETTING_DESCRIPTION}</Text>
      </View>
      <OrchestratorChurchRow />
      <View style={[styles.card, { gap: space.xs }]}>
        <Toggle title="Floating inbox" selected={floatingInbox} onPress={() => setFloatingInbox(!floatingInbox)} />
        <Text style={styles.caption}>
          A movable inbox button in the Chat. Tap to answer questions or approve requests. Flick it toward the left or right edge to tuck it away.
        </Text>
        {floatingInbox && (
          <View style={{ marginLeft: 16, gap: 4 }}>
            <Toggle title="Show Chat activity" selected={inboxActivity} onPress={() => setInboxActivity(!inboxActivity)} />
            <Text style={styles.caption}>Include working Chats with a progress summary and finished updates. Off: only questions and permission requests.</Text>
          </View>
        )}
      </View>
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
