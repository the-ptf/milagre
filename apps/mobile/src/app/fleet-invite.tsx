import { useEffect, useMemo, useState } from "react";
import { Share, Text, View } from "react-native";
import { router } from "expo-router";
import * as Clipboard from "expo-clipboard";
import Svg, { Path, Rect } from "react-native-svg";
import { fleetQr } from "@milagre/shared/fleet-qr";
import { Cancel01Icon, Copy01Icon, RefreshIcon, Share01Icon } from "../icon-data";
import { SpinnerRing } from "../icons";
import { fleetCommand } from "../fleet-native";
import { countdown } from "../fleet-choices";
import { useDisplayNow } from "../display-clock";
import { CircleButton, DISABLED_OPACITY, ErrorNotice, PillButton, SheetBody, SheetHeader, useStyles } from "../ui";
import { radius, space } from "../design-tokens";
import { useTheme } from "../theme";

type Invite = { link: string; until: number };

/** Add a device: a fleet invite to scan on the other device, then allow when its request drops in. */
export default function FleetInvite() {
  const styles = useStyles();
  const { colors } = useTheme();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const next = await fleetCommand({ op: "invite" });
        if (!next.link || !next.until) throw new Error("The Fleet directory sent an incomplete reply.");
        if (live) setInvite({ link: next.link, until: next.until });
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    })();
    return () => {
      live = false;
    };
  }, [round]);
  const link = invite?.link;
  const qr = useMemo(() => (link ? fleetQr(link) : null), [link]);
  const now = useDisplayNow(1000, !!invite);
  const left = invite ? Math.max(0, invite.until - now) : 0;
  const expired = !!invite && left === 0;
  const renew = () => {
    setInvite(null);
    setError("");
    setCopied(false);
    setRound((count) => count + 1);
  };
  const share = () => void Share.share({ message: link ?? "" }).catch((e: Error) => setError(e.message));
  const copy = () =>
    void Clipboard.setStringAsync(link ?? "").then(
      () => setCopied(true),
      () => setError("Could not copy the link."),
    );
  return (
    <View style={styles.screen}>
      <SheetHeader title="Add a device" trailing={<CircleButton label="Close" icon={Cancel01Icon} onPress={() => router.back()} />} />
      <SheetBody style={{ alignItems: "center", gap: space.lg }}>
        <View
          style={{
            width: 216,
            height: 216,
            padding: space.md,
            borderRadius: radius.sheet,
            borderCurve: "continuous",
            backgroundColor: colors.paper,
            alignItems: "center",
            justifyContent: "center",
            opacity: expired ? DISABLED_OPACITY.control : 1,
          }}
        >
          {qr ? (
            <Svg accessibilityLabel="Fleet invite code" width="100%" height="100%" viewBox={`0 0 ${qr.size} ${qr.size}`}>
              <Rect width={qr.size} height={qr.size} fill={colors.paper} />
              <Path d={qr.path} fill={colors.media} />
            </Svg>
          ) : error ? null : (
            <SpinnerRing size={24} />
          )}
        </View>
        <Text style={[styles.caption, { fontVariant: ["tabular-nums"] }]}>
          {expired ? "This code expired." : invite ? `Works for ${countdown(left)}` : error ? "No code yet." : "Making a code…"}
        </Text>
        <Text style={[styles.muted, { textAlign: "center", maxWidth: 360 }]}>
          Scan this with Milagre on the other device, then allow it when the request pops up.
        </Text>
        {error ? <ErrorNotice message={error} /> : null}
        {invite && !expired ? (
          <View style={{ flexDirection: "row", gap: space.md, alignSelf: "stretch", maxWidth: 420, width: "100%" }}>
            <PillButton title="Share" icon={Share01Icon} variant="secondary" onPress={share} style={{ flex: 1 }} />
            <PillButton title={copied ? "Copied" : "Copy link"} icon={Copy01Icon} variant="secondary" onPress={copy} style={{ flex: 1 }} />
          </View>
        ) : expired || error ? (
          <PillButton title="New code" icon={RefreshIcon} variant="secondary" onPress={renew} />
        ) : null}
      </SheetBody>
    </View>
  );
}
