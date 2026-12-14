import { useState } from "react";
import { Platform, Text, View } from "react-native";
import { Stack, router, useIsFocused } from "expo-router";
import { Add01Icon, ClipboardPasteIcon, ComputerIcon, LaptopIcon, QrCodeIcon, UserGroupIcon, UserRemove01Icon } from "./icon-data";
import { useSession } from "./session";
import { phoneName } from "./phone-name-native";
import { useComputerStatus, useRouteChanges } from "./use-computer-status";
import { lanRoutes } from "./routes-native";
import { ComputerMap } from "./computer-map";
import { confirm } from "./confirm-store";
import { fleetCommand, useFleetEmpty, useFleetPoll, useFleetState } from "./fleet-native";
import { canInvite, fleetCardDetail, fleetDirectory, fleetMemberFor, fleetNode, fleetSelf, isFleetHost } from "./fleet-choices";
import { FLEET_EMPTY, FLEET_HIDDEN, thisDevice } from "./fleet-copy";
import { EmptyState, ErrorNotice, Group, HeaderButton, ListRow, PageScroll, PillButton, useStyles } from "./ui";
import { space } from "./design-tokens";

export const scanFleetInvite = () => router.push({ pathname: "/add-computer", params: { fleet: "1" } });
export const pasteFleetInvite = () => router.push({ pathname: "/add-computer", params: { fleet: "1", paste: "1" } });
const addDevice = () => router.push("/fleet-invite");

/** Not in a fleet, waiting to get in, or removed from one: centred like the other empty screens, with the way in. */
export function FleetJoinState({ removed, waiting }: { removed: boolean; waiting: boolean }) {
  const device = thisDevice();
  if (waiting)
    return (
      <View style={{ flex: 1, justifyContent: "center", padding: space.gutter }}>
        <EmptyState
          title="Waiting for an admin"
          preview={{ icons: [UserGroupIcon, ComputerIcon, LaptopIcon], tone: "ink3" }}
          action={{ title: "Show code", icon: QrCodeIcon, variant: "primary", onPress: () => router.push("/fleet-join") }}
        >
          {`An admin of the fleet checks a code before this ${device} is in.`}
        </EmptyState>
      </View>
    );
  return (
    <View style={{ flex: 1, justifyContent: "center", padding: space.gutter }}>
      <EmptyState
        title={removed ? "You were removed from your fleet" : "Join your fleet"}
        preview={{ icons: removed ? [UserRemove01Icon, ComputerIcon, LaptopIcon] : [UserGroupIcon, ComputerIcon, LaptopIcon], tone: removed ? "red" : "ink3" }}
        action={{ title: "Scan code", icon: QrCodeIcon, variant: "primary", onPress: scanFleetInvite }}
      >
        {removed
          ? `An admin removed this ${device}, so its computers are gone. Ask them for a new invite to join again.`
          : "Your computers live in a fleet. On a computer in it, open Settings › Fleet › Add device, then scan its code here."}
      </EmptyState>
      <PillButton title="Paste a link instead" icon={ClipboardPasteIcon} variant="plain" muted onPress={pasteFleetInvite} style={{ alignSelf: "center" }} />
    </View>
  );
}

function FleetMap() {
  const session = useSession();
  const { state } = useFleetState();
  const empty = useFleetEmpty();
  const reachability = useComputerStatus(session.hosts);
  useRouteChanges(session.hosts);
  const directory = fleetDirectory(state);
  const device = thisDevice();
  const here = `This ${device}`;
  const nodes = session.hosts.map((host) =>
    fleetNode(host, reachability[host.id] ?? "checking", {
      inUse: session.client?.url === host.id,
      lan: lanRoutes.kind(host.id) === "lan",
      address: lanRoutes.address(host.id),
      lastSeen: fleetMemberFor(directory, host)?.lastSeen,
    }),
  );
  const connecting = new Set(nodes.filter((node) => node.connecting).map((node) => node.id));
  if (!nodes.length) {
    const copy = empty ? FLEET_EMPTY[empty] : FLEET_HIDDEN;
    return (
      <EmptyState icon={ComputerIcon} title={copy.title}>
        {copy.body}
      </EmptyState>
    );
  }
  return (
    <ComputerMap
      hubName={phoneName || here}
      hubLabel={`In your fleet · reaches ${nodes.length}`}
      machines={nodes}
      fleet={{ connecting }}
      onOpen={(id) => {
        const host = session.hosts.find((saved) => saved.id === id);
        router.push({ pathname: host && !isFleetHost(host) ? "/computer" : "/fleet-computer", params: { id } });
      }}
    />
  );
}

/** The Computers screen with Fleet on: the map of what the fleet shares with this device, and the fleet itself. */
export function FleetComputers() {
  const styles = useStyles();
  const { state, removed } = useFleetState();
  useFleetPoll(10_000, useIsFocused());
  const [error, setError] = useState("");
  const directory = fleetDirectory(state);
  const me = fleetSelf(state);
  const leave = () =>
    void confirm("Leave your fleet?", `This ${thisDevice()} loses the fleet's computers until an admin lets it in again.`, "Leave fleet").then((yes) =>
      yes
        ? fleetCommand({ op: "leave" }).then(
            () => setError(""),
            (e: Error) => setError(e.message),
          )
        : undefined,
    );
  return (
    <>
      <Stack.Screen options={{ title: "Computers" }} />
      {canInvite(me) && (
        <Stack.Toolbar placement="right">
          {Platform.OS === "ios" ? (
            <Stack.Toolbar.Button icon="plus" accessibilityLabel="Add a device" onPress={addDevice} />
          ) : (
            <Stack.Toolbar.View>
              <HeaderButton label="Add a device" icon={Add01Icon} onPress={addDevice} />
            </Stack.Toolbar.View>
          )}
        </Stack.Toolbar>
      )}
      {me && directory ? (
        <PageScroll>
          <Text style={styles.muted}>{`Everything your fleet shares with this ${thisDevice()}.`}</Text>
          <FleetMap />
          <Group title="Fleet">
            <ListRow title="Your fleet" subtitle={fleetCardDetail(directory)} icon={UserGroupIcon} chevron={false} />
            <ListRow title="Leave fleet" destructive chevron={false} onPress={leave} />
          </Group>
          {error ? <ErrorNotice message={error} /> : null}
        </PageScroll>
      ) : (
        <FleetJoinState removed={removed} waiting={!!state.snapshot && "pending" in state.snapshot} />
      )}
    </>
  );
}
