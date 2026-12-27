import { useEffect, useRef, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FLEET_INVITE_MS, canReach, fleetInviteLink, type FleetState } from "@milagre/shared/fleet";
import { Cancel01Icon, Clock01Icon, Tick02Icon, UserGroupIcon } from "../icon-data";
import { Icon, SpinnerRing, type IconData, type Tone } from "../icons";
import { fleetCommand, useFleetState } from "../fleet-native";
import { countdown, fleetDirectory, fleetSelf, joinOutcome, type JoinOutcome } from "../fleet-choices";
import { thisDevice } from "../fleet-copy";
import { CodeCells } from "../fleet-code";
import { useDisplayNow } from "../display-clock";
import { ErrorNotice, PillButton, ProgressBar, useStyles } from "../ui";
import { lineHeight, radius, space, type } from "../design-tokens";
import { useTheme } from "../theme";

type Phase =
  | { kind: "joining" }
  | { kind: "waiting"; code: string; until: number }
  | { kind: "result"; outcome: Exclude<JoinOutcome, "waiting"> }
  | { kind: "failed"; message: string; refused: boolean };

const pendingOf = (state: FleetState) => (state.snapshot && "pending" in state.snapshot ? state.snapshot : null);

class Cancelled extends Error {}

const answeredNo = (phase: Phase) =>
  phase.kind === "waiting" || (phase.kind === "failed" && phase.refused) || (phase.kind === "result" && phase.outcome !== "allowed");

type Invitation = { id?: string; invite?: string; head?: string };

/** Sends the join, or resumes one already waiting. A retry for the same fleet keeps the saved credential the directory may already hold. */
async function start({ id, invite, head }: Invitation, stopped: () => boolean, sending: () => void): Promise<Phase> {
  const local = await fleetCommand({ op: "local" });
  if (!id || !invite) {
    const pending = pendingOf(local);
    if (!pending) throw new Error("Scan a fleet invite to join.");
    return { kind: "waiting", code: pending.code, until: pending.until };
  }
  if (fleetSelf(local)) throw new Error(`This ${thisDevice()} is already in a fleet. Leave it before joining another.`);
  if (stopped()) throw new Cancelled();
  if (local.fleet && local.fleet !== id) await fleetCommand({ op: "forget" });
  if (stopped()) throw new Cancelled();
  sending();
  const next = await fleetCommand({ op: "join", link: fleetInviteLink({ fleet: id, invite, head }) });
  if (fleetSelf(next)) return { kind: "result", outcome: "allowed" };
  const pending = pendingOf(next);
  if (!pending) throw new Error("The Fleet directory sent an incomplete reply.");
  return { kind: "waiting", code: pending.code, until: pending.until };
}

const RESULT: Record<Exclude<JoinOutcome, "waiting">, { icon: IconData; tone: Tone; tint: Tone; title: string }> = {
  allowed: { icon: Tick02Icon, tone: "green", tint: "greenTint", title: "You're in the fleet" },
  denied: { icon: Cancel01Icon, tone: "red", tint: "redTint", title: "Request denied" },
  expired: { icon: Clock01Icon, tone: "ink3", tint: "field", title: "The code expired" },
};

function Mark({ icon, tone = "ink2", tint = "field", round = false }: { icon: IconData; tone?: Tone; tint?: Tone; round?: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: 72,
        height: 72,
        borderRadius: round ? radius.full : radius.sheet,
        borderCurve: "continuous",
        backgroundColor: colors[tint],
        alignItems: "center",
        justifyContent: "center",
        marginBottom: space.xl,
      }}
    >
      <Icon icon={icon} tone={tone} size={24} />
    </View>
  );
}

