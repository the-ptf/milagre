import { providerCapabilities } from "@milagre/shared/provider-capabilities";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { ArrowDown01Icon, Briefcase01Icon, UserIcon, UserMultipleIcon } from "./icon-data";
import type { ModelProvider, ProjectAccountsSnapshot } from "@milagre/shared/model";
import { accountType, providerName } from "@milagre/shared/providers";
import { useSession } from "./session";
import { Icon, ProviderLogo } from "./icons";
import { ErrorNotice, InlineError, ListRow, PullDown, SectionLabel, Tag, useStyles } from "./ui";
import { AccountSignInCode } from "./account-sign-in-code";
import { lineHeight, type } from "./design-tokens";
import { useTheme, type Palette } from "./theme";

const statusLabel = (state: string, message?: string) =>
  state === "signed-out"
    ? "Not signed in"
    : state === "signing-in"
      ? "Finish sign-in on computer"
      : state === "unknown"
        ? "Not checked"
        : message || "Account unavailable";

const dividerFor = (colors: Palette) => ({ borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line });

export function ProjectAccountsGroup({ path }: { path: string }) {
  const styles = useStyles();
  const session = useSession();
  if (!session.client) return null;
  return (
    <View style={{ gap: 8 }}>
      <SectionLabel>Accounts</SectionLabel>
      <View style={[styles.card, { paddingVertical: 4, gap: 0 }]}>
        <ProjectAccountRows key={`${session.client.url}:${path}`} scopeKey={path} />
      </View>
      <Footnote />
    </View>
  );
}

function Footnote() {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <Text style={styles.caption}>
      Running turns keep their original account. The next turn uses the one chosen here.{" "}
      <Text accessibilityRole="link" style={{ color: colors.ink2, textDecorationLine: "underline" }} onPress={() => router.push("/accounts")}>
        Manage saved accounts
      </Text>
    </Text>
  );
}

