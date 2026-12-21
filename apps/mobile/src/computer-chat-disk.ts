import type { ChatsHome } from "@milagre/shared/chats-home";
import { recentChats, type ProjectCopy } from "./all-computers-store";
import { useEffect } from "react";
import { AppState } from "react-native";
import { warmChatPages } from "./chat-pages";
import type { Client, RecentProject, Snapshot } from "./client";
import { hostDisk } from "./host-disk";
import type { SavedHost } from "./hosts-store";

export type ComputerChatList = {
  projects: RecentProject[];
  copies: [string, ProjectCopy][];
  home?: ChatsHome | null;
};

const disk = hostDisk("computer-chats-v1");

export function compactProject(copy: ProjectCopy, list = false): Snapshot {
  const { project } = copy;
  const { state } = project;
  const messages = list && copy.previewOnly ? state.messages : [];
  return {
    project: { ...project, state: { ...state, messages, messagesInChats: true } },
    runs: copy.runs,
  };
}

const withoutRuns = (copy: Snapshot): Snapshot => ({ ...copy, runs: { runs: {} } });

const lists = new WeakMap<SavedHost, Promise<ComputerChatList | null>>();
export const computerChatDisk = {
  readList(host: SavedHost) {
    let list = lists.get(host);
    if (!list) {
      list = disk.read<ComputerChatList>(host, "list").then((value) => (value && Array.isArray(value.projects) && Array.isArray(value.copies) ? value : null));
      lists.set(host, list);
    }
    return list;
  },
  writeList(host: SavedHost, value: ComputerChatList) {
    lists.delete(host);
    disk.write(host, "list", {
      ...value,
      copies: value.copies.map(([path, copy]) => [path, { ...withoutRuns(compactProject(copy, true)), previewOnly: true }]),
    });
  },
  readProject: (host: SavedHost) => disk.read<Snapshot>(host, "project"),
  writeProject: (host: SavedHost, value: Snapshot) => disk.write(host, "project", value),
};

export type UnconfirmedProject = { snapshot: Snapshot; opening: Promise<Snapshot> | null; chatId: number | undefined };

export function usePhoneChatCache(client: Client | null, hosts: SavedHost[], snapshot: Snapshot | null, unconfirmed: { current: UnconfirmedProject | null }) {
  const projectPath = snapshot?.project.path;
  useEffect(() => {
    if (!snapshot || snapshot === unconfirmed.current?.snapshot || !client) return;
    const host = hosts.find((entry) => entry.id === client.url);
    if (host) computerChatDisk.writeProject(host, withoutRuns(compactProject(snapshot)));
  }, [client, hosts, snapshot, unconfirmed]);
  useEffect(() => {
    if (!client || !snapshot || snapshot === unconfirmed.current?.snapshot || !projectPath || process.env.EXPO_PUBLIC_DEMO === "1") return;
    const idle = requestIdleCallback(() => {
      if (AppState.currentState === "active") void warmChatPages(client, recentChats(new Map([[projectPath, snapshot]])));
    });
    return () => cancelIdleCallback(idle);
  }, [client, projectPath, snapshot, unconfirmed]);
}
