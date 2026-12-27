import { useFleetSetting } from "../fleet-setting";
import { useEffect, useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Clipboard from "expo-clipboard";
import { ArrowLeft01Icon, ClipboardPasteIcon, KeyboardIcon, QrCodeIcon, Tick02Icon } from "../icon-data";
import { parsePairing, type Pairing } from "../pairing";
import { parseFleetInvite } from "@milagre/shared/fleet";
import { privatePairingLink } from "@milagre/shared/pairing-link";
import { usePairingCode } from "../pairing-approval";
import { PairingStepView, usePairingSteps } from "../pairing-steps";
import { Icon } from "../icons";
import { CircleButton, ErrorNotice, Field, Group, ListRow, PageScroll, PillButton, SheetHeader, useStyles } from "../ui";
import { lineHeight, radius, type } from "../design-tokens";
import { useTheme } from "../theme";
import { confirmSheet } from "../confirm-store";
import { useFleetState } from "../fleet-native";
import { fleetSelf } from "../fleet-choices";
import { thisDevice } from "../fleet-copy";

export default function AddComputer() {
  const [fleet] = useFleetSetting();
  const { colors } = useTheme();
  const styles = useStyles();
  const [permission, requestPermission] = useCameraPermissions();
  const params = useLocalSearchParams<{ manual?: string; fleet?: string; paste?: string }>();
  const fleetState = useFleetState().state;
  const inviteOnly = params.fleet === "1";
  const [manual, setManual] = useState(params.manual === "1");
  const [address, setAddress] = useState("https://");
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [scanned, setScanned] = useState(false);
  const [privateOnly, setPrivateOnly] = useState(false);
  const steps = usePairingSteps(() => {
    router.dismissAll();
    router.replace("/projects");
  });
  const { step } = steps;
  const busy = step.kind === "connecting";
  const waitingCode = usePairingCode(step.kind === "connecting" ? step.pairing.relay?.hostId : null);
  const showSteps = step.kind === "confirm" || step.kind === "failed" || (busy && waitingCode !== null);
  function pair(pairing: Pairing) {
    if (busy) return;
    setError("");
    steps.start(pairing, false);
  }
  function fromLink(text: string) {
    try {
      if (inviteOnly || text.trim().startsWith("milagre://fleet?")) {
        if (!fleet) throw new Error("Turn on Fleet in Settings › Church on this device.");
        if (inviteOnly && !text.trim().startsWith("milagre://fleet?"))
          throw new Error("That is not a fleet invite. Scan the one in Settings › Fleet on a computer.");
        if (!inviteOnly && privateOnly) throw new Error("Fleet enrollment uses the Fleet directory. Switch off private pairing to join.");
        const { fleet: id, invite, head } = parseFleetInvite(text);
        if (fleetSelf(fleetState))
          throw new Error(
            fleetState.fleet === id
              ? `This ${thisDevice()} is already in this fleet.`
              : `This ${thisDevice()} is already in a fleet. Leave it before joining another.`,
          );
        confirmSheet("Join this fleet?", "An admin will check a code before you're in.", [
          { text: "Join", onPress: () => router.replace({ pathname: "/fleet-join", params: { id, invite, ...(head ? { head } : {}) } }) },
          { text: "Cancel", style: "cancel", onPress: () => setScanned(false) },
        ]);
        return;
      }
      pair(parsePairing(privateOnly ? privatePairingLink(text) : text));
    } catch (e) {
      setError((e as Error).message);
      setScanned(false);
    }
  }
  const paste = () =>
    void Clipboard.getStringAsync()
      .then(fromLink)
      .catch(() => setError("Could not read the clipboard. Copy the link again."));
  useEffect(() => {
    if (params.paste === "1") paste();
  }, [params.paste]); // eslint-disable-line react-hooks/exhaustive-deps -- reads the clipboard once, when opened to paste
  const header = (
    <SheetHeader
      title={manual ? "Enter manually" : inviteOnly ? "Join fleet" : "Add computer"}
      leading={
        manual ? (
          <CircleButton
            label="Back"
            icon={ArrowLeft01Icon}
            onPress={() => {
              setManual(false);
              setError("");
            }}
          />
        ) : null
      }
      trailing={
        manual ? (
          <CircleButton
            label="Connect"
            icon={Tick02Icon}
            filled
            onPress={() => {
              try {
                pair({ address: address.trim(), token: token.trim(), name: "" });
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          />
        ) : null
      }
    />
  );
  return (
    <PageScroll style={[styles.screen, { flex: 0, flexShrink: 1 }]} contentContainerStyle={{ padding: 0, gap: 0 }} automaticallyAdjustKeyboardInsets>
      {header}
      <View style={{ padding: 16, paddingTop: 8, gap: 16 }}>
        {showSteps ? (
          <PairingStepView steps={steps} onLeave={() => setScanned(false)} />
        ) : manual ? (
          <>
            <Field label="Computer address" value={address} onChangeText={setAddress} keyboardType="url" autoFocus />
            <Field
              label="Connection token"
              value={token}
              onChangeText={setToken}
              autoComplete="off"
              textContentType="none"
              importantForAutofill="no"
              secureTextEntry
            />
            <Text style={styles.caption}>Both are in the connection file the host prints. Remote computers need an HTTPS address.</Text>
          </>
        ) : (
          <>
            <View
              style={{
                height: 320,
                borderRadius: radius.sheet,
                borderCurve: "continuous",
                overflow: "hidden",
                backgroundColor: colors.media,
                alignItems: "center",
                justifyContent: "center",
                gap: 12,
              }}
            >
              {permission?.granted ? (
                <CameraView
                  style={StyleSheet.absoluteFill}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                  onBarcodeScanned={
                    scanned
                      ? undefined
                      : ({ data }) => {
                          setScanned(true);
                          fromLink(data);
                        }
                  }
                />
              ) : null}
              <View
                pointerEvents="none"
                style={{
                  width: 200,
                  height: 200,
                  borderRadius: radius.sheet,
                  borderCurve: "continuous",
                  borderWidth: 3,
                  borderColor: colors.onMedia2,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {!permission?.granted && <Icon icon={QrCodeIcon} tone="onMedia2" size={64} />}
              </View>
              {permission?.granted ? (
                <Text style={{ color: colors.onMedia2, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
                  {inviteOnly ? "Scan the fleet invite" : "Point at the QR code on your computer"}
                </Text>
              ) : (
                <PillButton
                  secondary
                  title={permission?.canAskAgain === false ? "Allow camera access in Settings" : "Allow camera to scan"}
                  onPress={() => void (permission?.canAskAgain === false ? Linking.openSettings() : requestPermission())}
                />
              )}
            </View>
            {inviteOnly && <Text style={styles.caption}>A fleet admin shows it in Settings › Fleet on their computer.</Text>}
            {inviteOnly && <PillButton title="Paste a link instead" icon={ClipboardPasteIcon} variant="plain" muted disabled={busy} onPress={paste} />}
            {fleet && !inviteOnly && (
              <Group>
                <ListRow title="Fleet settings" onPress={() => router.push("/fleet")} />
              </Group>
            )}
            {!inviteOnly && (
              <Group>
                <ListRow title="LAN or Tailscale only" disabled={busy} toggle={{ value: privateOnly, onChange: () => setPrivateOnly(!privateOnly) }} />
              </Group>
            )}
            {!inviteOnly && (
              <Group>
                {[
                  {
                    icon: ClipboardPasteIcon,
                    title: "Paste pairing link",
                    onPress: paste,
                  },
                  {
                    icon: KeyboardIcon,
                    title: "Enter address and token",
                    onPress: () => {
                      if (privateOnly) {
                        setError("For private pairing, scan or paste the computer's LAN or Tailscale pairing link.");
                        return;
                      }
                      setManual(true);
                      setError("");
                    },
                  },
                ].map((row) => (
                  <ListRow key={row.title} title={row.title} icon={row.icon} disabled={busy} onPress={row.onPress} />
                ))}
              </Group>
            )}
          </>
        )}
        {busy && !showSteps && <PillButton title="Connecting…" loading onPress={() => {}} secondary />}
        {error ? <ErrorNotice message={error} /> : null}
      </View>
    </PageScroll>
  );
}
