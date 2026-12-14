import { useEffect, useRef, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import Animated, { FadeInUp, FadeOutUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { FleetMember, FleetSnapshot } from "@milagre/shared/fleet";
import { machineKindOf } from "@milagre/shared/computer-map";
import { Cancel01Icon, ComputerIcon, SmartPhone01Icon, Tablet01Icon, Tick02Icon } from "./icon-data";
import { Icon } from "./icons";
import { fleetCommand, useFleetPoll, useFleetState } from "./fleet-native";
import { answeredElsewhere, countdown, fleetDirectory, fleetSelf, requestKey, type AnsweredRequest } from "./fleet-choices";
import { CodeCells } from "./fleet-code";
import { ErrorNotice, PillButton, Segmented, useStyles } from "./ui";
import { lineHeight, radius, space, type } from "./design-tokens";
import { useTheme } from "./theme";

type Request = FleetSnapshot["requests"][number];
const ARM_MS = 500;
const ANSWERED_MS = 3200;

function Card({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Animated.View
      entering={FadeInUp}
      exiting={FadeOutUp}
      pointerEvents="box-none"
      style={{ position: "absolute", left: space.md, right: space.md, top: insets.top + space.md, alignItems: "center" }}
    >
      <View
        accessibilityViewIsModal={false}
        style={{
          width: "100%",
          maxWidth: 480,
          padding: space.xl,
          gap: space.lg,
          borderRadius: radius.sheet,
          borderCurve: "continuous",
          backgroundColor: colors.surface,
          boxShadow: colors.shadowOverlay,
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
}

function Lead({ icon, tone, tint }: { icon: Parameters<typeof Icon>[0]["icon"]; tone: "ink2" | "green" | "red"; tint: "field" | "greenTint" | "redTint" }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: 40,
        height: 40,
        borderRadius: radius.control,
        borderCurve: "continuous",
        backgroundColor: colors[tint],
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon icon={icon} tone={tone} size={20} />
    </View>
  );
}

function RequestCard({
  request,
  me,
  revision,
  onAnswer,
}: {
  request: Request;
  me: FleetMember;
  revision: number;
  onAnswer: (outcome: "sent" | "done" | "failed") => void;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [access, setAccess] = useState<"chats" | "full">("chats");
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const arm = setTimeout(() => setArmed(true), ARM_MS);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearTimeout(arm);
      clearInterval(tick);
    };
  }, []);
  const { member, code } = request;
  const left = Math.max(0, request.until - now);
  const kind = member.kind === "computer" ? "computer" : machineKindOf(member.name, { phone: true });
  const answer = (allow: boolean) => {
    setBusy(true);
    setError("");
    onAnswer("sent");
    fleetCommand(
      allow
        ? { op: "allow", id: member.id, code, revision, scope: me.scope, access: me.access === "full" ? access : "chats", role: "member" }
        : { op: "deny", id: member.id, code },
    ).then(
      () => onAnswer("done"),
      (e: Error) => {
        onAnswer("failed");
        setBusy(false);
        setError(e.message);
      },
    );
  };
  return (
    <Card>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.lg }}>
        <Lead icon={kind === "computer" ? ComputerIcon : kind === "tablet" ? Tablet01Icon : SmartPhone01Icon} tone="ink2" tint="field" />
        <View style={{ flex: 1, gap: 2 }}>
          <Text numberOfLines={2} style={{ color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "600" }}>
            {`${member.name} wants to join`}
          </Text>
          <Text
            style={[styles.caption, { fontVariant: ["tabular-nums"], color: left < 60_000 ? colors.orangeInk : colors.ink3 }]}
          >{`${countdown(left)} left`}</Text>
        </View>
      </View>
      <CodeCells code={code} />
      <Text style={[styles.caption, { textAlign: "center" }]}>Allow only if their screen shows this code.</Text>
      {me.access === "full" ? (
        <Segmented
          label="Access"
          value={access}
          options={[
            { value: "chats", title: "Chats only" },
            { value: "full", title: "Full control" },
          ]}
          onChange={(next) => setAccess(next === "full" ? "full" : "chats")}
        />
      ) : null}
      {error ? <ErrorNotice message={error} /> : null}
      <View style={{ flexDirection: "row", gap: space.md }}>
        <PillButton title="Deny" variant="plain" destructive disabled={!armed || busy} onPress={() => answer(false)} style={{ flex: 1 }} />
        <PillButton title="Allow" variant="primary" disabled={!armed || busy} loading={busy} onPress={() => answer(true)} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}

function AnsweredCard({ answered }: { answered: AnsweredRequest }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <Card>
      <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: space.lg }}>
        <Lead icon={answered.allowed ? Tick02Icon : Cancel01Icon} tone={answered.allowed ? "green" : "red"} tint={answered.allowed ? "greenTint" : "redTint"} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "600" }}>
            {answered.allowed ? "Allowed on another computer" : "Denied on another computer"}
          </Text>
          <Text numberOfLines={1} style={styles.caption}>{`${answered.name} · Nothing to do here.`}</Text>
        </View>
      </View>
    </Card>
  );
}

/** Join requests for a fleet this device approves for, dropping in over any screen until answered here or elsewhere. */
export function FleetRequests() {
  const { state } = useFleetState();
  const directory = fleetDirectory(state);
  const me = fleetSelf(state);
  const approver = !!me && me.role !== "member";
  useFleetPoll(10_000, approver);
  const answeredHere = useRef(new Set<string>());
  const seen = useRef<Request[]>([]);
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const [elsewhere, setElsewhere] = useState<AnsweredRequest | null>(null);
  useEffect(() => {
    if (!directory) return;
    const [gone] = answeredElsewhere(seen.current, directory, answeredHere.current);
    seen.current = directory.requests;
    if (gone) setElsewhere(gone);
  }, [directory]);
  useEffect(() => {
    if (!elsewhere) return;
    const timer = setTimeout(() => setElsewhere(null), ANSWERED_MS);
    return () => clearTimeout(timer);
  }, [elsewhere]);
  if (!approver || !directory || !me) return null;
  if (elsewhere) return <AnsweredCard key={`answered-${elsewhere.id}`} answered={elsewhere} />;
  const request = directory.requests.find((item) => !done.has(requestKey(item)));
  if (!request) return null;
  return (
    <RequestCard
      key={requestKey(request)}
      request={request}
      me={me}
      revision={directory.revision}
      onAnswer={(outcome) => {
        const key = requestKey(request);
        if (outcome === "failed") answeredHere.current.delete(key);
        else answeredHere.current.add(key);
        if (outcome === "done") setDone((current) => new Set([...current, key]));
      }}
    />
  );
}
