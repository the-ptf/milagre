import { useEffect } from "react";
import { groupMcpRows, type McpChip } from "@milagre/shared/mcp";
import { createMcpStore, MCP_IDLE, mcpPendingKey, type McpClient } from "./mcp-store";
import { appForeground } from "./app-activity.ts";
import { useSession } from "./session";
import { useStoreState } from "./shared-value.ts";

const stores = new Map<string, ReturnType<typeof createMcpStore>>();
function storeFor(client: McpClient) {
  let store = stores.get(client.url);
  if (!store) {
    store = createMcpStore(client, appForeground);
    stores.set(client.url, store);
  }
  return store;
}

export function useMcp() {
  const client = useSession().client;
  const store = client ? storeFor(client) : null;
  const state = useStoreState(store, MCP_IDLE);
  useEffect(() => {
    if (!store || !client) return;
    store.setClient(client);
    return store.acquire();
  }, [store, client]);
  const checks = (state.entries ?? []).flatMap((entry) => (entry.check ? [entry.check] : []));
  return {
    entries: state.entries,
    error: state.error,
    checks,
    groups: groupMcpRows(checks),
    problems: checks.filter((check) => check.problem),
    checking: state.busy || (state.entries === null && !state.error),
    pending: (chip: McpChip, name: string): boolean | undefined => state.pending[mcpPendingKey(chip, name)],
    refresh: () => store?.refresh(),
    toggle: (chip: McpChip, name: string, on: boolean) => store?.toggle(chip, name, on),
  };
}
