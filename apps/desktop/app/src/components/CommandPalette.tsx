import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Add01Icon,
  BubbleChatAddIcon,
  Idea01Icon,
  BubbleChatIcon,
  Bug01Icon,
  BubbleChatSearchIcon,
  ChartColumnIcon,
  CodeIcon,
  ComputerTerminal01Icon,
  Copy01Icon,
  FolderAddIcon,
  FolderOpenIcon,
  GitBranchIcon,
  GithubIcon,
  GitPullRequestIcon,
  Link04Icon,
  PencilEdit02Icon,
  Refresh01Icon,
  TimeScheduleIcon,
  FlowConnectionIcon,
  Search01Icon,
  Settings01Icon,
  HardDriveIcon,
  KanbanIcon,
  LibraryIcon,
} from "@hugeicons/core-free-icons";
import { UI_COPY } from "@milagre/shared/model-copy";
import { composerDictationActions } from "../lib/dictation-shortcut";
import { lastDictation } from "../lib/last-dictation";
import { filterCommands, type Command } from "../lib/commands";
import { recentCommandIds, recentCommands, rememberCommand, rememberedId } from "../lib/recent-commands";
import { useShortcutHints } from "../lib/shortcut-hints";
import { shortcutCommand, useShortcutLabel } from "../lib/keybindings";
import type { KeybindingCommandId } from "@milagre/shared/keybindings";
import { ScrollArea } from "./primitives/ScrollArea";
import { ShortcutKeys } from "./primitives/ShortcutKeys";
import { Icon } from "./primitives/Icon";
import { EmptyState } from "./primitives/EmptyState";
import { MenuLabel } from "./primitives/Popover";
import { DURATION, EASE_OUT } from "../lib/ease";
import { MESSAGE_SEARCH_COPY } from "@milagre/shared/message-search-view";
import { MessageFilterBar, useMessageMode } from "./MessageSearchBar";
import type { MessageSearchSource } from "../lib/message-commands";

/** `--duration-fast` and `--ease-enter` from styles.css, for the Web Animations API. */
const DURATION_FAST = DURATION.fast * 1000;
const EASE_ENTER = `cubic-bezier(${EASE_OUT.join(", ")})`;

const icons = {
  add: Add01Icon,
  chat: BubbleChatIcon,
  folder: FolderOpenIcon,
  settings: Settings01Icon,
  git: GitBranchIcon,
  editor: CodeIcon,
  copy: Copy01Icon,
  unread: BubbleChatIcon,
  search: Search01Icon,
  message: BubbleChatSearchIcon,
  reload: Refresh01Icon,
  routines: TimeScheduleIcon,
  library: LibraryIcon,
  canvas: FlowConnectionIcon,
  usage: ChartColumnIcon,
  newChat: PencilEdit02Icon,
  triage: Bug01Icon,
  storage: HardDriveIcon,
  terminal: ComputerTerminal01Icon,
  link: Link04Icon,
  pullRequest: GitPullRequestIcon,
  folderAdd: FolderAddIcon,
  orchestrator: KanbanIcon,
  github: GithubIcon,
  subchat: BubbleChatAddIcon,
  advisor: Idea01Icon,
};

function CommandKeys({ command, hints }: { command: KeybindingCommandId; hints: boolean }) {
  const label = useShortcutLabel(command);
  if (!label) return null;
  return hints ? <ShortcutKeys shortcut={label} /> : <ShortcutKeys shortcut={label} plain className="min-w-12 justify-end text-ink-3" />;
}

function Label({ command }: { command: Command }) {
  if (!command.highlight) return command.label;
  const [start, end] = command.highlight;
  return (
    <>
      {command.label.slice(0, start)}
      <mark className="bg-transparent font-semibold text-ink">{command.label.slice(start, end)}</mark>
      {command.label.slice(end)}
    </>
  );
}

const ENTER_MESSAGES = "search-messages";

