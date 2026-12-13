import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { formatPairingCode } from "@milagre/shared/relay-crypto";
import { validRelay } from "./client";
import { pairingConflict } from "./hosts-store";
import { SpinnerRing } from "./icons";
import { pairingApprovals, usePairingCode } from "./pairing-approval";
import type { Pairing } from "./pairing";
import { relayRuntime } from "./relay-native";
import { RelayTransportError } from "./relay-transport";
import { useSession } from "./session";
import { fonts } from "./theme";
import { ErrorNotice, PillButton, useStyles } from "./ui";

export type PairingStep =
  | { kind: "idle" }
  | { kind: "confirm"; pairing: Pairing }
  | { kind: "connecting"; pairing: Pairing }
  | { kind: "failed"; pairing: Pairing; message: string };

async function approval(pairing: Pairing) {
  if (!pairing.relay) return;
  const relay = validRelay(pairing.relay);
  const transport = await relayRuntime.transport({ relay, token: pairing.token.trim() });
  try {
    await transport.ready();
  } catch (error) {
    if (error instanceof RelayTransportError && error.code !== "lost") relayRuntime.forget(relay.hostId);
    throw error;
  }
}

function abandon(pairing: Pairing) {
  const hostId = pairing.relay?.hostId;
  if (!hostId || pairingApprovals.get(hostId) === null) return;
  relayRuntime.forget(hostId);
  pairingApprovals.set(hostId, null);
}

/** Pairing from a link or a scan: confirm when asked or when the link doesn't match the saved computer, wait for its Allow, then connect. */
export function usePairingSteps(onPaired: () => void, initial: PairingStep = { kind: "idle" }) {
  const session = useSession();
  const [step, setStep] = useState<PairingStep>(initial);
  const attempt = useRef(0);
  const waiting = useRef<Pairing | null>(null);
  const leave = () => {
    attempt.current++;
    if (waiting.current) abandon(waiting.current);
    waiting.current = null;
  };
  useEffect(
    () => () => {
      attempt.current++;
      if (waiting.current) abandon(waiting.current);
    },
    [],
  );
  const connect = async (pairing: Pairing) => {
    const mine = ++attempt.current;
    waiting.current = pairing;
    setStep({ kind: "connecting", pairing });
    try {
      await approval(pairing);
      if (mine !== attempt.current) return;
      const connected = await session.connect(pairing);
      if (mine !== attempt.current) return;
      waiting.current = null;
      if (connected) onPaired();
      else setStep({ kind: "confirm", pairing });
    } catch (error) {
      if (mine !== attempt.current) return;
      waiting.current = null;
      setStep({ kind: "failed", pairing, message: (error as Error).message });
    }
  };
  return {
    step,
    start(pairing: Pairing, confirm: boolean) {
      if (confirm || pairingConflict(session.hosts, pairing)) setStep({ kind: "confirm", pairing });
      else void connect(pairing);
    },
    connect,
    cancel() {
      leave();
      setStep({ kind: "idle" });
    },
  };
}

function relayHost(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function PairingStepView({ steps, onLeave }: { steps: ReturnType<typeof usePairingSteps>; onLeave: () => void }) {
  const styles = useStyles();
  const session = useSession();
  const { step } = steps;
  const hostId = step.kind === "idle" ? null : step.pairing.relay?.hostId;
  const code = usePairingCode(hostId);
  if (step.kind === "idle") return null;
  const name = step.pairing.name || "your computer";
  const leave = () => {
    steps.cancel();
    onLeave();
  };
  if (step.kind === "failed")
    return (
      <View style={{ gap: 16 }}>
        <ErrorNotice message={step.message} />
        <PillButton title="Try again" onPress={() => void steps.connect(step.pairing)} />
        <PillButton title="Back" secondary onPress={leave} />
      </View>
    );
  if (step.kind === "connecting")
    return code ? (
      <View style={{ alignItems: "center", gap: 16 }} accessibilityLiveRegion="polite">
        <Text style={[styles.subtitle, { textAlign: "center" }]}>Waiting for approval on {name}</Text>
        <Text accessibilityLabel={`Code ${code.split("").join(" ")}`} style={[styles.title, { fontFamily: fonts.mono, fontVariant: ["tabular-nums"] }]}>
          {formatPairingCode(code)}
        </Text>
        <Text style={[styles.muted, { textAlign: "center" }]}>Check that {name} shows the same code, then allow this phone there.</Text>
        <PillButton title="Cancel" secondary onPress={leave} />
      </View>
    ) : (
      <View style={{ alignItems: "center", gap: 12 }}>
        <SpinnerRing size={24} />
        <Text style={styles.muted}>Pairing with {name}…</Text>
      </View>
    );
  const conflict = pairingConflict(session.hosts, step.pairing);
  const pair = () => void steps.connect(step.pairing);
  return (
    <View style={{ gap: 16 }}>
      <Text style={styles.subtitle}>{conflict ? "This isn't the computer you paired before" : `Pair with ${name}?`}</Text>
      <Text style={styles.muted}>
        {conflict === "key"
          ? `This link is named ${name}, but its key doesn't match the computer this phone already knows by that name. Someone may be posing as it. Cancel unless you reset Milagre on that computer.`
          : conflict === "relay"
            ? `This link sends ${name}'s connection through ${relayHost(step.pairing.relay!.url)}, not the relay this phone used before. Cancel unless you changed the relay on that computer.`
            : `This phone will be able to read and reply to ${name}'s chats. Only pair with a computer you own.`}
      </Text>
      {conflict ? (
        <>
          <PillButton title="Cancel" onPress={leave} />
          <PillButton title="Pair anyway" secondary destructive onPress={pair} />
        </>
      ) : (
        <>
          <PillButton title="Pair" onPress={pair} />
          <PillButton title="Cancel" secondary onPress={leave} />
        </>
      )}
    </View>
  );
}