function ProjectAccountRows({ scopeKey }: { scopeKey: string }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const session = useSession();
  const client = session.client;
  const [snapshot, setSnapshot] = useState<ProjectAccountsSnapshot | null>(null);
  const [warnings, setWarnings] = useState<Partial<Record<ModelProvider, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const request = useRef(0);
  const activeScope = useRef(scopeKey);
  useEffect(() => {
    activeScope.current = scopeKey;
    return () => {
      activeScope.current = "";
    };
  }, [scopeKey]);
  const load = useCallback(
    async (refresh = false) => {
      if (!client || !scopeKey) return;
      const version = ++request.current;
      try {
        const value = await client.call<ProjectAccountsSnapshot>("accounts:scope", [scopeKey, refresh]);
        if (version === request.current && activeScope.current === scopeKey) {
          setSnapshot(value);
          setError("");
        }
      } catch {
        if (version === request.current && activeScope.current === scopeKey) setError("Could not load Project accounts. Try refreshing.");
      }
    },
    [client, scopeKey],
  );
  const invalidate = useCallback(() => {
    request.current++;
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    return invalidate;
  }, [load, invalidate, session.providerRevision, retry]);
  const visible = snapshot?.scopeKey === scopeKey ? snapshot : null;
  const { refreshProviders } = session;
  const signingIn = visible?.providers.some((group) => group.accounts.some((account) => account.state === "signing-in"));
  useEffect(() => {
    if (!signingIn) return;
    const timer = setInterval(() => {
      void load(true);
      void refreshProviders();
    }, 1500);
    return () => clearInterval(timer);
  }, [load, signingIn, refreshProviders]);
  const assign = async (provider: ModelProvider, id: string | null) => {
    if (!client || busy) return;
    const version = ++request.current;
    setBusy(true);
    setError("");
    try {
      const value = await client.call<ProjectAccountsSnapshot>("accounts:assign", [scopeKey, provider, id]);
      if (activeScope.current !== scopeKey) return;
      if (version === request.current) setSnapshot(value);
      setWarnings((previous) => ({ ...previous, [provider]: value.cleanupWarning }));
      void refreshProviders();
    } catch (reason) {
      if (activeScope.current === scopeKey) setError(reason instanceof Error ? reason.message : "Could not update this account. Try again.");
    } finally {
      if (activeScope.current === scopeKey) setBusy(false);
    }
  };
  const reauthenticate = async (provider: ModelProvider, id: string) => {
    if (!client || busy) return;
    setBusy(true);
    setError("");
    try {
      await client.call("accounts:login", [provider, id]);
      if (activeScope.current !== scopeKey) return;
      await load();
      void refreshProviders();
    } catch (reason) {
      if (activeScope.current === scopeKey) setError(reason instanceof Error ? reason.message : "Could not start sign-in. Try again.");
    } finally {
      if (activeScope.current === scopeKey) setBusy(false);
    }
  };
  if (error)
    return (
      <View style={{ paddingVertical: 8 }}>
        <ErrorNotice message={error} retryTitle="Retry" retry={() => setRetry((value) => value + 1)} />
      </View>
    );
  if (!visible) return <Text style={[styles.muted, { paddingVertical: 12 }]}>Checking accounts…</Text>;
  return visible.providers.map((group, index) => {
    const effective = group.accounts.find((account) => account.id === group.effectiveId);
    const fallback = group.accounts.find((account) => account.id === group.defaultId);
    const missing = group.accountId !== null && (!effective || effective.missing === true);
    const shown = group.accountId === null ? fallback : effective;
    const plan = accountType(shown?.plan);
    const planIcon = plan === "Business" ? Briefcase01Icon : plan === "Team" ? UserMultipleIcon : UserIcon;
    const name = providerName(group.provider);
    const attention = missing
      ? "The assigned account is unavailable. Choose another saved account."
      : effective && effective.state !== "ready"
        ? statusLabel(effective.state, effective.message)
        : "";
    return (
      <View key={group.provider} style={[{ paddingVertical: 12, gap: 6 }, index > 0 && dividerFor(colors)]}>
        <PullDown
          label={`${name} account`}
          sections={[
            {
              items: [
                {
                  id: "__default__",
                  title: `Use computer default${fallback?.email ? ` · ${fallback.email}` : ""}`,
                  systemImage: "desktopcomputer",
                  checked: group.accountId === null,
                  disabled: busy,
                },
                ...group.accounts
                  .filter((account) => !account.missing)
                  .map((account) => ({
                    id: account.id,
                    title: account.email || account.label,
                    subtitle: account.state === "ready" ? undefined : statusLabel(account.state, account.message),
                    systemImage: accountType(account.plan) === "Business" ? "briefcase" : accountType(account.plan) === "Team" ? "person.2" : "person",
                    checked: group.accountId === account.id,
                    disabled: busy || account.state !== "ready",
                  })),
              ],
            },
          ]}
          onSelect={(id) => {
            void assign(group.provider, id === "__default__" ? null : id);
          }}
        >
          <View style={{ flexDirection: "row", gap: 12, alignItems: "center", minHeight: 44 }}>
            <ProviderLogo provider={group.provider} size={20} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.text, { fontWeight: "500", fontSize: type.subheadline, lineHeight: lineHeight.subheadline }]}>{name}</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                {plan ? <Icon icon={planIcon} tone="ink3" size={12} /> : null}
                <Text
                  numberOfLines={1}
                  style={[
                    styles.caption,
                    { flexShrink: 1, fontSize: type.footnote, lineHeight: lineHeight.footnote, color: missing ? colors.redInk : colors.ink2 },
                  ]}
                >
                  {missing ? "Unavailable account" : shown?.email || shown?.label || "No computer default"}
                </Text>
                {group.accountId === null ? <Tag label="Default" /> : null}
              </View>
            </View>
            <Icon icon={ArrowDown01Icon} tone="ink3" size={18} />
          </View>
        </PullDown>
        <InlineError warning message={(visible.cleanupWarnings ?? warnings)[group.provider]} style={{ paddingLeft: 32 }} />
        {attention ? (
          <InlineError message={attention} style={{ paddingLeft: 32 }} />
        ) : effective?.message ? (
          <Text style={[styles.caption, { paddingLeft: 32 }]}>{effective.message}</Text>
        ) : null}
        {effective && !missing && effective.state !== "ready" && (effective.id !== "default" || providerCapabilities(group.provider).addAccounts) ? (
          <View style={{ paddingLeft: 32 }}>
            <ListRow
              compact
              title={effective.state === "signing-in" ? (effective.signInUrl ? "Signing in" : "Finish sign-in on computer") : "Re-authenticate"}
              disabled={busy || effective.state === "signing-in"}
              onPress={() => {
                void reauthenticate(group.provider, effective.id);
              }}
            />
            {effective.state === "signing-in" && effective.signInUrl ? (
              <AccountSignInCode provider={group.provider} accountId={effective.id} url={effective.signInUrl} onDone={() => void load(true)} />
            ) : null}
          </View>
        ) : null}
      </View>
    );
  });
}
