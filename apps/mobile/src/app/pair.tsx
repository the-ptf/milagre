import { useState } from "react";
import { View } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { parsePairing, type Pairing } from "../pairing";
import { PairingStepView, usePairingSteps } from "../pairing-steps";
import { ErrorNotice, PillButton, useStyles } from "../ui";

const KEYS = ["address", "relay", "host", "key", "token", "name", "cfId", "cfSecret"] as const;

export default function PairLink() {
  const params = useLocalSearchParams<Partial<Record<(typeof KEYS)[number], string>>>();
  // The link is rebuilt from the params expo-router parsed; only the ones it carried go back in.
  const query = KEYS.flatMap((key) => (params[key] === undefined ? [] : [`${key}=${encodeURIComponent(params[key] || "")}`])).join("&");
  return <PairLinkSteps key={query} link={`milagre://pair?${query}`} />;
}

function PairLinkSteps({ link }: { link: string }) {
  const styles = useStyles();
  const [parsed] = useState((): { pairing: Pairing } | { error: string } => {
    try {
      return { pairing: parsePairing(link) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  });
  const steps = usePairingSteps(
    () => {
      router.dismissAll();
      router.replace("/projects");
    },
    "pairing" in parsed ? { kind: "confirm", pairing: parsed.pairing } : undefined,
  );
  const leave = () => router.replace("/");
  return (
    <View style={[styles.screen, { padding: 24, justifyContent: "center", gap: 16 }]}>
      <Stack.Screen options={{ title: "Pairing" }} />
      {"error" in parsed ? (
        <>
          <ErrorNotice message={parsed.error} />
          <PillButton title="Back to computers" secondary onPress={leave} />
        </>
      ) : (
        <PairingStepView steps={steps} onLeave={leave} />
      )}
    </View>
  );
}
