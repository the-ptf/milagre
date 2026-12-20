import { useEffect, useState } from "react";
import { router, useNavigation } from "expo-router";
import { LinkScreen } from "../link-screen";
import { useSession } from "../session";
import { openChat } from "../tab-navigation";

/** Opens Angelo for a widget, Siri or the Action button. The page starts the call itself, and only when one of those asked (callWhenReady), so a link can't. */
export default function CallAngeloLinkScreen() {
  const session = useSession();
  const navigation = useNavigation();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!session.booted) return;
    let stopped = false;
    void (async () => {
      if (!session.client) {
        const host = session.hosts.find((item) => item.id === session.lastLocation?.hostId) ?? session.hosts[0];
        if (!host) throw new Error("Pair a computer to talk to Angelo.");
        session.cancelNavigation();
        await session.restoreHost(host, null, () => {});
      }
      if (stopped) return;
      if (navigation.getState()?.routes.some((route) => route.name === "orchestrator")) router.dismissTo("/orchestrator");
      else openChat("/orchestrator");
    })().catch((failure: Error) => {
      if (!stopped) setError(failure.message);
    });
    return () => {
      stopped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opens once; the session changing while it opens must not open it again
  }, [session.booted]);
  return <LinkScreen title="Angelo" opening="Opening Angelo…" error={error} />;
}
