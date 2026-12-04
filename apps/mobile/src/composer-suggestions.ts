import { useState } from "react";
import {
  matchingMentionChats,
  matchingMentionComputers,
  matchingMentionProjects,
  stepMenuSelection,
  type MentionChat,
  type MentionComputer,
  type MentionProject,
} from "@milagre/shared/prompt-mentions";
import type { Client } from "./client";
import { useMenuKeys } from "./hardware-keys";
import { useMentionItems } from "./prompt-mention-menu";
import type { SuggestionItem } from "./prompt-suggestions";

type Token = { start: number; query: string };
type Skill = { name: string; description: string };
type FileSearch = { items: readonly string[]; error: string; loading: boolean; retry: () => void };

/**
 * The rows of the composer's open `/` or `@` menu and the selected one: the first whenever the token under the caret
 * changes, moved by a hardware keyboard's arrows and picked by its Tab. `onReturn` picks it too while the menu is open,
 * and sends otherwise.
 */
export function useComposerSuggestions({
  client,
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
  const key = token ? `${skillToken ? "/" : "@"}${token.start}:${token.query}` : "";
  const [moved, setMoved] = useState({ key, index: 0 });
  const selected = moved.key === key && moved.index < items.length ? moved.index : 0;
  const pick = items.length ? (items[selected] ?? items[0]!).onPress : null;
  useMenuKeys(items.length > 0, (press) => {
    if (press === "pick") pick?.();
    else setMoved({ key, index: stepMenuSelection(selected, press === "down" ? 1 : -1, items.length) });
  });
  return { items, selected, onReturn: onSubmit && (pick ?? onSubmit) };
}