export function CommandPalette({
  commands: providedCommands,
  searchMessages,
  searchMessagesAsync,
  messageSearch,
  initialMode = "commands",
  onStartChat,
  onClose,
  onError,
}: {
  commands: Command[];
  searchMessages?: (query: string) => Command[];
  searchMessagesAsync?: (query: string) => Promise<Command[]>;
  /** Explicit message search (⌘⇧K, or the palette's own row): this scope or every Project, archived Chats on request. */
  messageSearch?: MessageSearchSource;
  initialMode?: "commands" | "messages";
  onStartChat?: (query: string) => void;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const [dictationCommands] = useState(dictationCommandsNow);
  const commands = [...providedCommands, ...dictationCommands];
  const [query, setQuery] = useState("");
  const showHints = useShortcutHints();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const executing = useRef(false);
  const animation = useRef<Animation | null>(null);
  const listId = useId();
  // Read once per opening, so a command run from this palette doesn't reshuffle the list under the pointer.
  const [recentIds] = useState(recentCommandIds);
  const typed = query.trim().length > 0;
  const messageMode = useMessageMode(messageSearch, initialMode, query);
  const inMessages = messageMode.mode === "messages";
  const matches = inMessages ? [] : typed ? filterCommands(commands, query) : [...recentCommands(commands, recentIds), ...filterCommands(commands, query)];
  const fallback = useFallbackMessages({
    query,
    on: !inMessages && !matches.some((command) => !command.searchOnly) && typed,
    searchMessages,
    searchMessagesAsync,
  });
  const groups = groupRows(
    inMessages
      ? messageMode.results
      : commandRows({ query, searched: [...matches, ...fallback.messages], searching: fallback.searching, onStartChat, messageSearch: Boolean(messageSearch) }),
  );
  const searching = fallback.searching;
  const results = Array.from(groups.values()).flat();
  const selected = results.find((command) => command.id === selectedId) ?? results[0];
  const selectedIndex = selected ? results.indexOf(selected) : -1;

  useLayoutEffect(() => {
    const previous = document.activeElement;
    const element = dialog.current!;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.showModal();
    animation.current = element.animate(
      [
        { opacity: 0, transform: `translate(-50%, ${reduced ? 0 : 6}px)` },
        { opacity: 1, transform: "translate(-50%, 0px)" },
      ],
      { duration: reduced ? 60 : DURATION_FAST, easing: EASE_ENTER },
    );
    input.current?.focus();
    return () => {
      animation.current?.cancel();
      element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selected?.id, query]);

  function switchMode(next: "commands" | "messages") {
    messageMode.setMode(next);
    setSelectedId(null);
    input.current?.focus();
  }

  function close(command?: Command) {
    if (command?.id === ENTER_MESSAGES) {
      switchMode("messages");
      return;
    }
    if (executing.current) return;
    executing.current = true;
    const element = dialog.current!;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const { opacity, transform } = getComputedStyle(element);
    animation.current?.cancel();
    element.dataset.closing = "true";
    animation.current = element.animate(
      [
        { opacity, transform },
        { opacity: 0, transform: `translate(-50%, ${reduced ? 0 : 6}px)` },
      ],
      { duration: reduced ? 60 : DURATION_FAST, easing: EASE_ENTER, fill: "forwards" },
    );
    void animation.current.finished.then(
      () => {
        onClose();
        if (command && command.id !== "start-chat-with-search" && commands.some((item) => item.id === rememberedId(command)))
          rememberCommand(rememberedId(command));
        if (command)
          window.setTimeout(() => {
            Promise.resolve()
              .then(command.run)
              .catch((error: unknown) => onError(error instanceof Error ? error.message : "Couldn't run this command."));
          }, 0);
      },
      () => {},
    );
  }

  return createPortal(
    <dialog
      ref={dialog}
      aria-label="Command palette"
      className="command-palette fixed m-0 flex max-h-[min(560px,80vh)] w-[min(640px,calc(100vw-32px))] flex-col overflow-hidden rounded-window bg-surface p-0 text-ink shadow-overlay no-drag"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (executing.current) {
          event.preventDefault();
          return;
        }
        if (event.nativeEvent.isComposing) return;
        const pressed = shortcutCommand(event);
        if (pressed === "messages.search" && messageSearch) {
          event.preventDefault();
          switchMode(inMessages ? "commands" : "messages");
        } else if (event.key === "Backspace" && inMessages && !query && event.target === input.current) {
          event.preventDefault();
          switchMode("commands");
        } else if (event.key === "Escape" || pressed === "commandPalette.toggle") {
          event.preventDefault();
          event.stopPropagation();
          close();
        } else if (pressed) {
          const command = commands.find((item) => item.keybinding === pressed);
          if (command) {
            event.preventDefault();
            close(command);
          }
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const next = results[(selectedIndex + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length];
          if (next) setSelectedId(next.id);
        } else if (event.key === "Enter") {
          event.preventDefault();
          if (selected) close(selected);
        } else if (event.key === "Tab") {
          event.preventDefault();
          input.current?.focus();
        }
      }}
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3">
        <Icon icon={inMessages ? BubbleChatSearchIcon : Search01Icon} size={18} className="shrink-0 text-ink-3" />
        <input
          ref={input}
          role="combobox"
          aria-label={inMessages ? "Search messages" : "Search commands, Chats, Projects and messages"}
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={selected ? `${listId}-${selectedIndex}` : undefined}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelectedId(null);
          }}
          placeholder={inMessages ? MESSAGE_SEARCH_COPY.placeholder : "Search commands, Chats and Projects…"}
          className="min-w-0 flex-1 bg-transparent text-15 text-ink outline-none placeholder:text-ink-3"
        />
        {showHints && <ShortcutKeys shortcut="esc" />}
      </div>
      {inMessages && messageSearch && <MessageFilterBar hereLabel={messageSearch.hereLabel} filters={messageMode.filters} onChange={messageMode.setFilters} />}
      <ScrollArea id={listId} role="listbox" aria-label="Commands" className="pt-1.5 pr-0 pb-2 pl-1.5 [--scroll-fade-size:16px]">
        {Array.from(groups, ([group, items]) => (
          <div key={group} role="group" aria-label={group} className="pb-1.5 last:pb-0">
            <div aria-hidden="true">
              <MenuLabel className="pl-2.5">{group}</MenuLabel>
            </div>
            {items.map((command) => (
              <div
                key={command.id}
                id={`${listId}-${results.indexOf(command)}`}
                role="option"
                aria-selected={command.id === selected?.id}
                onPointerMove={() => setSelectedId(command.id)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => close(command)}
                // MenuRow's metrics; the highlight follows the selection (pointer or arrows), so there's no separate hover.
                className={`flex min-h-8 w-full cursor-default items-center gap-2 rounded-inline px-2 text-13 font-medium text-ink active:bg-hover-2 ${command.id === selected?.id ? "bg-hover-2" : ""} ${command.hint && command.id === selected?.id ? "py-1.5" : ""}`}
              >
                <span className="flex size-5 shrink-0 items-center justify-center text-ink-2">
                  <Icon icon={icons[command.icon]} size={16} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate">
                      <Label command={command} />
                    </span>
                    {command.badge && <span className="shrink-0 rounded-full bg-field px-1.5 text-11 font-medium text-ink-3">{command.badge}</span>}
                  </span>
                  {command.hint && command.id === selected?.id && <span className="truncate text-12 font-normal text-ink-3">{command.hint}</span>}
                </span>
                {command.detail && <span className="max-w-[45%] truncate text-11 text-ink-3">{command.detail}</span>}
                {command.keybinding && <CommandKeys command={command.keybinding} hints={showHints} />}
              </div>
            ))}
          </div>
        ))}
        {inMessages ? (
          <MessageStates query={query} mode={messageMode} hasResults={results.length > 0} />
        ) : (
          !results.length && !searching && <EmptyState size="compact" title={`No results for “${query}”`} />
        )}
      </ScrollArea>
      <div className={`flex shrink-0 gap-4 border-t border-line px-4 py-2 text-11 text-ink-3 ${showHints ? "" : "invisible"}`}>
        <span className="inline-flex items-center gap-1.5">{showHints ? <ShortcutKeys shortcut="↑↓" plain /> : "↑ ↓"}Navigate</span>
        <span className="inline-flex items-center gap-1.5">{showHints ? <ShortcutKeys shortcut="↵" plain /> : "↵"}Run</span>
        <span className="ml-auto inline-flex items-center gap-1.5">{showHints ? <ShortcutKeys shortcut="esc" plain /> : "esc"}Close</span>
      </div>
    </dialog>,
    document.body,
  );
}

