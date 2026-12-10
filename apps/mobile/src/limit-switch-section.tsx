import { useCallback, useState } from "react";
import { Modal, Pressable, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import type { AccountsSnapshot } from "@milagre/shared/model";
import { switchOrder } from "@milagre/shared/account-list";
import { space, radius, type, lineHeight } from "./design-tokens";
import { useSession } from "./session";
import type { Client } from "./client";
import { ProviderLogo } from "./icons";
import { Checkbox } from "./primitives/checkbox";
import { ErrorNotice, InlineError, PillButton, SectionLabel, Toggle, useSheetBottomInset, useStyles } from "./ui";
import { useTheme } from "./theme";

export function BanRiskSheet({ visible, onCancel, onConfirm }: { visible: boolean; onCancel: () => void; onConfirm: () => void }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const bottom = useSheetBottomInset();
  const [understood, setUnderstood] = useState(false);
  const close = (confirm: boolean) => {
    setUnderstood(false);
    if (confirm) onConfirm();
    else onCancel();
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={() => close(false)}>
      <Pressable accessibilityLabel="Keep it off" style={{ flex: 1, backgroundColor: colors.scrim }} onPress={() => close(false)} />
      <View
        accessibilityViewIsModal
        style={{
          backgroundColor: colors.surface,
          borderTopLeftRadius: radius.sheet,
          borderTopRightRadius: radius.sheet,
          borderCurve: "continuous",
          paddingHorizontal: space.gutter,
          paddingTop: space.xl,
          paddingBottom: bottom,
          gap: space.lg,
        }}
      >
        <Text accessibilityRole="header" style={styles.sheetTitle}>
          Switch accounts automatically?
        </Text>
        <Text style={styles.caption}>When a Chat hits its plan&apos;s limit, Milagre moves the Project to your next signed-in account and keeps going.</Text>
        <View style={{ backgroundColor: colors.redTint, borderRadius: radius.card, borderCurve: "continuous", padding: space.lg, gap: 6 }}>
          <Text style={{ color: colors.redInk, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>
            This can get your accounts suspended or banned
          </Text>
          <Text style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
            Anthropic and OpenAI don&apos;t allow using several accounts to get around usage limits. If they detect it, they can suspend or ban every account
            involved. Milagre can&apos;t prevent that.
          </Text>
        </View>
        <Text style={styles.caption}>Safer: Continue when the limit resets waits for the same account.</Text>
        <Checkbox label="I understand the risk to these accounts" selected={understood} onPress={() => setUnderstood((value) => !value)} />
        <View style={{ gap: space.sm }}>
          <PillButton title="Turn on anyway" destructive disabled={!understood} onPress={() => close(true)} />
          <PillButton title="Keep it off" secondary onPress={() => close(false)} />
        </View>
      </View>
    </Modal>
  );
}

export function UsageLimitsSection({ client: chosen, snapshot }: { client?: Client | null; snapshot: AccountsSnapshot | null }) {
  const styles = useStyles();
  const sessionClient = useSession().client;
  const client = chosen ?? sessionClient;
  const [autoSwitch, setAutoSwitch] = useState<boolean | null>(null);
  const [autoSwitchError, setAutoSwitchError] = useState("");
  const [resumeAtReset, setResumeAtReset] = useState<boolean | null>(null);
  const [resumeError, setResumeError] = useState("");
  const [savingResume, setSavingResume] = useState(false);
  const [confirming, setConfirming] = useState(false);
  useFocusEffect(
    useCallback(() => {
      if (!client) return;
      let live = true;
      client.call<{ resumeAtReset: boolean } | null>("limits:resume-at-reset:read", []).then(
        (value) => live && setResumeAtReset(typeof value?.resumeAtReset === "boolean" ? value.resumeAtReset : null),
        () => live && setResumeAtReset(null),
      );
      client.call<{ autoSwitch: boolean } | null>("limits:auto-switch:read", []).then(
        (value) => live && setAutoSwitch(value ? value.autoSwitch === true : null),
        () => live && setAutoSwitch(null),
      );
      return () => {
        live = false;
      };
    }, [client]),
  );
  async function changeResume() {
    if (!client || resumeAtReset === null || savingResume) return;
    setSavingResume(true);
    setResumeError("");
    try {
      const value = await client.call<{ resumeAtReset: boolean }>("limits:resume-at-reset:save", [!resumeAtReset]);
      setResumeAtReset(value.resumeAtReset);
    } catch (failure) {
      setResumeError(failure instanceof Error ? failure.message : "Could not change this setting.");
    } finally {
      setSavingResume(false);
    }
  }
  async function changeAutoSwitch(next: boolean) {
    if (!client || autoSwitch === null) return;
    setAutoSwitchError("");
    setAutoSwitch(next);
    try {
      const value = await client.call<{ autoSwitch: boolean }>("limits:auto-switch:save", [next]);
      setAutoSwitch(value.autoSwitch === true);
    } catch (failure) {
      setAutoSwitch(!next);
      setAutoSwitchError(failure instanceof Error ? failure.message : "Could not change this setting.");
    }
  }
  if (!client || autoSwitch === null) return null;
  const order = switchOrder(snapshot);
  return (
    <View style={{ gap: 24 }}>
      <Text style={[styles.caption, { paddingHorizontal: 16 }]}>What a Chat does when its plan&apos;s limit is reached.</Text>
      {resumeAtReset !== null ? (
        <View style={[styles.card, { gap: 4 }]}>
          <Toggle title="Continue when the limit resets" selected={resumeAtReset} disabled={savingResume} onPress={() => void changeResume()} />
          <Text style={styles.caption}>When no other account can take over, continue the Chat at the reset time, up to a day later.</Text>
          {resumeError ? <ErrorNotice message={resumeError} /> : null}
        </View>
      ) : null}
      <View style={[styles.card, { gap: 4 }]}>
        <Toggle
          title="Switch accounts at usage limits"
          selected={autoSwitch}
          onPress={() => (autoSwitch ? void changeAutoSwitch(false) : setConfirming(true))}
        />
        <Text style={styles.caption}>Move the Project to the next signed-in account and keep going. Providers may suspend accounts that do this.</Text>
        <InlineError message={autoSwitchError} />
      </View>
      {autoSwitch ? (
        <View style={{ gap: 8 }}>
          <SectionLabel>Switch order</SectionLabel>
          <View style={[styles.card, { gap: space.md }]}>
            {order.map(({ provider, names }) => (
              <View key={provider} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <ProviderLogo provider={provider} size={16} />
                <Text style={[styles.text, { flex: 1 }]}>{names.join(" → ")}</Text>
              </View>
            ))}
            <Text style={styles.caption}>
              {order.length
                ? "Each provider moves to its next signed-in account, in list order. A limited one is skipped until it resets."
                : "Nothing to switch to yet: sign in to a second account of the same provider."}
            </Text>
          </View>
        </View>
      ) : null}
      <BanRiskSheet
        visible={confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          void changeAutoSwitch(true);
        }}
      />
    </View>
  );
}
