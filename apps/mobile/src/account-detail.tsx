import { useEffect, useRef, useState } from "react";
import { AppState, Pressable, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import type { AccountsSnapshot, ModelProvider, ProviderAccount, UsageSnapshot } from "@milagre/shared/model";
import { TERMINAL_SIGN_IN, accountName, accountStatus, accountTitle, isCliLogin, planLabel, terminalRows } from "@milagre/shared/account-list";
import { providerName } from "@milagre/shared/providers";
import { TONE_INK, useClientUsage, type AccountAction } from "./accounts-data";
import { AccountProjects } from "./account-projects";
import { AccountSignInCode } from "./account-sign-in-code";
import type { Client } from "./client";
import { ProviderLogo } from "./icons";
import { Cancel01Icon } from "./icon-data";
import { IconButton, InlineError, PillButton, SectionLabel, Tag, useStyles } from "./ui";
import { WindowRow } from "./usage-section";
import { useUsageDisplay } from "./usage-display-setting";
import { lineHeight, radius, space, type } from "./design-tokens";
import { fonts, useTheme } from "./theme";

type Rename = { name: string; placeholder?: string; busy: boolean; save: (label: string) => void };

function EditableName({ provider, rename }: { provider: ModelProvider; rename: Rename }) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState<string | null>(null);
  const finished = useRef(false);
  const title = { color: colors.ink, fontSize: type.title3, lineHeight: lineHeight.title3, fontWeight: "600" as const };
  const finish = (action: "save" | "cancel") => {
    if (draft === null || finished.current) return;
    finished.current = true;
    setDraft(null);
    if (action === "cancel") return;
    const next = draft.trim();
    if (next !== rename.name && (next || rename.placeholder !== undefined)) rename.save(next);
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Text style={title}>{providerName(provider)} · </Text>
      {draft === null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={rename.name}
          accessibilityHint="Renames this account"
          disabled={rename.busy}
          onPress={() => {
            finished.current = false;
            setDraft(rename.name);
          }}
          style={{ flexShrink: 1 }}
        >
          <Text numberOfLines={1} style={title}>
            {rename.name}
          </Text>
        </Pressable>
      ) : (
        <>
          <TextInput
            autoFocus
            selectTextOnFocus
            value={draft}
            maxLength={80}
            placeholder={rename.placeholder}
            placeholderTextColor={colors.ink3}
            returnKeyType="done"
            accessibilityLabel="Account name"
            onChangeText={setDraft}
            onSubmitEditing={() => finish("save")}
            onBlur={() => finish("save")}
            onAccessibilityEscape={() => finish("cancel")}
            onKeyPress={({ nativeEvent }) => {
              if (nativeEvent.key === "Escape") finish("cancel");
            }}
            style={[title, { flex: 1, padding: 0, borderBottomWidth: 1, borderBottomColor: colors.lineStrong }]}
          />
          <IconButton label="Cancel rename" icon={Cancel01Icon} size={32} onPress={() => finish("cancel")} />
        </>
      )}
    </View>
  );
}

function AccountHeader({
  provider,
  title,
  status,
  rename,
}: {
  provider: ModelProvider;
  title: string;
  status: { label: string; tone: keyof typeof TONE_INK };
  rename?: Rename;
}) {
  const { colors } = useTheme();
  return (
    <View accessible={!rename} accessibilityRole="header" style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 4 }}>
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: radius.chip,
          borderCurve: "continuous",
          backgroundColor: colors.surface,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <ProviderLogo provider={provider} size={24} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        {rename ? (
          <EditableName provider={provider} rename={rename} />
        ) : (
          <Text style={{ color: colors.ink, fontSize: type.title3, lineHeight: lineHeight.title3, fontWeight: "600" }}>{title}</Text>
        )}
        <Text style={{ color: colors[TONE_INK[status.tone]], fontSize: type.footnote, lineHeight: lineHeight.footnote }}>{status.label}</Text>
      </View>
    </View>
  );
}

