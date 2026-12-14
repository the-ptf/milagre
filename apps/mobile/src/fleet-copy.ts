import { Platform } from "react-native";
import type { FleetEmpty } from "./fleet-choices";

export const FLEET_HIDDEN = { title: "No computers to show", body: "Computers your Fleet shares with this device appear here." };
export const FLEET_EMPTY: Record<FleetEmpty, { title: string; body: string }> = {
  "not-sharing": {
    title: "No computer shares Projects yet",
    body: "Computers in your Fleet appear here once they share a Project. Update Milagre on them: it shares every Project by default.",
  },
  "no-computers": {
    title: "No computers in your Fleet yet",
    body: "Add a computer to your Fleet from its Settings › Fleet.",
  },
  "out-of-scope": {
    title: "No computers shared with this device",
    body: "Ask a Fleet admin to give this device access to a computer.",
  },
};

/** What this device calls itself in Fleet copy. */
export const thisDevice = () => (Platform.OS === "ios" ? (Platform.isPad ? "iPad" : "iPhone") : "phone");
