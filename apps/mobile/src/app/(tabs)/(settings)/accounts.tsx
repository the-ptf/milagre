import { useState } from "react";
import { Stack, useLocalSearchParams } from "expo-router";
import { SettingPickerCard } from "../../../setting-picker";
import { SettingsScroll } from "../../../settings-find";
import { AccountsSection } from "../../../accounts-section";
import { allComputers, useComputerViews } from "../../../all-computers";
import { useSession } from "../../../session";

export default function AccountsScreen() {
  const { hostId } = useLocalSearchParams<{ hostId?: string }>();
  return <AccountsForComputer key={hostId} hostId={hostId} />;
}

function AccountsForComputer({ hostId }: { hostId?: string }) {
  const session = useSession();
  const views = useComputerViews();
  const currentId = session.client?.url ?? "";
  const [chosen, setChosen] = useState<string | null>(null);
  const selectedId = chosen ?? hostId ?? currentId;
  const isCurrent = selectedId === currentId;
  const picked = views.find((view) => view.hostId === selectedId);
  const client = isCurrent ? session.client : picked && picked.state !== "offline" ? allComputers.clientFor(selectedId) : null;
  const options = [
    { value: currentId, label: session.hostName || "This computer" },
    ...views
      .filter((view) => view.hostId !== currentId)
      .map((view) => ({ value: view.hostId, label: view.state === "offline" ? `${view.name} · Offline` : view.name })),
  ];
  if (!isCurrent && !picked) options.push({ value: selectedId, label: "Unavailable computer" });
  return (
    <>
      <Stack.Screen options={{ title: "Accounts" }} />
      <SettingsScroll>
        {session.client && options.length > 1 ? (
          <SettingPickerCard title="Computer" maxWidth={200} value={selectedId} options={options} onChange={setChosen} />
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
