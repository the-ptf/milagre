import { Text, View } from "react-native";
import { Stack, router } from "expo-router";
import { Notification01Icon } from "../../../icon-data";
import { notificationChimeLabel } from "@milagre/shared/notification-chimes";
import { useActivity } from "../../../live-activity";
import { useWidgets } from "../../../widgets";
import { usePush } from "../../../push";
import { useSession } from "../../../session";
import { Icon } from "../../../icons";
import { ErrorNotice, InlineError, ListRow, PillButton, PullDown, Toggle, useStyles } from "../../../ui";
import { SettingsScroll } from "../../../settings-find";
import { NotificationScheduleSetting } from "../../../notification-schedule-setting";
import { useTheme } from "../../../theme";
import { radius } from "../../../design-tokens";

export default function NotificationsScreen() {
  return (
    <>
      <Stack.Screen options={{ title: "Notifications" }} />
      <NotificationsView />
    </>
  );
}

/** Notification controls for the native Settings stack. */
export function NotificationsView() {
  const { colors } = useTheme();
  const styles = useStyles();
  const push = usePush();
  const activity = useActivity();
  const widgets = useWidgets();
  const session = useSession();
  const state = push.state;
  return (
    <SettingsScroll>
      <View style={[styles.card, { gap: 16 }]}>
        <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: radius.control,
              borderCurve: "continuous",
              backgroundColor: colors.field,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon icon={Notification01Icon} size={24} tone="ink" />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.subtitle}>Chat notifications</Text>
            <Text style={styles.muted}>{state?.enabled ? "On" : "Off"}</Text>
          </View>
        </View>
        <Text style={styles.text}>Know when an agent needs you or finishes a turn, even when Milagre is closed.</Text>
        <PillButton
          title={state?.enabled ? "Turn off notifications" : "Enable notifications"}
          secondary={state?.enabled}
          loading={push.busy}
          disabled={!state || push.busy || (!state.enabled && (!!push.unavailable || !session.hosts.length))}
          onPress={() => void (state?.enabled ? push.disable() : push.enable())}
        />
        {!push.unavailable && !session.hosts.length ? <Text style={styles.muted}>Pair a computer to receive its Chat notifications.</Text> : null}
      </View>
      <View style={styles.card}>
        <Toggle
          title="Notify when waiting"
          selected={state?.notifyWhenWaiting ?? true}
          disabled={!state || push.busy}
          onPress={() => void push.preferences({ notifyWhenWaiting: !state?.notifyWhenWaiting })}
        />
        <View style={styles.separator} />
        <Toggle
          title="Notify when finished"
          selected={state?.notifyOnCompletion ?? true}
          disabled={!state || push.busy}
          onPress={() => void push.preferences({ notifyOnCompletion: !state?.notifyOnCompletion })}
        />
      </View>
      <NotificationScheduleSetting />
      <View style={styles.card}>
        <ListRow title="Notification chime" onPress={() => router.push("/chime-sheet")} value={notificationChimeLabel(state?.chime)} />
      </View>
      <View style={styles.card}>
        <Toggle
          title="Live Activities"
          selected={activity.enabled}
          disabled={activity.busy || !activity.available || !session.hosts.length}
          onPress={() => void activity.toggle()}
        />
        <View style={styles.separator} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={[styles.text, { flex: 1 }]}>Show in Live Activities</Text>
          <PullDown
            label="Show in Live Activities"
            title="Show in Live Activities"
            sections={[
              {
                items: [
                  { id: "all", title: "Running agents and questions", checked: activity.mode === "all" },
                  { id: "questions", title: "Questions only", checked: activity.mode === "questions" },
                ],
              },
            ]}
            nativeTrigger={{
              title: activity.mode === "questions" ? "Questions only" : "Agents + questions",
              systemImage: "list.bullet",
              showIcon: false,
              disabled: activity.busy,
              maxWidth: 150,
            }}
            onSelect={(id) => {
              if (id === "all" || id === "questions") void activity.changeMode(id);
            }}
          >
            <Text style={styles.text}>{activity.mode === "questions" ? "Questions only" : "Running agents and questions"}</Text>
          </PullDown>
        </View>
        {!activity.available ? <Text style={styles.muted}>Live Activities are unavailable in this build or disabled in system settings.</Text> : null}
        <InlineError message={activity.error} />
      </View>
      {widgets.showsTitles ? (
        <View style={styles.card}>
          <Toggle title="Hide Chat titles in widgets" selected={widgets.hideTitles} onPress={() => void widgets.setHideTitles(!widgets.hideTitles)} />
          <Text style={styles.muted}>Home Screen and Lock Screen widgets show the Project and branch instead.</Text>
          <InlineError message={widgets.error} />
        </View>
      ) : null}
      {push.error ? <ErrorNotice message={push.error} /> : null}
      {state?.pending.length ? (
        <Text style={styles.muted}>
          Removal is pending for {state.pending.map((host) => host.name).join(", ")}. Milagre will retry when you open the app and the computer is online.
        </Text>
      ) : null}
    </SettingsScroll>
  );
}
