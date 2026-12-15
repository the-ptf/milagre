import { File, Paths } from "expo-file-system";
import { allComputers } from "./all-computers";
import { createWidgetUsage } from "./widget-usage";

const file = () => new File(Paths.document, "widget-usage-v1.json");

export const widgetUsage = createWidgetUsage({
  clientFor: allComputers.clientFor,
  known: () => allComputers.views().map((view) => view.hostId),
  now: Date.now,
  disk: {
    read: async () => (file().exists ? JSON.parse(await file().text()) : null),
    write: (saved) => file().writeSync(JSON.stringify(saved)),
  },
});
