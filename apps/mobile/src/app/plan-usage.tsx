import { useEffect, useState } from "react";
import { useLocalSearchParams } from "expo-router";
import { LinkScreen } from "../link-screen";
import { connectLinkedComputer } from "../linked-computer";
import { useSession } from "../session";
import { openSettingsPage } from "../tab-navigation";

/** Opens Settings › Usage for the Accounts and Analytics widgets, on the paired computer they show. */
export default function PlanUsageLinkScreen() {
  const { computer, show } = useLocalSearchParams<{ computer?: string; show?: string }>();
  const page = show === "tokens" ? "/token-usage" : "/usage";
  const session = useSession();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!session.booted) return;
    let stopped = false;
    void connectLinkedComputer(session, computer)
      .then((host) => {
        if (host && !stopped) openSettingsPage(page);
      })
      .catch((failure: Error) => {
        if (!stopped) setError(failure.message);
      });
    return () => {
      stopped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opens once per link; the session changing while it opens must not open it again
  }, [session.booted, computer, page]);
  return <LinkScreen title="Usage" opening="Opening Usage…" error={error} />;
}
