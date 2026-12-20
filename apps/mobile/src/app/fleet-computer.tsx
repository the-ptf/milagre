import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { machineKindOf } from "@milagre/shared/computer-map";
import { ComputerIcon, LaptopIcon, RefreshIcon } from "../icon-data";
import { useSession } from "../session";
import { savedHosts } from "../hosts-native";
import { pingComputer, type Reachability } from "../computer-actions";
import { lanRoutes } from "../routes-native";
import { useComputerViews } from "../all-computers";
import { useFleetState } from "../fleet-native";
import { fleetDirectory, fleetMemberFor, fleetNode, fleetSelf } from "../fleet-choices";
import { seenAgo } from "../seen-ago";
import type { SavedHost } from "../hosts-store";
import { Icon } from "../icons";
import { ErrorNotice, Group, ListRow, PillButton, RowCheckbox, SheetBody, Tag, useStyles } from "../ui";
import { lineHeight, radius, type } from "../design-tokens";
import { useTheme } from "../theme";

async function probeComputer(host: SavedHost): Promise<{ reach: Reachability; ms: number | null }> {
  const started = Date.now();
  const reach = await pingComputer(host);
  return { reach, ms: reach === "online" ? Date.now() - started : null };
}

const STATE_TAG = {
  active: { label: "In use", tone: "green" },
  standby: { label: "Standby", tone: "neutral" },
  offline: { label: "Offline", tone: "neutral" },
  degraded: { label: "Refused", tone: "red" },
} as const;

/** A computer from the Fleet map: how this device reaches it, what it may do there and whether its Chats show. */
export default function FleetComputer() {
  const styles = useStyles();
  const { colors } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const session = useSession();
  const host = session.hosts.find((saved) => saved.id === id);
  const { state } = useFleetState();
  const views = useComputerViews();
  const [probe, setProbe] = useState<{ reach: Reachability; ms: number | null }>({ reach: "checking", ms: null });
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!host) return;
    let live = true;
    void (async () => {
      const next = await probeComputer(host);
      if (live) setProbe(next);
    })();
    return () => {
      live = false;
    };
  }, [host?.id, attempt]); // eslint-disable-line react-hooks/exhaustive-deps -- one check per computer opened and per Try now
  const retry = () => {
    setProbe({ reach: "checking", ms: null });
    setAttempt((count) => count + 1);
  };
  if (!host) return null;
  const directory = fleetDirectory(state);
  const member = fleetMemberFor(directory, host);
  const me = fleetSelf(state);
  const node = fleetNode(host, probe.reach, {
    inUse: session.client?.url === host.id,
    lan: lanRoutes.kind(host.id) === "lan",
    address: lanRoutes.address(host.id),
    lastSeen: member?.lastSeen,
  });
  const tag = node.connecting ? { label: "Connecting…", tone: "neutral" as const } : STATE_TAG[node.state];
  const seen = probe.reach === "online" ? "Now" : seenAgo(member?.lastSeen ?? host.lastUsed);
  const projects = views.find((view) => view.hostId === host.id && view.loaded)?.projects.length;
  const can = me
    ? `${me.access === "full" ? "Use everything" : "Use Chats"}${projects === undefined ? "" : ` · ${projects === 1 ? "1 Project" : `${projects} Projects`}`}`
    : null;
  const shown = !host.hidden;
  return (
    <SheetBody style={{ gap: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: radius.control,
            borderCurve: "continuous",
            backgroundColor: colors.field,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon icon={machineKindOf(host.name) === "desktop" ? ComputerIcon : LaptopIcon} tone="ink2" size={20} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            style={{ color: colors.ink, fontSize: type.title3, lineHeight: lineHeight.title3, fontWeight: "600" }}
          >
            {host.name}
          </Text>
          <Text style={styles.caption}>{member ? "Shared by your fleet" : "Paired with this device"}</Text>
        </View>
        <Tag label={tag.label} tone={tag.tone} dot />
      </View>
      <Group inset={0}>
        <ListRow title="Route" value={probe.reach === "online" ? node.route : "—"} chevron={false} />
        <ListRow title="Last seen" value={seen ? seen.charAt(0).toUpperCase() + seen.slice(1) : "—"} chevron={false} />
        <ListRow title="Latency" value={probe.ms === null ? "—" : `${probe.ms} ms`} chevron={false} />
        {member && can ? <ListRow title="You can" value={can} chevron={false} /> : null}
        <ListRow
          title="Show its Chats"
          chevron={false}
          trailing={
            <RowCheckbox
              label={`Show ${host.name} Chats`}
              selected={shown}
              onPress={() =>
                void savedHosts
                  .setHidden(host.id, shown)
                  .then(() => session.loadHosts())
                  .then(
                    () => setError(""),
                    (e: Error) => setError(e.message),
                  )
              }
            />
          }
        />
      </Group>
      {probe.reach === "offline" ? <PillButton title="Try now" icon={RefreshIcon} variant="secondary" onPress={retry} /> : null}
      {error ? <ErrorNotice message={error} /> : null}
      {member ? <Text style={[styles.caption, { textAlign: "center" }]}>{"Access is set by your fleet's admins."}</Text> : null}
    </SheetBody>
  );
}
