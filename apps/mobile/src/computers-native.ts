import { AppState } from "react-native";
import { createAllComputersStore } from "./all-computers-store";
import { setChatPagesForeground, warmChatPages } from "./chat-pages";
import { computerChatDisk } from "./computer-chat-disk";
import { createClient } from "./client";
import { savedHiddenProjects, savedProjectOrder } from "./hosts-native";
import { relayRuntime } from "./relay-native";

export const allComputers = createAllComputersStore({
  createClient: (host) => createClient(host, fetch, 10000, relayRuntime),
  applyProjects: async (hostId, projects) => savedProjectOrder.apply(hostId, await savedHiddenProjects.apply(hostId, projects)),
  disk: computerChatDisk,
  now: Date.now,
  random: Math.random,
  setTimer: (run, ms) => setTimeout(run, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  warm: (client, chats, limit) =>
    client.chatMessages ? warmChatPages({ url: client.url, chatMessages: client.chatMessages }, chats, limit) : Promise.resolve(),
});
AppState.addEventListener("change", (state) => {
  allComputers.setForeground(state === "active");
  setChatPagesForeground(state === "active");
});