function MessageStates({ query, mode, hasResults }: { query: string; mode: ReturnType<typeof useMessageMode>; hasResults: boolean }) {
  if (mode.tooShort) return <EmptyState size="compact" title={MESSAGE_SEARCH_COPY.tooShort} />;
  if (mode.error) return <EmptyState size="compact" title={`Couldn't search: ${mode.error}`} />;
  return (
    <>
      {!hasResults && !mode.searching && <EmptyState size="compact" title={MESSAGE_SEARCH_COPY.none(query.trim())} />}
      {mode.failed.length > 0 && (
        <ul role="status" className="px-2.5 pt-1 text-12 text-ink-3">
          {mode.failed.map((line) => (
            <li key={line} className="truncate" title={line}>
              {line}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function dictationCommandsNow(): Command[] {
  const target = composerDictationActions();
  const items: Command[] = [];
  if (target?.insertLast && lastDictation())
    items.push({ id: "insert-last-dictation", group: UI_COPY.currentChat, icon: "copy", label: "Insert last dictation", run: target.insertLast });
  if (target?.vocabulary)
    items.push({ id: "dictation-vocabulary", group: UI_COPY.currentChat, icon: "settings", label: "Project dictation vocabulary", run: target.vocabulary });
  return items;
}

/** Messages under the commands when none match: searched here from a whole state, or by the host for a lean one. */
function useFallbackMessages({
  query,
  on,
  searchMessages,
  searchMessagesAsync,
}: {
  query: string;
  on: boolean;
  searchMessages?: (query: string) => Command[];
  searchMessagesAsync?: (query: string) => Promise<Command[]>;
}) {
  const [found, setFound] = useState<{ query: string; commands: Command[] }>({ query: "", commands: [] });
  const searchHost = on && !searchMessages && searchMessagesAsync && query.trim().length >= 2;
  useEffect(() => {
    if (!searchHost) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      searchMessagesAsync(query).then(
        (commands) => !cancelled && setFound({ query, commands }),
        () => !cancelled && setFound({ query, commands: [] }),
      );
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchHost, query, searchMessagesAsync]);
  if (!on) return { messages: [], searching: false };
  if (searchMessages) return { messages: searchMessages(query), searching: false };
  return { messages: searchHost && found.query === query ? found.commands : [], searching: Boolean(searchHost) && found.query !== query };
}

/** Command mode's rows: the matches, a new Chat with the search when nothing matched, and the way into message search last. */
function commandRows({
  query,
  searched,
  searching,
  onStartChat,
  messageSearch,
}: {
  query: string;
  searched: Command[];
  searching: boolean;
  onStartChat?: (query: string) => void;
  messageSearch: boolean;
}): Command[] {
  const enter: Command[] = messageSearch
    ? [{ id: ENTER_MESSAGES, label: MESSAGE_SEARCH_COPY.enter(query), group: "Messages", icon: "message", keybinding: "messages.search", run: () => {} }]
    : [];
  if (searched.length || searching || !onStartChat || !query.trim()) return [...searched, ...enter];
  const start: Command = {
    id: "start-chat-with-search",
    label: "Start a new Chat with your search",
    group: "New Chat",
    icon: "newChat",
    run: () => onStartChat(query.trim()),
  };
  return [start, ...enter];
}

function groupRows(rows: Command[]) {
  const groups = new Map<string, Command[]>();
  for (const command of rows) {
    const group = groups.get(command.group);
    if (group) group.push(command);
    else groups.set(command.group, [command]);
  }
  return groups;
}
