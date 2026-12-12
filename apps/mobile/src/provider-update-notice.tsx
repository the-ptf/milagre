import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Tick02Icon } from "./icon-data";
import { PillPanel, usePillPanel, type PillPanelState } from "./plan-pill";
import { useProviderUpdates, type ProviderUpdateTransport } from "@milagre/shared/use-provider-updates";
import { downloadPercent, progressLine, updateListTitle, updatePill, type ProviderUpdateItem } from "@milagre/shared/provider-update-view";
import type { ProviderUpdate } from "@milagre/shared/model";
import { providerName } from "@milagre/shared/providers";
import { PhoneUpdates, usePhoneUpdates } from "./phone-updates";
import { useSession } from "./session";
import { savedProviderUpdateDismissals } from "./hosts-native";
import { Icon, ProviderLogo, SpinnerRing } from "./icons";
import { ProgressSweep } from "./progress-sweep";
import { StatusPill } from "./status-pill";
import { PillButton, ProgressBar, announce, useAnnounce } from "./ui";
import { lineHeight, radius, space, type } from "./design-tokens";
import { useTheme } from "./theme";

const DONE_LINGER_MS = 4000;
const DONE_CLOSE_MS = 1600;

type Updates = ReturnType<typeof useProviderUpdates>;
type Context = { updates: Updates; host: string; client: ReturnType<typeof useSession>["client"] };
const ProviderUpdates = createContext<Context | null>(null);
const UpdatePanel = createContext<PillPanelState | null>(null);
export function useUpdatePanelRoom() {
  return useContext(UpdatePanel)?.attachRoom;
}

/** Keeps the connected computer's CLI updates for the composer's update chip and the card it opens. */
export function ProviderUpdatesProvider({ children }: { children: ReactNode }) {
  const session = useSession();
  const { client, refreshProviders } = session;
  const refreshRef = useRef(refreshProviders);
  useEffect(() => {
    refreshRef.current = refreshProviders;
  }, [refreshProviders]);
  const { fleet, onStatus } = usePhoneUpdates(session);
  const transport = useMemo<ProviderUpdateTransport | null>(
    () =>
      client
        ? {
            read: () => client.call<ProviderUpdate[]>("agent:provider-updates"),
            install: async (update) => {
              const result = await client.call<{ ok: boolean; error?: string; log?: string }>("agent:update-cli", [update.provider, update.version]);
              if (result.ok) void refreshRef.current();
              return result;
            },
            dismissals: {
              load: () => savedProviderUpdateDismissals.load(client.url),
              add: (key: string) => savedProviderUpdateDismissals.add(client.url, key),
            },
            watch: (listener) => {
              const changed = () => {
                listener();
                void fleet.refreshHost(client.url);
              };
              const live = client.live("", {
                onSignal: (signal) => {
                  if (signal === "provider-updates") changed();
                },
                onStatus: (connected) => {
                  onStatus(client, connected);
                  if (connected) listener();
                },
              });
              return () => live.close();
            },
          }
        : null,
    [client, fleet, onStatus],
  );
  const all = useProviderUpdates(transport);
  const updates = useMemo(() => ({ ...all, items: all.items.filter((item) => !client || !fleet.isSnoozed(client.url, item.provider)) }), [all, client, fleet]);
  const { items, clearDone } = updates;
  const allDone = items.length > 0 && items.every((item) => item.status === "done");
  useEffect(() => {
    if (!allDone) return;
    const timer = setTimeout(clearDone, DONE_CLOSE_MS + DONE_LINGER_MS);
    return () => clearTimeout(timer);
  }, [allDone, clearDone]);
  const value = useMemo(() => ({ updates, host: session.hostName || "your computer", client }), [updates, session.hostName, client]);
  return (
    <PhoneUpdates.Provider value={fleet}>
      <ProviderUpdates.Provider value={value}>{children}</ProviderUpdates.Provider>
    </PhoneUpdates.Provider>
  );
}

