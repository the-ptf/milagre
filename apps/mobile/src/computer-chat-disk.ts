import { Directory, File, Paths } from "expo-file-system";
import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import type { ChatsHome } from "@milagre/shared/chats-home";
import { recentChats, type ProjectCopy } from "./all-computers-store";
import { useEffect } from "react";
import { AppState } from "react-native";
import { warmChatPages } from "./chat-pages";
import type { Client, RecentProject, Snapshot } from "./client";
import type { SavedHost } from "./hosts-store";

export type ComputerChatList = {
  projects: RecentProject[];
  copies: [string, ProjectCopy][];
  home?: ChatsHome | null;
};

const directory = new Directory(Paths.document, "computer-chats-v1");
const keys = new WeakMap<SavedHost, Promise<string>>();

function keyFor(host: SavedHost) {
  let key = keys.get(host);
  if (!key) {
    key = digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify([host.id, host.token, host.relay?.key, host.access?.id, host.access?.secret]));
    keys.set(host, key);
  }
  return key;
}

async function read<T>(host: SavedHost, kind: "list" | "project"): Promise<T | null> {
  if (!host.token || process.env.EXPO_PUBLIC_DEMO === "1") return null;
  try {
    const key = await keyFor(host);
    const file = new File(directory, `${key}-${kind}.json`);
    if (!file.exists) return null;
    const record = JSON.parse(await file.text()) as { key: string; value: T };
    return record.key === key ? record.value : null;
  } catch {
    return null;
  }
}

const pending = new Map<string, Promise<void>>();
function write<T>(host: SavedHost, kind: "list" | "project", value: T) {
  if (!host.token || process.env.EXPO_PUBLIC_DEMO === "1") return;
  const id = `${host.id}|${kind}`;
  const work = (pending.get(id) ?? Promise.resolve())
    .then(async () => {
      const key = await keyFor(host);
      if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
      const file = new File(directory, `${key}-${kind}.json`);
      const temp = new File(directory, `${key}-${kind}.tmp`);
      temp.create({ overwrite: true });
      await temp.write(JSON.stringify({ key, value }));
      await temp.move(file, { overwrite: true });
    })
    .catch(() => {});
  pending.set(id, work);
  void work.then(() => {
    if (pending.get(id) === work) pending.delete(id);
  });
}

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
      list = read<ComputerChatList>(host, "list").then((value) => (value && Array.isArray(value.projects) && Array.isArray(value.copies) ? value : null));
      lists.set(host, list);
    }
    return list;
  },
  writeList(host: SavedHost, value: ComputerChatList) {
    lists.delete(host);
    write(host, "list", {
      ...value,
      copies: value.copies.map(([path, copy]) => [path, { ...withoutRuns(compactProject(copy, true)), previewOnly: true }]),
    });
  },
  readProject: (host: SavedHost) => read<Snapshot>(host, "project"),
  writeProject: (host: SavedHost, value: Snapshot) => write(host, "project", value),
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
