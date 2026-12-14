import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { PullRequestRow } from "@milagre/shared/pull-request-list";
import { allComputers } from "./all-computers";
import { PrOverview } from "./pr-overview";
import { openPrPage, type PrRoute } from "./pr-nav";
import { usePanelWidth } from "./panel-width";
import { useSession } from "./session";
import { useTabBarInset } from "./tab-bar-inset";
import { CARD_MARGIN, DOCK_GUTTER, clampPanelWidth, widthClass } from "./split-width";
import { useFrame } from "./safe-frame";
import { chrome, radius, space } from "./design-tokens";
import { useTheme } from "./theme";

const MIN_LIST = 360;

export function prRouteOf(row: PullRequestRow, reviewHost?: string): PrRoute | null {
  const project = row.projects.find((entry) => entry.computerId === row.computerId) ?? row.projects[0];
  if (!project) return null;
  return { reviewHost, host: project.computerId, cwd: project.cwd, number: String(row.number), projectName: project.name, projectPath: project.path };
}

/** How wide the PR beside the Pull requests list is on an iPad, the docked panel's width; null where the list has the window (a phone, a narrow window). */
export function usePrPaneWidth(): number | null {
  const frame = useFrame();
  const saved = usePanelWidth();
  if (widthClass(frame.width) === "compact") return null;
  const area = frame.width;
  const width = clampPanelWidth(area, saved);
  return area - width - DOCK_GUTTER - CARD_MARGIN >= MIN_LIST ? width : null;
}

/** The PR picked on the iPad's Pull requests page, in a card beside the list, as desktop's PR pane sits beside its list. */
export function PullRequestPane({ route, width, onClose }: { route: PrRoute; width: number; onClose: () => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const tabBar = useTabBarInset();
  const session = useSession();
  const host = route.host ?? "";
  const client = host === session.client?.url ? session.client : allComputers.clientFor(host);
  const reviewClient =
    route.reviewHost && route.reviewHost !== host
      ? session.client?.url === route.reviewHost
        ? session.client
        : allComputers.clientFor(route.reviewHost)
      : client;
  const project = route.projectName && route.projectPath ? { name: route.projectName, path: route.projectPath } : undefined;
  return (
    <View
      style={[
        s.card,
        {
          width,
          marginTop: insets.top + chrome.header + CARD_MARGIN,
          marginBottom: tabBar || Math.max(insets.bottom, CARD_MARGIN),
          backgroundColor: colors.surface,
          borderColor: colors.line,
        },
      ]}
    >
      {client && route.cwd ? (
        <PrOverview
          key={`${host}|${route.cwd}#${route.number}`}
          client={client}
          reviewClient={reviewClient}
          cwd={route.cwd}
          number={Number(route.number)}
          project={project}
          onClose={onClose}
          closeKind="close"
          onChat={onClose}
          onOpen={(page, extra) => openPrPage(page, route, extra)}
        />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    marginLeft: DOCK_GUTTER,
    marginRight: CARD_MARGIN,
    borderRadius: radius.sheet,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    paddingTop: space.md,
    overflow: "hidden",
  },
});
