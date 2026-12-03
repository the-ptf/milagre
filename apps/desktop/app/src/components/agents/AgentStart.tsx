import { useEffect, useState } from "react";
import { AGENT_START_EVENT } from "../../lib/chat-branch-events";
import { Add01Icon, BubbleChatAddIcon, Idea01Icon } from "@hugeicons/core-free-icons";
import { projectOfKey } from "@milagre/shared/agent-runs";
import { AGENT_START, agentStartProvider, agentStartProviders, type AgentStartKind } from "@milagre/shared/agents-pill";
import type { AgentModels, ModelProvider } from "@milagre/shared/model";
import { providerName } from "@milagre/shared/providers";
import { ipcErrorMessage } from "@milagre/shared/result";
import { bridgeForKey } from "../../lib/computer-bridge";
import { ProviderLogo } from "../ProviderLogo";
import { Button, IconButton } from "../primitives/Button";
import { Chip } from "../primitives/Chip";
import { FIELD_AREA } from "../primitives/Field";
import { InlineError } from "../primitives/InlineError";
import { MenuRow } from "../primitives/Popover";
import Tooltip from "../primitives/Tooltip";

export type AgentStartMode = "menu" | AgentStartKind | null;

const ICONS = { subchat: BubbleChatAddIcon, advisor: Idea01Icon };

/** The + menu's state for the Agents pill of `chatKey`; the palette's New Subchat and Ask an advisor open it through `onOpen`. */
export function useAgentStartMode(chatKey: string | null | undefined, onOpen: () => void) {
  const [mode, setMode] = useState<AgentStartMode>(null);
  useEffect(() => {
    if (!chatKey) return;
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ chatId: string; kind: AgentStartKind }>).detail;
      if (detail?.chatId !== chatKey) return;
      setMode(detail.kind);
      onOpen();
    };
    window.addEventListener(AGENT_START_EVENT, listener);
    return () => window.removeEventListener(AGENT_START_EVENT, listener);
  }, [chatKey, onOpen]);
  return { mode, set: setMode, toggle: () => setMode((current) => (current ? null : "menu")) };
}

export function AgentStartButton({ mode, onToggle }: { mode: AgentStartMode; onToggle: () => void }) {
  return (
    <Tooltip label="Start an agent">
      <IconButton
        label="Start an agent"
        icon={Add01Icon}
        size={24}
        aria-expanded={mode !== null}
        data-agent-start-toggle
        onClick={onToggle}
        className="-my-1"
      />
    </Tooltip>
  );
}

/** The Agents pill's + menu, open in place of its list: New Subchat or Ask an advisor, then a short form for the task. */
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
  onStarted: (kind: AgentStartKind, chatKey?: string) => void;
}) {
  if (mode !== "menu")
    return <AgentStartForm key={mode} chatKey={chatKey} kind={mode} chatProvider={chatProvider} onCancel={() => onMode(null)} onStarted={onStarted} />;
  return (
    <div role="menu" aria-label="Start an agent" data-agent-start-menu className="flex flex-col gap-0.5 px-1.5 pb-1.5">
      {(["subchat", "advisor"] as const).map((kind) => (
        <MenuRow
          key={kind}
          icon={ICONS[kind]}
          title={AGENT_START[kind].title}
          subtitle={AGENT_START[kind].subtitle}
          data-agent-start={kind}
          onClick={() => onMode(kind)}
        />
      ))}
    </div>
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
  onStarted: (kind: AgentStartKind, chatKey?: string) => void;
}) {
  const [text, setText] = useState("");
  const [models, setModels] = useState<AgentModels | null>(null);
  const [picked, setPicked] = useState<ModelProvider>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const load = async () => {
      const next = await bridgeForKey(chatKey).getModels(projectOfKey(chatKey));
      if (live) setModels(next);
    };
    load().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [chatKey]);
  const offered = agentStartProviders(kind, models);
  const provider = picked ?? agentStartProvider(kind, chatProvider, offered);
  const copy = AGENT_START[kind];
  const submit = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setError("");
    try {
      const bridge = bridgeForKey(chatKey);
      if (kind === "subchat") onStarted(kind, (await bridge.createSubchat(chatKey, { body, ...(provider ? { provider } : {}) })).chatKey);
      else {
        await bridge.createAdvisor(chatKey, { prompt: body, ...(provider ? { provider } : {}) });
        onStarted(kind);
      }
    } catch (failure) {
      setError(ipcErrorMessage(failure));
      setBusy(false);
    }
  };
  return (
    <form
      data-agent-start-form={kind}
      className="flex flex-col gap-2 px-2 pb-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <textarea
        autoFocus
        data-autofocus
        rows={3}
        aria-label={copy.placeholder}
        placeholder={copy.placeholder}
        value={text}
        disabled={busy}
        className={`${FIELD_AREA} resize-none`}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onCancel();
          }
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void submit();
          }
        }}
      />
      {offered.length > 1 && (
        <div role="radiogroup" aria-label="Provider" className="flex flex-wrap gap-1">
          {offered.map((each) => (
            <Chip
              key={each}
              variant="filter"
              checked={each === provider}
              disabled={busy}
              icon={<ProviderLogo provider={each} size={12} className={each === provider ? "text-on-ink" : "text-ink-2"} mono />}
              onClick={() => setPicked(each)}
            >
              {providerName(each)}
            </Chip>
          ))}
        </div>
      )}
      {error && <InlineError>{error}</InlineError>}
      <div className="flex justify-end gap-1.5">
        <Button size={28} variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button size={28} type="submit" disabled={busy || !text.trim()}>
          {copy.submit}
        </Button>
      </div>
    </form>
  );
}