function TerminalCommand({ command, lead = "Switch it from a terminal" }: { command: string; lead?: string }) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.caption}>{lead}</Text>
      <Text
        selectable
        style={{
          fontFamily: fonts.mono,
          fontSize: type.footnote,
          color: colors.ink,
          backgroundColor: colors.inset,
          padding: space.md,
          borderRadius: radius.chip,
        }}
      >
        {command}
      </Text>
    </View>
  );
}

function PlanUsage({ provider, accountId, plan, usage }: { provider: ModelProvider; accountId: string; plan: string; usage: UsageSnapshot | null }) {
  const styles = useStyles();
  const [display] = useUsageDisplay();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => {
      if (AppState.currentState === "active") setNow(Date.now());
    }, 30_000);
    return () => clearInterval(timer);
  }, []);
  const entry = usage?.providers.find((item) => item.provider === provider && item.account?.id === accountId);
  const stale = entry?.status === "error" && entry.windows.length > 0;
  return (
    <View style={{ gap: 8 }}>
      <SectionLabel>{plan ? `Plan usage · ${plan}` : "Plan usage"}</SectionLabel>
      <View style={[styles.card, { gap: 16 }]}>
        {!entry ? (
          <Text style={styles.caption}>{usage ? "No usage reported for this account yet." : "Checking usage…"}</Text>
        ) : entry.windows.length ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
            {entry.windows.map((window) => (
              <WindowRow key={window.id} window={window} now={now} display={display} stale={stale} />
            ))}
          </View>
        ) : (
          <Text style={styles.caption}>{entry.message || "Usage unavailable."}</Text>
        )}
        {entry?.bankedResets ? <Text style={styles.caption}>Banked resets: {entry.bankedResets} left</Text> : null}
      </View>
    </View>
  );
}

function SignInAction({
  client,
  provider,
  account,
  busy,
  computerName,
  act,
  onSnapshot,
}: {
  client: Client | null;
  provider: ModelProvider;
  account: ProviderAccount;
  busy: boolean;
  computerName: string;
  act: (action: AccountAction) => void;
  onSnapshot: (next: AccountsSnapshot) => void;
}) {
  const styles = useStyles();
  if (isCliLogin(provider, account.id)) return <TerminalCommand command={TERMINAL_SIGN_IN[provider]!} />;
  if (account.state === "signing-in")
    return (
      <View style={{ gap: 8 }}>
        <Text style={styles.caption}>
          {provider === "claude" && account.signInUrl ? `Finish on ${computerName} or this phone.` : `Finish signing in in ${computerName}'s browser.`}
        </Text>
        {account.signInUrl ? (
          <AccountSignInCode client={client} provider={provider} accountId={account.id} url={account.signInUrl} onDone={onSnapshot} />
        ) : null}
        <PillButton title="Cancel sign-in" secondary size="small" disabled={busy} onPress={() => act("cancel")} style={{ alignSelf: "flex-start" }} />
      </View>
    );
  return (
    <PillButton
      title={account.state === "ready" ? "Re-authenticate" : "Sign in"}
      secondary={account.state === "ready"}
      size="small"
      disabled={busy}
      onPress={() => act("login")}
      style={{ alignSelf: "flex-start" }}
    />
  );
}

