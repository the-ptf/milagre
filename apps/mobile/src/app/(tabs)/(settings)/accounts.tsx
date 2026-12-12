import { useState } from "react";
import { Stack, useLocalSearchParams } from "expo-router";
import { Text, View } from "react-native";
import { Findable, SettingsScroll } from "../../../settings-find";
import { AccountsSection } from "../../../accounts-section";
import { allComputers, useComputerViews } from "../../../all-computers";
import { useSession } from "../../../session";
import { PullDown, useStyles } from "../../../ui";

export default function AccountsScreen() {
  const { hostId } = useLocalSearchParams<{ hostId?: string }>();
  return <AccountsForComputer key={hostId} hostId={hostId} />;
}

function AccountsForComputer({ hostId }: { hostId?: string }) {
  const styles = useStyles();
  const session = useSession();
  const views = useComputerViews();
  const currentId = session.client?.url ?? "";
  const [chosen, setChosen] = useState<string | null>(null);
  const selectedId = chosen ?? hostId ?? currentId;
  const isCurrent = selectedId === currentId;
  const picked = views.find((view) => view.hostId === selectedId);
  const client = isCurrent ? session.client : picked && picked.state !== "offline" ? allComputers.clientFor(selectedId) : null;
  const options = [
    { id: currentId, title: session.hostName || "This computer" },
    ...views
      .filter((view) => view.hostId !== currentId)
      .map((view) => ({ id: view.hostId, title: view.state === "offline" ? `${view.name} · Offline` : view.name })),
  ];
  if (!isCurrent && !picked) options.push({ id: selectedId, title: "Unavailable computer" });
  const current = options.find((option) => option.id === selectedId)?.title ?? "";
  return (
    <>
      <Stack.Screen options={{ title: "Accounts" }} />
      <SettingsScroll>
        {session.client && options.length > 1 ? (
          <Findable title="Computer">
            <View style={[styles.card, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
              <Text style={[styles.text, { flex: 1 }]}>Computer</Text>
              <PullDown
                label="Computer"
                title="Computer"
                sections={[{ items: options.map((option) => ({ id: option.id, title: option.title, checked: option.id === selectedId })) }]}
                nativeTrigger={{ title: current, systemImage: "chevron.up.chevron.down", showIcon: false, maxWidth: 200 }}
                onSelect={setChosen}
              >
                <Text style={styles.text}>{current}</Text>
              </PullDown>
            </View>
          </Findable>
        ) : null}
        <AccountsSection
          key={selectedId}
          client={client}
          current={isCurrent}
          hostId={selectedId || undefined}
          computerName={(isCurrent ? session.hostName : picked?.name) || "your computer"}
        />
      </SettingsScroll>
    </>
  );
}
