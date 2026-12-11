import { allComputers } from "../../all-computers";
import { useSession } from "../../session";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import { PrOverview } from "../../pr-overview";
import { openPrPage, useCloseSheet, usePrRoute } from "../../pr-nav";
import { PrPending } from "../../pr-pending";
import { chatPullRequestChoices, prChoiceKey, showChatChanges } from "../../pr-chat";
import { space } from "../../design-tokens";
import { useStyles } from "../../ui";
import { RailNavButton, useRailItems } from "../../side-rail";
import { RAIL_NAVIGATION } from "../../rail-store";
import { openChat } from "../../tab-navigation";

export default function PullRequestSheet() {
  const styles = useStyles();
  const session = useSession();
  const { params, route, cwd, number, client, valid, waiting } = usePrRoute();
  const close = useCloseSheet();
  const headerClose = useRailItems(<RailNavButton kind="close" onPress={close} />, RAIL_NAVIGATION) ? undefined : close;
  // Android: the sheet reaches under the status bar (fullStackSheet in app/_layout.tsx), and this page has no native header to clear it.
  const insets = useSafeAreaInsets();
  const top = Platform.OS === "android" ? insets.top : 0;
  const choices = chatPullRequestChoices(route.chat);
  const shown = choices.find((choice) => choice.number === number && choice.cwd === route.cwd);
  const project =
    shown?.project && shown.projectPath
      ? { name: shown.project, path: shown.projectPath }
      : route.projectName && route.projectPath
        ? { name: route.projectName, path: route.projectPath }
        : undefined;
  if (!valid || !client || !cwd)
    return (
      <View style={[styles.screen, { paddingTop: top }]}>
        <PrPending number={number} waiting={waiting} onClose={headerClose} />
      </View>
    );
  return (
    <View collapsable={false} style={[styles.screen, { paddingTop: top + space.xxl }]}>
      <PrOverview
        key={`${cwd}#${number}`}
        reviewClient={
          params.reviewHost && params.reviewHost !== client.url
            ? session.client?.url === params.reviewHost
              ? session.client
              : allComputers.clientFor(params.reviewHost)
            : client
        }
        client={client}
        cwd={cwd}
        number={number}
        chatKey={route.chat}
        onClose={headerClose}
        onPullDown={close}
        choices={choices}
        project={project}
        onPick={(key) => {
          const next = choices.find((choice) => prChoiceKey(choice) === key);
          if (next) router.setParams({ number: String(next.number), ...(next.cwd ? { cwd: next.cwd } : {}) });
        }}
        onChanges={
          route.host
            ? undefined
            : () => {
                close();
                setTimeout(() => showChatChanges(route.chat), 350);
              }
        }
        onChat={close}
        onNewChat={
          route.worktreeId && session.client && session.snapshot
            ? (prefill) =>
                openChat({
                  pathname: "/chat",
                  params: { worktreeId: route.worktreeId, projectPath: session.snapshot!.project.path, hostId: session.client!.url, prefill },
                })
            : undefined
        }
        onOpen={(page, extra) => openPrPage(page, route, extra)}
      />
    </View>
  );
}
