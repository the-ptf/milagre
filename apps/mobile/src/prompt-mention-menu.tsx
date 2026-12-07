import { Text } from "react-native";
import { formatChatMention, formatComputerMention, formatFileMention, formatProjectMention } from "@milagre/shared/prompt-parts";
import type { MentionChat, MentionComputer, MentionProject } from "@milagre/shared/prompt-mentions";
import type { Client } from "./client";
import { isOldMacError } from "./file-mentions";
import { useMilagreMentionItems } from "./milagre-mention-rows";
import { MentionIcon } from "./prompt-chip";
import type { SuggestionItem } from "./prompt-suggestions";
import { ListRow, useStyles } from "./ui";

type FileSearch = { items: readonly string[]; error: string; loading: boolean; retry: () => void };

const OLD_MAC_ROW = "Update Milagre on your computer to mention files.";

/**
 * The `@` menu's rows: files of the Project, Chats, computers and Milagre's own rows. Angelo's composer passes
 * `projects`, listed first, and leaves out the row that hands work to Angelo.
 */
export function useMentionItems({
  client,
  query,
  files,
  chats,
  computers,
  projects,
  choose,
}: {
  client: Client;
  query: string | undefined;
  files: FileSearch | null;
  chats: readonly MentionChat[];
  computers: readonly MentionComputer[];
  projects: readonly MentionProject[] | null;
  choose: (mention: string, path?: string) => void;
}): SuggestionItem[] {
  const milagre = useMilagreMentionItems(client, query, Boolean(projects), choose);
  if (query === undefined) return [];
  const found = files?.items ?? [];
  const own: SuggestionItem[] = [
    ...(projects ?? []).map((project) => ({
      key: `project:${project.path}`,
      leading: <MentionIcon kind="project" />,
      title: project.name,
      subtitle: "Send the work here",
      onPress: () => choose(formatProjectMention(project.path)),
    })),
    ...found.slice(0, chats.length || computers.length ? 1 : 40).map((path) => ({
      key: `file:${path}`,
      leading: <MentionIcon path={path} />,
      title: path.split("/").pop()!,
      subtitle: path,
      onPress: () => choose(formatFileMention(path), path),
    })),
    ...chats.map((chat) => ({
      key: `chat:${chat.id}`,
      leading: <MentionIcon kind="chat" />,
      title: chat.title,
      subtitle: chat.branch,
      onPress: () => choose(formatChatMention(chat.id)),
    })),
    ...computers.map((computer) => ({
      key: `computer:${computer.id}`,
      leading: <MentionIcon kind="computer" />,
      title: computer.name,
      subtitle: computer.self ? "This computer" : computer.online ? "Online" : "Offline",
      onPress: () => choose(formatComputerMention(computer.name)),
    })),
  ];
  return projects ? [...own, ...milagre] : [...milagre, ...own];
}

/** What the `@` menu says under its rows: a file search that failed or is still running, or that nothing matches. */
export function MentionStatus({ files, empty }: { files: FileSearch | null; empty: boolean }) {
  const styles = useStyles();
  if (files?.error)
    return isOldMacError(files.error) ? (
      <ListRow title={OLD_MAC_ROW} chevron={false} onPress={files.retry} />
    ) : (
      <ListRow title="Could not load files" subtitle={`${files.error} Tap to retry`} chevron={false} onPress={files.retry} />
    );
  if (files?.loading && !files.items.length) return <Text style={[styles.muted, { padding: 12 }]}>Loading files...</Text>;
  if (empty) return <Text style={[styles.muted, { padding: 12 }]}>No matching mentions</Text>;
  return null;
}
