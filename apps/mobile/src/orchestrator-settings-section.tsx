import { Text, View } from "react-native";
import { router } from "expo-router";
import { space } from "./design-tokens";
import { ANGELO_PAGE_GROUPS, angeloPageRoute } from "./orchestrator-pages";
import { AngeloSettings, PAGES, WhileOn } from "./orchestrator-settings-pages";
import { Group, Row } from "./settings-list";
import { Toggle, useStyles } from "./ui";

/** Settings › Church › Angelo: the switch, then a row per page, dimmed while it's off. */
export function OrchestratorSettingsPage() {
  const styles = useStyles();
  return (
    <AngeloSettings>
      {(context) => {
        const on = context.settings.enabled;
        return (
          <>
            <View style={[styles.card, { gap: space.xs }]}>
              <Toggle title="Turn on Angelo" selected={on} onPress={() => context.save({ enabled: !on })} />
              <Text style={styles.caption}>
                One box for every Project: it picks the Project, role, model and account, then runs the work as a Subchat. Off keeps your tasks.
              </Text>
              {on ? null : <Text style={styles.caption}>Turn it on to change the settings below.</Text>}
            </View>
            <WhileOn on={on}>
              {ANGELO_PAGE_GROUPS.map((pages) => (
                <Group key={pages[0].id} inset={0}>
                  {pages
                    .filter(({ id }) => !PAGES[id].hidden?.(context))
                    .map(({ id, title }) => (
                      <Row key={id} title={title} value={PAGES[id].value?.(context)} onPress={() => router.push(`/${angeloPageRoute(id)}`)} />
                    ))}
                </Group>
              ))}
            </WhileOn>
          </>
        );
      }}
    </AngeloSettings>
  );
}