export function AccountDetail({
  client,
  current,
  provider,
  account,
  snapshot,
  busy,
  error,
  computerName,
  act,
  rename,
  onSnapshot,
}: {
  client: Client | null;
  current: boolean;
  provider: ModelProvider;
  account: ProviderAccount;
  snapshot: AccountsSnapshot;
  busy: boolean;
  error: string;
  computerName: string;
  act: (action: AccountAction, provider: ModelProvider, value: string) => Promise<AccountsSnapshot | null>;
  rename: (provider: ModelProvider, id: string, label: string) => Promise<AccountsSnapshot | null>;
  onSnapshot: (next: AccountsSnapshot) => void;
}) {
  const styles = useStyles();
  const usage = useClientUsage(account.state === "ready" ? client : null);
  const group = snapshot.providers.find((entry) => entry.provider === provider)!;
  const installed = group.installed !== false;
  const isDefault = group.selectedId === account.id;
  const defaultAccount = group.accounts.find((entry) => entry.id === group.selectedId);
  const cli = isCliLogin(provider, account.id);
  const status = accountStatus(provider, account, installed);
  const where = account.email ? (cli ? `${account.email}, the login your terminal's ${provider} uses` : account.email) : account.message || status.label;
  const run = (action: AccountAction) => void act(action, provider, account.id);
  const naming: Rename = {
    name: accountName(provider, account),
    placeholder: account.renamed ? accountName(provider, { ...account, renamed: undefined }) : undefined,
    busy,
    save: (label) => void rename(provider, account.id, label),
  };
  return (
    <View style={{ gap: 24 }}>
      <AccountHeader provider={provider} title={accountTitle(provider, account)} status={status} rename={naming} />
      <InlineError message={error} />
      {!installed ? (
        <View style={styles.card}>
          <Text style={styles.text}>
            Install {providerName(provider)} from Milagre on {computerName}.
          </Text>
        </View>
      ) : (
        <>
          <View style={{ gap: 8 }}>
            <SectionLabel>Account</SectionLabel>
            <View style={[styles.card, { gap: 12 }]}>
              <Text selectable style={styles.text}>
                {where}
              </Text>
              <SignInAction client={client} provider={provider} account={account} busy={busy} computerName={computerName} act={run} onSnapshot={onSnapshot} />
              {account.message && account.email ? <Text style={styles.caption}>{account.message}</Text> : null}
            </View>
          </View>
          <View style={{ gap: 8 }}>
            <SectionLabel>Default</SectionLabel>
            <View style={[styles.card, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
              <Text style={[styles.caption, { flex: 1 }]}>
                {isDefault
                  ? `New Projects on ${computerName} use it for ${providerName(provider)}.`
                  : `New Projects on ${computerName} use ${defaultAccount ? accountTitle(provider, defaultAccount) : "another account"}.`}
              </Text>
              {isDefault ? (
                <Tag label="Default" tone="green" />
              ) : (
                <PillButton title="Make default" secondary size="small" disabled={busy || account.state !== "ready"} onPress={() => run("select")} />
              )}
            </View>
          </View>
          {account.state === "ready" ? <PlanUsage provider={provider} accountId={account.id} plan={planLabel(account.plan)} usage={usage} /> : null}
          <AccountProjects client={client} current={current} provider={provider} accountId={account.id} snapshot={snapshot} />
          {account.id !== "default" ? (
            <View style={{ gap: 8 }}>
              <PillButton
                title="Remove account"
                secondary
                destructive
                disabled={busy}
                onPress={() =>
                  void act("remove", provider, account.id).then((next) => {
                    if (next) router.back();
                  })
                }
              />
              <Text style={[styles.caption, { paddingHorizontal: 16 }]}>
                Takes it out of Milagre; its local profile stays. Projects on it will need another account.
              </Text>
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

export function TerminalDetail({ provider, snapshot, computerName }: { provider: ModelProvider; snapshot: AccountsSnapshot; computerName: string }) {
  const styles = useStyles();
  const group = snapshot.providers.find((entry) => entry.provider === provider);
  const account = group?.accounts.find((entry) => entry.id === "default") ?? group?.accounts[0];
  const installed = group?.installed !== false && !!account;
  const command = TERMINAL_SIGN_IN[provider];
  const name = providerName(provider);
  const row = terminalRows(snapshot).find((entry) => entry.provider === provider);
  const status = { label: row?.detail ?? "Not installed", tone: row?.tone ?? ("muted" as const) };
  return (
    <View style={{ gap: 24 }}>
      <AccountHeader provider={provider} title={name} status={status} />
      <View style={{ gap: 8 }}>
        <SectionLabel>Signed in from a terminal</SectionLabel>
        <View style={[styles.card, { gap: 12 }]}>
          <Text style={styles.text}>
            {installed
              ? `Milagre can't add ${name} accounts. It uses the one its CLI is signed in to on ${computerName}.`
              : `${name} isn't installed on ${computerName}.`}
          </Text>
          {installed && account?.email ? (
            <Text selectable style={styles.caption}>
              {account.email}
            </Text>
          ) : null}
          {installed && command ? <TerminalCommand command={command} lead="Sign in or switch from a terminal" /> : null}
        </View>
      </View>
    </View>
  );
}