export function ProviderUpdatePane({ children, paneKey }: { children: ReactNode; paneKey: string }) {
  const owner = useContext(ProviderUpdates);
  const session = useSession();
  const pane = <UpdatePane paneKey={paneKey}>{children}</UpdatePane>;
  return session.client?.url === owner?.client?.url ? pane : <ProviderUpdatesProvider>{pane}</ProviderUpdatesProvider>;
}

function UpdatePane({ children, paneKey }: { children: ReactNode; paneKey: string }) {
  const context = useContext(ProviderUpdates);
  const panel = usePillPanel(!!context?.updates.items.length, paneKey);
  const { phase, close } = panel;
  const done = !!context?.updates.items.length && context.updates.items.every((item) => item.status === "done");
  useEffect(() => {
    if (!done || phase !== "open") return;
    const timer = setTimeout(close, DONE_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [phase, close, done]);
  return (
    <UpdatePanel.Provider value={panel}>
      <View
        style={{ flex: 1 }}
        accessibilityElementsHidden={phase !== "closed"}
        importantForAccessibility={phase === "closed" ? "auto" : "no-hide-descendants"}
      >
        {children}
      </View>
      {context && <ProviderUpdateCard context={context} panel={panel} />}
    </UpdatePanel.Provider>
  );
}

function useUpdateChip(face: boolean) {
  const context = useContext(ProviderUpdates);
  const { colors } = useTheme();
  const pill = context && updatePill(context.updates.items);
  useAnnounce(!face && pill?.kind === "available" ? `Update available: ${pill.label}` : null);
  if (!pill) return null;
  if (pill.kind === "updating")
    return {
      label: pill.label,
      count: pill.percent ?? undefined,
      suffix: pill.percent === null ? undefined : "%",
      trailing: pill.queued ? `· ${pill.queued} queued` : undefined,
      leading: <SpinnerRing size={12} />,
    };
  if (pill.kind === "failed")
    return {
      label: pill.label,
      tone: "red" as const,
      leading: <View style={{ width: 6, height: 6, borderRadius: radius.full, backgroundColor: colors.red }} />,
    };
  if (pill.kind === "done") return { label: pill.label, icon: Tick02Icon, tone: "green" as const };
  return {
    label: pill.label,
    tone: "ink" as const,
    leading: (
      <View style={{ flexDirection: "row" }}>
        {pill.providers.map((provider, index) => (
          <View key={provider} style={{ marginLeft: index ? -4 : 0, borderRadius: radius.full, backgroundColor: colors.surface }}>
            <ProviderLogo provider={provider} size={12} />
          </View>
        ))}
      </View>
    ),
  };
}

export function ProviderUpdatePill({ face = false }: { face?: boolean }) {
  const panel = useContext(UpdatePanel);
  const chip = useUpdateChip(face);
  if (!panel || !chip) return null;
  return (
    <StatusPill
      {...chip}
      chipRef={face ? undefined : panel.attachChip}
      hidden={!face && panel.phase !== "closed"}
      accessibilityHint="Shows the updates"
      expanded={panel.phase !== "closed"}
      onLayout={face ? undefined : panel.relayout}
      onPress={panel.show}
    />
  );
}

function Progress({ item }: { item: ProviderUpdateItem }) {
  const { colors } = useTheme();
  const percent = downloadPercent(item.progress);
  const line = progressLine(item.progress, item.channel);
  return (
    <View style={{ gap: 8 }}>
      {percent === null ? (
        <ProgressSweep accessibilityLabel={`${providerName(item.provider)} update`} valueText={line} />
      ) : (
        <ProgressBar value={percent / 100} accessibilityLabel={`${providerName(item.provider)} update`} valueText={line} />
      )}
      <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontVariant: ["tabular-nums"] }}>{line}</Text>
    </View>
  );
}

