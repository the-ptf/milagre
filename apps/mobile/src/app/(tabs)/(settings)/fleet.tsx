import { useFleetSetting } from "../../../fleet-setting";
import { routeName } from "@milagre/shared/computer-map";
import { useComputerStatus, useRouteChanges } from "../../../use-computer-status";
import { lanRoutes } from "../../../routes-native";
import { useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { Stack, router, useLocalSearchParams } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { fleetQr } from "@milagre/shared/fleet-qr";
import { useFleet } from "@milagre/shared/use-fleet";
import { FLEET_CHANNEL_TOKEN, fleetInviteLink, type FleetMember } from "@milagre/shared/fleet";
import { relayAddress } from "@milagre/shared/pairing-link";
import { savedHosts } from "../../../hosts-native";
import { fleetCommand } from "../../../fleet-native";
import { useSession } from "../../../session";
import { ErrorNotice, Field, Group, ListRow, PageScroll, PillButton, useStyles } from "../../../ui";
import { useTheme } from "../../../theme";
import { radius } from "../../../design-tokens";
export default function Fleet() {
  const [enabled] = useFleetSetting();
  if (enabled) return <FleetPage />;
  return (
    <PageScroll>
      <Group footer="Turn on Fleet in Settings › Church on this device.">
        <ListRow title="Open Church" onPress={() => router.push("/experimental")} />
      </Group>
    </PageScroll>
  );
}
function FleetPage() {
  const session = useSession(),
    styles = useStyles(),
    { colors } = useTheme();
  const reachability = useComputerStatus(session.hosts);
  useRouteChanges(session.hosts);
  function routeFor(member: FleetMember) {
    if (!member.host) return "";
    const id = relayAddress(member.host.hostId);
    if (reachability[id] !== "online") return "";
    return routeName(lanRoutes.kind(id) === "lan" ? "lan" : "relay", {
      address: lanRoutes.address(id),
      relayHost: member.host.url,
    });
  }
  const params = useLocalSearchParams<{ id?: string; invite?: string; head?: string; scanned?: string }>();
  async function connect(member: FleetMember) {
    if (!member.host) return;
    await savedHosts.restoreFleet(relayAddress(member.host.hostId));
    const saved = (await savedHosts.list()).find((item) => item.relay?.hostId === member.host!.hostId);
    if (
      await session.connect(
        saved ?? {
          address: relayAddress(member.host.hostId),
          relay: member.host,
          token: FLEET_CHANNEL_TOKEN,
          name: member.name,
        },
      )
    )
      router.replace("/projects");
  }
  const initialLink = params.id && params.invite ? fleetInviteLink({ fleet: params.id, invite: params.invite, head: params.head }) : "";
  const ui = useFleet({
      command: fleetCommand,
      connect,
      initialLink,
      scanToken: params.scanned,
      scanInvite: () => router.push({ pathname: "/add-computer", params: { fleet: "1" } }),
    }),
    map = ui.map;
  const inviteLink = ui.invitation?.link;
  const qr = useMemo(() => (inviteLink ? fleetQr(inviteLink) : null), [inviteLink]);
  return (
    <>
      <Stack.Screen options={{ title: "Fleet" }} />
      <PageScroll>
        {ui.me && (
          <View
            style={{
              padding: 12,
              borderRadius: radius.card,
              backgroundColor: colors.canvas,
              gap: 12,
            }}
          >
            {ui.me.role !== "member" && <PillButton title="+ Add device" secondary disabled={ui.busy} onPress={ui.invite} />}
            <View style={{ height: map.rows * 64 }}>
              <Svg width="100%" height={map.rows * 64} viewBox={`0 0 100 ${map.rows * 64}`} preserveAspectRatio="none">
                {map.lines.map(({ from, to, highlight, dashed }) => (
                  <Path
                    key={from.member.id + to.member.id}
                    d={
                      from.side === 0
                        ? `M33 ${from.row * 64 + 26} L60 ${to.row * 64 + 26}`
                        : `M92 ${from.row * 64 + 26} Q106 ${(from.row + to.row) * 32 + 26} 92 ${to.row * 64 + 26}`
                    }
                    fill="none"
                    strokeWidth={1}
                    strokeDasharray={dashed ? "4 3" : undefined}
                    vectorEffect="non-scaling-stroke"
                    stroke={from.member.pending ? colors.orange : highlight ? colors.ink3 : colors.lineStrong}
                  />
                ))}
              </Svg>
              {map.nodes.map(({ member, side, row, label }) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: ui.selected === member.id }}
                  key={member.id}
                  onPress={() => ui.select(member.id)}
                  style={{
                    position: "absolute",
                    left: side ? "59%" : "0%",
                    width: "36%",
                    top: row * 64,
                    minHeight: 52,
                    justifyContent: "center",
                    padding: 6,
                    borderRadius: radius.control,
                    backgroundColor: colors.surface,
                    borderStyle: member.pending ? "dashed" : "solid",
                    borderColor: member.pending ? colors.orange : ui.selected === member.id ? colors.ink : colors.line,
                    borderWidth: 1,
                  }}
                >
                  <Text numberOfLines={1} style={styles.label}>
                    {member.name}
                  </Text>
                  <Text numberOfLines={1} style={styles.caption}>
                    {member.id === ui.me?.id ? "This device" : routeFor(member) || label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
        {ui.needsLink && <Field label="Fleet invitation" placeholder="Paste invitation" value={ui.link} onChangeText={ui.setLink} />}
        {qr && ui.invitation && (
          <View style={{ alignItems: "center", gap: 8 }}>
            <Svg width={160} height={160} viewBox={`0 0 ${qr.size} ${qr.size}`}>
              <Rect width={qr.size} height={qr.size} fill={colors.paper} />
              <Path d={qr.path} fill={colors.media} />
            </Svg>
            <PillButton title="Copy invitation" secondary onPress={() => void ui.perform(() => Clipboard.setStringAsync(ui.invitation!.link))} />
            <Text style={styles.caption}>Scan within 10 minutes.</Text>
          </View>
        )}
        {ui.sections.map((section) => (
          <Group key={section.title} title={section.title} footer={section.detail}>
            {section.actions.map((a) => (
              <ListRow key={a.label} title={(a.selected ? "✓ " : "") + a.label} onPress={a.run} disabled={ui.busy} />
            ))}
          </Group>
        ))}
        {ui.error ? <ErrorNotice message={ui.error} /> : null}
      </PageScroll>
    </>
  );
}
