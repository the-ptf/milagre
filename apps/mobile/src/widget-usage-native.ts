import { File, Paths } from "expo-file-system";
import { allComputers } from "./all-computers";
import { createWidgetAnalytics, createWidgetUsage } from "./widget-usage";

const deps = <T>(name: string) => {
  const file = () => new File(Paths.document, name);
  return {
    clientFor: allComputers.clientFor,
    known: () => allComputers.views().map((view) => view.hostId),
    now: Date.now,
    disk: {
      read: async (): Promise<Record<string, T> | null> => (file().exists ? JSON.parse(await file().text()) : null),
      write: (saved: Record<string, T>) => file().writeSync(JSON.stringify(saved)),
    },
  };
};

export const widgetUsage = createWidgetUsage(deps("widget-usage-v1.json"));
export const widgetTokens = createWidgetAnalytics({
  ...deps("widget-analytics-v1.json"),
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});
