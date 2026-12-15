import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { AccountsSnapshot, ModelProvider, ProjectAccountScope, ProjectAccountsSnapshot } from "@milagre/shared/model";
import { projectChoices, toggleTarget, type ProjectChoice } from "@milagre/shared/account-list";
import { providerName } from "@milagre/shared/providers";
import { useAccountScopes } from "./accounts-data";
import type { Client } from "./client";
import { ChatsHomeIcon, ProjectIcon, ProjectIcons } from "./project-icon";
import { CheckboxBox, Field, InlineError, pressStyle, SectionLabel, Tag, useStyles } from "./ui";
import { lineHeight, type } from "./design-tokens";
import { useTheme } from "./theme";
import { useSession } from "./session";

function ScopeIcon({ client, scope }: { client: Client | null; scope: ProjectAccountScope }) {
  if (scope.chatsHome) return <ChatsHomeIcon size={24} />;
  if (scope.kind === "link") return <ProjectIcons client={client} projects={scope.projects} size={24} />;
  return <ProjectIcon client={client} path={scope.projects[0]?.path || scope.key} size={24} />;
}

export function AccountProjects({
  client,
  current,
  provider,
  accountId,
  snapshot,
}: {
  client: Client | null;
  current: boolean;
  provider: ModelProvider;
  accountId: string;
  snapshot: AccountsSnapshot;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { refreshProviders } = useSession();
  const { scopes, error, afterAssignment } = useAccountScopes(client);
  const [query, setQuery] = useState("");
  const [warnings, setWarnings] = useState<Record<string, string | undefined>>({});
  const [pending, setPending] = useState<string | null>(null);
  const [failure, setFailure] = useState("");
  const defaultId = snapshot.providers.find((group) => group.provider === provider)?.selectedId ?? "default";
  const { choices, on, total } = projectChoices(scopes ?? [], provider, accountId, snapshot, query);
  const toggle = async (choice: ProjectChoice) => {
    const target = toggleTarget(choice, accountId, defaultId);
    if (!client || target === undefined || pending) return;
    setPending(choice.scope.key);
    setFailure("");
    try {
      const value = await client.call<ProjectAccountsSnapshot>("accounts:assign", [choice.scope.key, provider, target]);
      setWarnings((previous) => ({ ...previous, [choice.scope.key]: value.cleanupWarning }));
      await afterAssignment({ key: choice.scope.key, provider, result: value });
      if (current) void refreshProviders();
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : "Could not move this Project. Try again.");
    } finally {
      setPending(null);
    }
  };
  return (
    <View style={{ gap: 8 }}>
      <SectionLabel>{scopes ? `Projects · ${on} of ${total} on this account` : "Projects"}</SectionLabel>
      <View style={[styles.card, { gap: 12 }]}>
        <Text style={styles.caption}>{scopes ? `${on} of ${total} run ${providerName(provider)} on this account.` : error ? error : "Checking Projects…"}</Text>
        {scopes && total > 0 ? (
          <>
            <Field label="Search Projects" hideLabel placeholder="Search Projects" value={query} onChangeText={setQuery} clearButtonMode="while-editing" />
            <View>
              {choices.map((choice) => {
                const target = toggleTarget(choice, accountId, defaultId);
                const disabled = target === undefined || pending !== null;
                return (
                  <Pressable
                    key={choice.scope.key}
                    accessibilityRole="checkbox"
                    accessibilityLabel={choice.scope.name}
                    accessibilityHint={choice.elsewhere ? `On ${choice.elsewhere}` : choice.cli ? "On the CLI login" : undefined}
                    accessibilityState={{ checked: choice.on, disabled }}
                    disabled={disabled}
                    onPress={() => void toggle(choice)}
                    style={({ pressed }) => [
                      { minHeight: 48, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 12 },
                      pressStyle({ pressed, disabled: pending !== null, kind: "row" }),
                    ]}
                  >
                    <CheckboxBox checked={choice.on} />
                    <ScopeIcon client={client} scope={choice.scope} />
                    <Text numberOfLines={1} style={{ flex: 1, color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "500" }}>
                      {choice.scope.name}
                    </Text>
                    {choice.cli ? <Tag label="CLI login" tone="accent" /> : choice.elsewhere ? <Tag label={choice.elsewhere} /> : null}
                  </Pressable>
                );
              })}
              {!choices.length ? <Text style={[styles.muted, { paddingVertical: 12 }]}>No matching Projects.</Text> : null}
            </View>
          </>
        ) : null}
        {scopes?.map((scope) => {
          const warning = scope.cleanupWarnings ? scope.cleanupWarnings[provider] : warnings[scope.key];
          return warning && <InlineError key={scope.key} warning message={`${scope.name} · ${warning}`} />;
        })}
        <InlineError message={failure} />
      </View>
    </View>
  );
}
