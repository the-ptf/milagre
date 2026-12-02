import { Text, type ViewStyle } from "react-native";
import { formatChatMention, formatComputerMention, formatFileMention, formatProjectMention, matchesParadiseMention } from "@milagre/shared/prompt-parts";
import type { MentionChat, MentionComputer, MentionProject } from "@milagre/shared/prompt-mentions";
import type { Client } from "./client";
import { isOldMacError } from "./file-mentions";
import { MilagreMentionRows } from "./milagre-mention-rows";
import { MentionIcon } from "./prompt-chip";
import { ListRow, PageScroll, useStyles } from "./ui";

type FileSearch = { items: readonly string[]; error: string; loading: boolean; retry: () => void };

const OLD_MAC_ROW = "Update Milagre on your computer to mention files.";

function MentionRows({
  projects,
  files,
  chats,
  computers,
  choose,
}: {
  projects: readonly MentionProject[];
  files: readonly string[];
  chats: readonly MentionChat[];
  computers: readonly MentionComputer[];
  choose: (mention: string, path?: string) => void;
}) {
  return (
    <>
      {projects.map((project) => (
        <ListRow
          key={`project:${project.path}`}
          leading={<MentionIcon kind="project" />}
          title={project.name}
          subtitle="Send the work here"
          onPress={() => choose(formatProjectMention(project.name))}
        />
      ))}
      {files.slice(0, chats.length || computers.length ? 1 : 40).map((path) => (
        <ListRow
          key={path}
          leading={<MentionIcon path={path} />}
          title={path.split("/").pop()!}
          subtitle={path}
          onPress={() => choose(formatFileMention(path), path)}
        />
      ))}
      {chats.map((chat) => (
        <ListRow
          key={`chat:${chat.id}`}
          leading={<MentionIcon kind="chat" />}
          title={chat.title}
          subtitle={chat.branch}
          onPress={() => choose(formatChatMention(chat.id))}
        />
      ))}
      {computers.map((computer) => (
        <ListRow
          key={`computer:${computer.id}`}
          leading={<MentionIcon kind="computer" />}
          title={computer.name}
          subtitle={computer.self ? "This computer" : computer.online ? "Online" : "Offline"}
          onPress={() => choose(formatComputerMention(computer.name))}
        />
      ))}
    </>
  );
}

/**
 * The `@` menu under a prompt: files of `root`, Chats, computers and Milagre's own rows. Angelo's composer passes
 * `projects`, listed first, and leaves out the row that hands work to Angelo.
 */
export function MentionMenu({
  client,
  query,
  files,
  chats,
  computers,
  projects,
  style,
  choose,
}: {
  client: Client;
  query: string;
  files: FileSearch | null;
  chats: readonly MentionChat[];
  computers: readonly MentionComputer[];
  projects: readonly MentionProject[] | null;
  style: ViewStyle;
  choose: (mention: string, path?: string) => void;
}) {
  const styles = useStyles();
  const found = files?.items ?? [];
  const milagre = <MilagreMentionRows client={client} query={query} inAngelo={Boolean(projects)} onPick={choose} />;
  const nothing = !found.length && !chats.length && !computers.length && !projects?.length && !matchesParadiseMention(query);
  return (
    <PageScroll accessibilityLabel="Mentions" style={style} contentContainerStyle={{ padding: 4, paddingBottom: 4, gap: 0 }} keyboardShouldPersistTaps="always">
      {projects ? null : milagre}
      <MentionRows projects={projects ?? []} files={found} chats={chats} computers={computers} choose={choose} />
      {projects ? milagre : null}
      {files?.error ? (
        isOldMacError(files.error) ? (
          <ListRow title={OLD_MAC_ROW} onPress={files.retry} />
        ) : (
          <ListRow title="Could not load files" subtitle={`${files.error} Tap to retry`} onPress={files.retry} />
        )
      ) : files?.loading && !found.length ? (
        <Text style={[styles.muted, { padding: 12 }]}>Loading files...</Text>
      ) : nothing ? (
        <Text style={[styles.muted, { padding: 12 }]}>No matching mentions</Text>
      ) : null}
    </PageScroll>
  );
}
