import { useState } from "react";
import { Text, View } from "react-native";
import { isMemoryImporting, type OrchestratorMemory, type OrchestratorMemoryNote, type OrchestratorSnapshot } from "@milagre/shared/orchestrator";
import { confirm } from "./confirm-store";
import { space } from "./design-tokens";
import { MemoryNotes } from "./orchestrator-memory";
import type { OrchestratorStore } from "./orchestrator-store";
import { Group, Row } from "./settings-list";
import { ErrorNotice, Toggle, useStyles } from "./ui";

function MemoryList({
  memory,
  busy,
  onNotes,
  onReadAgain,
  onForget,
}: {
  memory: OrchestratorMemory;
  busy: boolean;
  onNotes: (notes: OrchestratorMemoryNote[]) => void;
  onReadAgain: () => void;
  onForget: () => void;
}) {
  const styles = useStyles();
  const found = memory.sources.filter((source) => source.found).map((source) => source.name);
  return (
    <View style={{ gap: space.md }}>
      <Group inset={0}>
        <View style={{ paddingVertical: space.lg, gap: space.xs }}>
          <Text style={styles.text}>What it knows about you</Text>
          <Text style={styles.caption}>
            {memory.notes.length} {memory.notes.length === 1 ? "note" : "notes"}
            {found.length ? `, read from ${found.join(", ")}` : ""}. Untick a note to stop using it.
          </Text>
        </View>
        <Row title="Read again" value={busy ? "Reading…" : undefined} chevron={false} disabled={busy} onPress={onReadAgain} />
        <Row title="Forget everything" destructive chevron={false} onPress={onForget} />
      </Group>
      {memory.notes.length ? <MemoryNotes notes={memory.notes} onChange={onNotes} deletable /> : null}
    </View>
  );
}

async function forgetEverything(onForget: () => void) {
  if (await confirm("Forget everything?", "Angelo drops every note and what it learned from your corrections.", "Forget")) onForget();
}

/** What the home computer's Angelo knows about you. */
export function MemorySection({ snapshot, store }: { snapshot: OrchestratorSnapshot; store: OrchestratorStore }) {
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState("");
  const run = (method: string) => store.act(method, []).catch((failure: Error) => setFailed(failure.message || "That didn't work. Try again."));
  return (
    <View style={{ gap: space.section }}>
      {failed ? <ErrorNotice message={failed} /> : null}
      <Group footer="Keeps the preferences and decisions you tell it, per Project or for all your work, so you don't repeat them. They're listed below.">
        <Toggle
          title="Learn from the conversation"
          selected={snapshot.settings.learnFromChat}
          onPress={() => void store.saveSettings({ learnFromChat: !snapshot.settings.learnFromChat }).catch((failure: Error) => setFailed(failure.message))}
        />
      </Group>
      <MemoryList
        memory={snapshot.memory}
        busy={reading || isMemoryImporting(snapshot.memory)}
        onNotes={(notes: OrchestratorMemoryNote[]) => void store.saveNotes(notes).catch((failure: Error) => setFailed(failure.message))}
        onReadAgain={() => {
          setReading(true);
          void run("orchestrator:memory:import").finally(() => setReading(false));
        }}
        onForget={() => void forgetEverything(() => void run("orchestrator:memory:forget"))}
      />
    </View>
  );
}
