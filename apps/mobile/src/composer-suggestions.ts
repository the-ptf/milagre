import { useState } from "react";
import {
  matchingMentionChats,
  matchingMentionComputers,
  matchingMentionProjects,
  menuSelection,
  stepMenuSelection,
  type MentionChat,
  type MentionComputer,
  type MentionProject,
} from "@milagre/shared/prompt-mentions";
import type { Client } from "./client";
import { HARDWARE_KEYS, useMenuKeys } from "./hardware-keys";
import { useMentionItems } from "./prompt-mention-menu";
import type { SuggestionItem } from "./prompt-suggestions";

type Token = { start: number; query: string };
type Skill = { name: string; description: string };
type FileSearch = { items: readonly string[]; error: string; loading: boolean; retry: () => void };

/**
 * The rows of the composer's open `/` or `@` menu and the selected one: the first whenever the menu opens or the token
 * under the caret changes, moved by a hardware keyboard's arrows or the pointer and picked by its Tab. `onReturn` picks it
 * too while the menu is open, and sends otherwise. Without the hardware-keys module (Android) nothing is selected.
 */
export function useComposerSuggestions({
  client,
  destination,
  skillToken,
  skills,
  chooseSkill,
  mentionToken,
  files,
  chats,
  computers,
  currentId,
  angelo,
  chooseMention,
  onSubmit,
}: {
  client: Client;
  destination: string;
  skillToken: Token | null;
  skills: readonly Skill[];
  chooseSkill: (name: string) => void;
  mentionToken: Token | null;
  files: FileSearch | null;
  chats: readonly MentionChat[];
  computers: readonly MentionComputer[];
  currentId: number | undefined;
  angelo: { projects: readonly MentionProject[] } | undefined;
  chooseMention: (mention: string, path?: string) => void;
  onSubmit: (() => void) | undefined;
}) {
  const mentionQuery = mentionToken?.query;
  const mentionItems = useMentionItems({
    client,
    query: mentionQuery,
    files,
    chats: mentionQuery === undefined ? [] : matchingMentionChats(chats, mentionQuery, currentId),
    computers: mentionQuery === undefined ? [] : matchingMentionComputers(computers, mentionQuery),
    projects: angelo ? matchingMentionProjects(angelo.projects, mentionQuery ?? "") : null,
    choose: chooseMention,
  });
  const skillItems: SuggestionItem[] = skills.map((skill) => ({
    key: `skill:${skill.name}`,
    title: `/${skill.name}`,
    subtitle: skill.description,
    onPress: () => chooseSkill(skill.name),
  }));
  const token = skillToken ?? mentionToken;
  const items = skillToken ? skillItems : mentionToken ? mentionItems : [];
  const key = JSON.stringify([destination, skillToken ? "/" : mentionToken ? "@" : null, token?.start, token?.query]);
  const [moved, setMoved] = useState<{ key: string; item: string | null }>({ key, item: null });
  const selected = menuSelection(items, moved.key === key ? moved.item : null);
  const row = items[selected];
  const current = row?.key ?? null;
  if (moved.key !== key || moved.item !== current) setMoved({ key, item: current });
  const pick = row?.onPress;
  useMenuKeys(items.length ? key : null, current, (press) => {
    if (press === "pick") pick?.();
    else setMoved({ key, item: stepMenuSelection(items, current, press === "down" ? 1 : -1) });
  });
  return {
    items,
    key,
    returnAction: JSON.stringify([key, current]),
    selected: HARDWARE_KEYS ? selected : -1,
    select: (index: number) => setMoved({ key, item: items[index]?.key ?? null }),
    onReturn: pick ?? onSubmit,
  };
}
