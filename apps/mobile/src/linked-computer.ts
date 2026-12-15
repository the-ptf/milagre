import { savedHosts } from "./hosts-native";
import { pushStore } from "./push-native";
import type { useSession } from "./session";

/** Connects to the paired computer a widget's link names. Null when something else was opened meanwhile. */
export async function connectLinkedComputer(session: Pick<ReturnType<typeof useSession>, "client" | "connect">, id: string | undefined) {
  const forgotten = (await pushStore.read()).pending.some((item) => item.id === id && item.forgotten);
  const host = forgotten ? undefined : (await savedHosts.list()).find((item) => item.id === id);
  if (!host) throw new Error("This computer is no longer paired.");
  return session.client?.url === host.id || (await session.connect(host, false)) ? host : null;
}