/** Joining a fleet from a scanned invite: the code an admin checks while it waits, then whether this device got in. */
export default function FleetJoin() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { id, invite, head } = useLocalSearchParams<Invitation>();
  const { state } = useFleetState();
  const [phase, setPhase] = useState<Phase>({ kind: "joining" });
  const [error, setError] = useState("");
  const cancelled = useRef(false);
  const sent = useRef(false);
  const now = useDisplayNow(1000, phase.kind === "waiting");
  const forget = () => void fleetCommand({ op: "forget" }).catch(() => {});
  const finish = (outcome: Exclude<JoinOutcome, "waiting">) => {
    if (outcome !== "allowed") forget();
    setPhase({ kind: "result", outcome });
  };
  useEffect(() => {
    let live = true;
    void (async () => {
      let next: Phase;
      try {
        next = await start(
          { id, invite, head },
          () => cancelled.current,
          () => {
            sent.current = true;
          },
        );
      } catch (e) {
        next = { kind: "failed", message: (e as Error).message, refused: (e as { status?: number }).status === 403 };
      }
      if (cancelled.current) {
        if (sent.current && answeredNo(next)) forget();
        return;
      }
      if (live) setPhase(next);
    })();
    return () => {
      live = false;
    };
  }, [id, invite, head]);
  useEffect(() => {
    if (phase.kind !== "waiting") return;
    let live = true;
    const check = async () => {
      try {
        const next = await fleetCommand({ op: "read" });
        if (!live) return;
        setError("");
        const outcome = joinOutcome(next, null, phase.until);
        if (outcome !== "waiting") finish(outcome);
      } catch (e) {
        if (!live) return;
        const outcome = (e as { status?: number }).status === 403 ? joinOutcome(null, e as { status: number }, phase.until) : "waiting";
        if (outcome === "waiting") setError((e as Error).message);
        else finish(outcome);
      }
    };
    const timer = setInterval(() => void check(), 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [phase]);
  const cancel = () => {
    cancelled.current = true;
    if (phase.kind !== "joining") forget();
    router.back();
  };
  const scanAgain = () => router.replace({ pathname: "/add-computer", params: { fleet: "1" } });
  const device = thisDevice();
  const me = fleetSelf(state);
  const directory = fleetDirectory(state);
  const reaches = me && directory ? directory.members.filter((member) => member.host && canReach(me, member)).length : 0;
  const body = (text: string) => <Text style={[styles.muted, { textAlign: "center", maxWidth: 360 }]}>{text}</Text>;
  const title = (text: string) => (
    <Text
      accessibilityRole="header"
      style={{ color: colors.ink, fontSize: type.title2, lineHeight: lineHeight.title2, fontWeight: "600", textAlign: "center" }}
    >
      {text}
    </Text>
  );
  const left = phase.kind === "waiting" ? Math.max(0, phase.until - now) : 0;
  let content: ReactNode;
  let actions: ReactNode;
  if (phase.kind === "waiting" && left === 0) {
    content = (
      <>
        <SpinnerRing size={24} />
        {title("Checking…")}
        {body("The code ran out. Checking with your fleet whether an admin answered in time.")}
      </>
    );
    actions = <PillButton size="large" title="Close" variant="plain" muted onPress={() => router.back()} />;
  } else if (phase.kind === "joining") {
    content = (
      <>
        <SpinnerRing size={24} />
        {body("Sending your request…")}
      </>
    );
    actions = <PillButton size="large" title="Cancel" variant="plain" muted onPress={cancel} />;
  } else if (phase.kind === "waiting") {
    content = (
      <>
        <Mark icon={UserGroupIcon} />
        {title("Waiting for an admin")}
        {body("The device that invited you got a request. Check that it shows this code.")}
        <View style={{ marginTop: space.xxl }}>
          <CodeCells code={phase.code} large />
        </View>
        <View style={{ width: 220, marginTop: space.xl }}>
          <ProgressBar value={left / FLEET_INVITE_MS} size={4} tone="ink" accessibilityLabel="Time left for this code" valueText={countdown(left)} />
        </View>
        <Text style={[styles.caption, { fontVariant: ["tabular-nums"] }]}>{`Code works for ${countdown(left)}`}</Text>
      </>
    );
    actions = (
      <>
        <Text style={[styles.caption, { textAlign: "center" }]}>No request on their screen? They need Milagre open on a computer in your fleet.</Text>
        <PillButton size="large" title="Cancel" variant="plain" muted onPress={cancel} />
      </>
    );
  } else if (phase.kind === "result") {
    const look = RESULT[phase.outcome];
    content = (
      <>
        <Mark icon={look.icon} tone={look.tone} tint={look.tint} round />
        {title(look.title)}
        {body(
          phase.outcome === "allowed"
            ? `An admin allowed this ${device} with ${me?.access === "full" ? "full control" : "Chats only"}. ${reaches === 1 ? "1 computer is" : `${reaches} computers are`} on their way.`
            : phase.outcome === "denied"
              ? "An admin of the fleet said no. Ask them before trying again."
              : "Nobody answered before the code ran out. Scan a fresh code to try again.",
        )}
      </>
    );
    actions =
      phase.outcome === "allowed" ? (
        <PillButton
          size="large"
          title="Show computers"
          variant="primary"
          onPress={() => {
            router.back();
            router.navigate("/computers");
          }}
        />
      ) : (
        <>
          <PillButton size="large" title="Scan again" variant="primary" onPress={scanAgain} />
          <PillButton size="large" title="Close" variant="plain" muted onPress={() => router.back()} />
        </>
      );
  } else {
    content = (
      <>
        <Mark icon={Cancel01Icon} tone="red" tint="redTint" round />
        {title("Couldn't join")}
        {body(phase.message)}
      </>
    );
    actions = (
      <>
        <PillButton size="large" title="Scan again" variant="primary" onPress={scanAgain} />
        <PillButton size="large" title="Close" variant="plain" muted onPress={() => router.back()} />
      </>
    );
  }
  return (
    <View style={[styles.screen, { paddingTop: insets.top + space.xxxl, paddingBottom: Math.max(insets.bottom, space.xl), paddingHorizontal: space.gutter }]}>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: space.md }}>{content}</View>
      <View style={{ gap: space.md, width: "100%", maxWidth: 420, alignSelf: "center" }}>
        {error ? <ErrorNotice message={error} /> : null}
        {actions}
      </View>
    </View>
  );
}
