import { startingProvider } from "@milagre/shared/providers";
import type { AgentCliStatus, PermissionMode } from "@milagre/shared/model";
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { appendQuoteMentions, type ComposerQuote } from "@milagre/shared/prompt-parts";
import type { Attachment } from "./attachments";
import { readPermission, savedChatDefaults, savePermission, useChatDefaultsVersion } from "./hosts-native";
import { createLinkOperations } from "./link-operations";
import { defaultPreferences, type TurnPreferences } from "./turn-options";

/**
 * Drafts, attachments and quotes change on every keystroke, so they live in a context of their own that only the
 * composer reads: typing re-renders the composer, not the Chat around it, which reads them through `readDrafts`.
 */
export function ComposerProvider({ children, cliStatus }: { children: React.ReactNode; cliStatus?: AgentCliStatus | null }) {
  const [linkOperations] = useState(createLinkOperations);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [attachments, setAttachments] = useState<Record<string, Attachment[]>>({});
  const [quotes, setQuotes] = useState<Record<string, ComposerQuote[]>>({});
  const [preferences, setPreferences] = useState<Record<string, TurnPreferences>>({});
  const [compactRequests, setCompactRequests] = useState<Record<string, number>>({});
  const requestCompact = useCallback((chatId: string) => setCompactRequests((current) => ({ ...current, [chatId]: (current[chatId] ?? 0) + 1 })), []);
  const [permission, setPermission] = useState<PermissionMode>("ask");
  useEffect(() => {
    void readPermission().then((saved) => {
      if (saved) setPermission(saved);
    });
  }, []);
  const defaultsVersion = useChatDefaultsVersion();
  useEffect(() => {
    void savedChatDefaults.loadModel();
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the version tracks synchronous reads of the hydrated store
  const modelDefaults = useMemo(savedChatDefaults.readModel, [defaultsVersion]);
  // A saved default on an agent this computer doesn't have (Pi, picked on another computer) starts new Chats elsewhere.
  const defaults = useMemo(() => {
    const saved = { ...defaultPreferences, ...modelDefaults, permissionMode: permission };
    const provider = startingProvider(saved.provider, cliStatus);
    return provider === saved.provider ? saved : { ...saved, provider, model: "", fastMode: false, ultracode: false };
  }, [modelDefaults, permission, cliStatus]);
  const setDefaultModel = useCallback((choice: TurnPreferences) => {
    void savedChatDefaults.saveModel(choice);
  }, []);
  const setDefaultPermission = useCallback((mode: PermissionMode) => {
    setPermission(mode);
    void savePermission(mode);
  }, []);
  const held = useMemo(() => ({ drafts, attachments, quotes }), [drafts, attachments, quotes]);
  const latest = useRef(held);
  useLayoutEffect(() => {
    latest.current = held;
  }, [held]);
  const readDrafts = useCallback(() => latest.current, []);
  const addQuotes = useCallback((chatId: string, added: readonly ComposerQuote[]) => {
    if (!added.length) return;
    const held = latest.current.quotes[chatId] || [];
    const draft = latest.current.drafts[chatId] || "";
    setQuotes((current) => ({ ...current, [chatId]: [...held, ...added] }));
    setDrafts((current) => ({ ...current, [chatId]: appendQuoteMentions(draft, held.length, added.length) }));
  }, []);
  const value = useMemo(
    () => ({
      setDrafts,
      setAttachments,
      setQuotes,
      addQuotes,
      readDrafts,
      preferences,
      setPreferences,
      defaults,
      setDefaultPermission,
      setDefaultModel,
      linkOperations,
      compactRequests,
      requestCompact,
    }),
    [readDrafts, addQuotes, preferences, defaults, setDefaultPermission, setDefaultModel, linkOperations, compactRequests, requestCompact],
  );
  return (
    <ComposerContext.Provider value={value}>
      <ComposerDraftsContext.Provider value={held}>{children}</ComposerDraftsContext.Provider>
    </ComposerContext.Provider>
  );
}
type ComposerDrafts = {
  drafts: Record<string, string>;
  attachments: Record<string, Attachment[]>;
  /** Passages quoted from the transcript, kept beside each Chat's draft until it is sent. */
  quotes: Record<string, ComposerQuote[]>;
};
type Composer = {
  linkOperations: ReturnType<typeof createLinkOperations>;
  /** The last permission mode picked starts every Chat, as desktop's default does, and survives a relaunch. */
  defaults: TurnPreferences;
  setDefaultModel: (choice: TurnPreferences) => void;
  setDefaultPermission: (mode: PermissionMode) => void;
  setDrafts: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setAttachments: React.Dispatch<React.SetStateAction<Record<string, Attachment[]>>>;
  setQuotes: React.Dispatch<React.SetStateAction<Record<string, ComposerQuote[]>>>;
  /** Quotes a passage into a Chat's draft: a `[Quote #N]` token on a new line, ready for the comment on it. */
  addQuotes: (chatId: string, quotes: readonly ComposerQuote[]) => void;
  /** The drafts as they stand now, for a send or a pick: reading them this way doesn't re-render on each keystroke. */
  readDrafts: () => ComposerDrafts;
  preferences: Record<string, TurnPreferences>;
  setPreferences: React.Dispatch<React.SetStateAction<Record<string, TurnPreferences>>>;
  /** How many times Compact now was pressed per chat key; the chat screen acts on each change. */
  compactRequests: Record<string, number>;
  requestCompact: (chatId: string) => void;
};
const ComposerContext = createContext<Composer | null>(null);
const ComposerDraftsContext = createContext<ComposerDrafts | null>(null);
export function useComposer() {
  const composer = useContext(ComposerContext);
  if (!composer) throw new Error("SessionProvider is required");
  return composer;
}
export function useComposerDrafts() {
  const held = useContext(ComposerDraftsContext);
  if (!held) throw new Error("SessionProvider is required");
  return held;
}