function Row({ item, onInstall }: { item: ProviderUpdateItem; onInstall: () => void }) {
  const { colors } = useTheme();
  const [details, setDetails] = useState(false);
  const percent = downloadPercent(item.progress);
  const small = { fontSize: type.footnote, lineHeight: lineHeight.footnote };
  return (
    <View style={{ gap: space.sm, paddingVertical: space.sm, borderBottomColor: colors.line, borderBottomWidth: 1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.lg, minHeight: 44 }}>
        <ProviderLogo provider={item.provider} size={20} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}>
            {providerName(item.provider)} {item.version}
          </Text>
          <Text numberOfLines={1} style={{ ...small, color: item.status === "failed" ? colors.redInk : colors.ink3 }}>
            {item.status === "failed" ? item.error : `${item.installedVersion} → ${item.version}`}
          </Text>
        </View>
        {(item.status === "available" || item.status === "failed") && (
          <PillButton title={item.status === "failed" ? "Try again" : "Update"} size="small" secondary onPress={onInstall} />
        )}
        {item.status === "queued" && <Text style={{ ...small, color: colors.ink3 }}>Queued</Text>}
        {item.status === "updating" && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <SpinnerRing size={12} />
            <Text style={{ ...small, color: colors.ink3, fontVariant: ["tabular-nums"] }}>{percent === null ? "Installing" : `${percent}%`}</Text>
          </View>
        )}
        {item.status === "done" && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Icon icon={Tick02Icon} tone="green" size={12} />
            <Text style={{ ...small, color: colors.greenInk }}>Updated</Text>
          </View>
        )}
      </View>
      {item.status === "updating" && <Progress item={item} />}
      {item.status === "failed" && (
        <View style={{ gap: space.sm, alignItems: "flex-start" }}>
          <PillButton variant="plain" size="small" title={details ? "Hide details" : "Show details"} onPress={() => setDetails(!details)} />
          {details && (
            <View style={{ alignSelf: "stretch", gap: space.sm, backgroundColor: colors.inset, borderRadius: radius.control, padding: space.md }}>
              <Text selectable style={{ fontFamily: "Menlo", fontSize: type.caption2, color: colors.ink2 }}>
                {[item.error, item.log, item.command && `$ ${item.command}`].filter(Boolean).join("\n")}
              </Text>
              {item.command && (
                <PillButton
                  title="Copy command"
                  secondary
                  size="small"
                  onPress={() => void Clipboard.setStringAsync(item.command ?? "").then(() => announce("Command copied."))}
                />
              )}
            </View>
          )}
        </View>
      )}
    </View>
  );
}

function ProviderUpdateCard({ context, panel }: { context: Context; panel: PillPanelState }) {
  const { colors } = useTheme();
  const { updates, host } = context;
  const { items } = updates;
  if (!items.length) return null;
  const busy = items.some((item) => item.status === "updating" || item.status === "queued");
  const left = items.filter((item) => item.status === "available" || item.status === "failed");
  return (
    <PillPanel
      panel={panel}
      anchoredWidth={400}
      subtitle={`Agent CLIs on ${host}`}
      name="Updates"
      testId="provider-updates"
      title={updateListTitle(items)}
      face={<ProviderUpdatePill face />}
    >
      <View style={{ gap: space.md }}>
        <View>
          {items.map((item) => (
            <Row key={item.provider} item={item} onInstall={() => void updates.install(item.provider)} />
          ))}
        </View>
        {busy && (
          <Text style={{ color: colors.ink3, fontSize: type.footnote }}>Updates keep going if you close this. Running Chats stay on their version.</Text>
        )}
        {(left.length > 1 || (busy && left.length > 0)) && (
          <PillButton
            title={busy ? `Queue ${left.length} more` : "Update all"}
            secondary={busy}
            onPress={() => void Promise.all(left.map((item) => updates.install(item.provider)))}
          />
        )}
        {!busy && left.length > 0 && (
          <PillButton
            title="Dismiss update"
            variant="plain"
            size="small"
            onPress={() => {
              panel.close();
              updates.dismiss(items);
            }}
          />
        )}
      </View>
    </PillPanel>
  );
}
