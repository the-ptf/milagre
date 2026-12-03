import { useState } from "react";
import { ScrollView, View } from "react-native";
import { BubbleChatAddIcon, Idea01Icon } from "@hugeicons/core-free-icons";
import { AGENT_START, agentStartProvider, agentStartProviders, type AgentStartKind } from "@milagre/shared/agents-pill";
import type { ModelProvider } from "@milagre/shared/model";
import { providerName } from "@milagre/shared/providers";
import { ProviderLogo } from "./icons";
import { SENT_FROM } from "./sent-from";
import { useSession } from "./session";
import { Chip, Field, InlineError, ListRow, PillButton } from "./ui";

export type AgentStartMode = "menu" | AgentStartKind | null;

const ICONS = { subchat: BubbleChatAddIcon, advisor: Idea01Icon };

/** The Agents panel's + menu on phone and iPad: New Subchat or Ask an advisor, then a short form for the task. */
export function AgentStart({
  chatKey,
  chatProvider,
  mode,
  onMode,
  onStarted,
}: {
  chatKey: string;
  chatProvider?: ModelProvider;
  mode: Exclude<AgentStartMode, null>;
  onMode: (mode: AgentStartMode) => void;
  onStarted: () => void;
}) {
  if (mode !== "menu")
    return <AgentStartForm key={mode} chatKey={chatKey} kind={mode} chatProvider={chatProvider} onCancel={() => onMode(null)} onStarted={onStarted} />;
  return (
    <View testID="agent-start-menu">
      {(["subchat", "advisor"] as const).map((kind) => (
        <ListRow
          key={kind}
          icon={ICONS[kind]}
          title={AGENT_START[kind].title}
          subtitle={AGENT_START[kind].subtitle}
          chevron={false}
          onPress={() => onMode(kind)}
        />
      ))}
    </View>
  );
}

function AgentStartForm({
  chatKey,
  kind,
  chatProvider,
  onCancel,
  onStarted,
}: {
  chatKey: string;
  kind: AgentStartKind;
  chatProvider?: ModelProvider;
  onCancel: () => void;
  onStarted: () => void;
}) {
  const session = useSession();
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<ModelProvider>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const offered = agentStartProviders(kind, session.models);
  const provider = picked ?? agentStartProvider(kind, chatProvider, offered);
  const copy = AGENT_START[kind];
  const submit = async () => {
    const body = text.trim();
    const client = session.client;
    if (!body || busy || !client) return;
    setBusy(true);
    setError("");
    try {
      const chosen = provider ? { provider } : {};
      if (kind === "subchat") await client.call("subchat:create", [chatKey, { body, sentFrom: SENT_FROM, ...chosen }]);
      else await client.call("advisor:create", [chatKey, { prompt: body, ...chosen }]);
      onStarted();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn't start it.");
      setBusy(false);
    }
  };
  return (
    <View testID={`agent-start-form-${kind}`} style={{ gap: 12, paddingHorizontal: 4 }}>
      <Field
        label={copy.placeholder}
        hideLabel
        placeholder={copy.placeholder}
        value={text}
        onChangeText={setText}
        editable={!busy}
        multiline
        autoFocus
        autoCapitalize="sentences"
        autoCorrect
        style={{ minHeight: 88, textAlignVertical: "top" }}
      />
      {offered.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
          {offered.map((each) => (
            <Chip
              key={each}
              label={providerName(each)}
              selected={each === provider}
              disabled={busy}
              leading={<ProviderLogo provider={each} size={14} inverted={each === provider} />}
              onPress={() => setPicked(each)}
            />
          ))}
        </ScrollView>
      )}
      <InlineError message={error || null} />
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <PillButton title="Cancel" variant="secondary" size="small" disabled={busy} onPress={onCancel} />
        <PillButton title={copy.submit} variant="primary" size="small" loading={busy} disabled={busy || !text.trim()} onPress={() => void submit()} />
      </View>
    </View>
  );
}
