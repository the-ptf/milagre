import { AppState } from "react-native";
import type { UsageSnapshot } from "@milagre/shared/model";
import type { Client } from "./client";

/** Reads a computer's plan usage, and hears when it or its accounts change. */
export const accountUsageSource = (client: Client) => ({
  read: () => client.call<UsageSnapshot>("usage:accounts:read"),
  cached: () => client.call<UsageSnapshot>("usage:accounts:cached"),
  isActive: () => AppState.currentState === "active",
  subscribe: (usageChanged: () => void, accountsChanged: () => void) => {
    const live = client.live("", {
      onSignal: (signal) => {
        if (signal === "usage") usageChanged();
        if (signal === "accounts") accountsChanged();
      },
      onStatus: (open) => {
        if (open) usageChanged();
      },
    });
    return () => live.close();
  },
});
