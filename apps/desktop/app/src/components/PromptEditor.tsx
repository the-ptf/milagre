import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ClipboardEvent, KeyboardEvent, Ref } from "react";
import { createPortal } from "react-dom";
import { ArrowRightToLineIcon } from "@hugeicons/core-free-icons";
import { Icon } from "./primitives/Icon";
import type { ComposerQuote, PromptPart } from "@milagre/shared/prompt-parts";
import {
  caretStep,
  createEditHistory,
  deleteBackward,
  deleteForward,
  domOffsetToText,
  editorLayout,
  FILLER,
  markFiller,
  replaceRange,
  textOf,
  textOffsetToDom,
  type EditKind,
  type EditResult,
} from "../lib/editor-model";
import { useChatMentions, useMentionComputers } from "./ChatMentions";
import { ChatChip, ComputerChip, FileChip, ImageChip, ProjectChip, SkillChip } from "./PromptChip";
import { QuoteChip } from "./QuoteChips";
import { AngeloChip } from "./orchestrator/AngeloChip";

export type PromptEditorHandle = {
  focus(): void;
  setSelection(start: number, end?: number): void;
  getSelection(): { start: number; end: number };
  isCaretOnFirstLine(): boolean;
  isCaretOnLastLine(): boolean;
  readonly root: HTMLDivElement | null;
};

interface PromptEditorProps {
  value: string;
  /** `replay`: undo or redo put back a draft the field had before. */
  onChange(value: string, caret: number, replay?: boolean): void;
  parts: PromptPart[];
  quotes?: readonly ComposerQuote[];
  placeholder: string;
  suggestion?: string;
  disabled: boolean;
  maxHeight: number;
  onKeyDown(event: KeyboardEvent<HTMLDivElement>): void;
  onPaste(event: ClipboardEvent<HTMLDivElement>): void;
  onSelect(caret: number): void;
  skillDescriptions: ReadonlyMap<string, string>;
  onOpenImage?(index: number): void;
  resetKey?: string;
  provisional?: { start: number; end: number } | null;
  label?: string;
  className?: string;
  ref?: Ref<PromptEditorHandle>;
}

type Selection = { start: number; end: number };
type Chip = { key: string; host: HTMLSpanElement; part: Exclude<PromptPart, { kind: "text" }> };

/**
 * Whether the caret at `offset` sits on the top (`up`) or bottom row of the text as it wraps on screen, so Up and Down
 * move the caret through a wrapped paragraph before they recall sent prompts. Null when the browser can't measure it
 * (no layout, a caret box with no height), so callers fall back to counting line breaks.
 */
function caretOnEdgeRow(root: HTMLElement | null, offset: number, up: boolean): boolean | null {
  if (!root || !root.isConnected) return null;
  const point = textOffsetToDom(root, offset);
  if (!point.node) return null;
  const node = point.node as Node;
  const caret = document.createRange();
  caret.setStart(node, point.offset);
  caret.collapse(true);
  // A caret between elements (before a chip) has no box of its own: measure the node beside it.
  const box = [...caret.getClientRects()].find((rect) => rect.height > 0) ?? besideBox(node, point.offset);
  const all = document.createRange();
  all.selectNodeContents(root);
  const rows = [...all.getClientRects()].filter((rect) => rect.height > 0);
  if (!box || rows.length === 0) return null;
  const top = Math.min(...rows.map((rect) => rect.top));
  const bottom = Math.max(...rows.map((rect) => rect.bottom));
  return up ? box.top < top + box.height / 2 : box.bottom > bottom - box.height / 2;
}

/** The box of the node after an element boundary (its first row), else of the node before it (its last row). */
function besideBox(node: Node, offset: number): DOMRect | undefined {
  if (node.nodeType !== Node.ELEMENT_NODE) return undefined;
  const boxes = (child: ChildNode | undefined) => {
    if (!child) return [];
    const range = document.createRange();
    range.selectNode(child);
    return [...range.getClientRects()].filter((rect) => rect.height > 0);
  };
  return boxes(node.childNodes[offset])[0] ?? boxes(node.childNodes[offset - 1]).at(-1);
}

const DELETE_RANGE_TYPES = new Set([
  "deleteWordBackward",
  "deleteWordForward",
  "deleteSoftLineBackward",
  "deleteSoftLineForward",
  "deleteHardLineBackward",
  "deleteHardLineForward",
  "deleteEntireSoftLine",
  "deleteContent",
  "deleteByCut",
]);

function plainText(data: DataTransfer | null): string {
  if (!data) return "";
  let text = data.getData("text/plain");
  if (!text) {
    const html = data.getData("text/html");
    if (html) text = new DOMParser().parseFromString(html, "text/html").body.textContent ?? "";
  }
  return text.replace(/\r\n?/g, "\n");
}

/**
 * The composer's prompt field: a contenteditable that shows skills and files as atomic chips while the draft stays a
 * plain string. Every edit goes through `beforeinput` against the string and the DOM is rendered again from it, so the
 * two never drift; only an IME composition edits the DOM directly, and it is read back once when it ends. Undo is the
 * editor's own (the browser's would undo the re-rendering, not the edit).
 */
export function PromptEditor({
  value,
  onChange,
  parts,
  quotes,
  placeholder,
  suggestion,
  disabled,
  maxHeight,
  onKeyDown,
  onPaste,
  onSelect,
  skillDescriptions,
  onOpenImage,
  resetKey,
  provisional = null,
  label = "Prompt",
  className = "",
  ref,
}: PromptEditorProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [history] = useState(() => createEditHistory());
  const [chips, setChips] = useState<Chip[]>([]);
  const [composing, setComposing] = useState(false);
  // Bumped to render the DOM again from the draft, after a composition or an edit made behind the editor's back.
  const [renders, setRenders] = useState(0);

  const live = useRef({ value, parts, onChange, onSelect, disabled });
  live.current = { value, parts, onChange, onSelect, disabled };
  const emitted = useRef<string | null>(null);
  const shown = useRef(value);
  const selection = useRef<Selection>({ start: value.length, end: value.length });
  // Where the caret goes once the DOM shows the next draft.
  const pending = useRef<Selection | null>({ start: value.length, end: value.length });
  const composition = useRef<{ value: string; range: Selection } | null>(null);
  const dragged = useRef<Selection | null>(null);
  const pointerDown = useRef(false);
  // The selection this editor last put in the DOM; its own selectionchange isn't the user moving the caret.
  const placed = useRef<Selection | null>(null);
  const hosts = useRef(new Map<string, HTMLSpanElement>());

  const layout = useMemo(() => editorLayout(value, parts, provisional), [value, parts, provisional]);
  const signature = JSON.stringify(layout);

  function focused() {
    return document.activeElement === rootRef.current;
  }

  function readSelection(): Selection {
    const root = rootRef.current;
    const current = window.getSelection();
    if (!root || !focused() || !current || current.rangeCount === 0 || !current.anchorNode || !root.contains(current.anchorNode)) return selection.current;
    const anchor = domOffsetToText(root, current.anchorNode, current.anchorOffset);
    const focus = current.focusNode ? domOffsetToText(root, current.focusNode, current.focusOffset) : anchor;
    return { start: Math.min(anchor, focus), end: Math.max(anchor, focus) };
  }

  function placeSelection(next: Selection) {
    const root = rootRef.current;
    const length = live.current.value.length;
    const clamped = { start: Math.max(0, Math.min(next.start, length)), end: Math.max(0, Math.min(next.end, length)) };
    selection.current = clamped;
    if (!root || !focused()) return;
    placed.current = clamped;
    const start = textOffsetToDom(root, clamped.start);
    const end = clamped.end === clamped.start ? start : textOffsetToDom(root, clamped.end);
    const range = document.createRange();
    range.setStart(start.node as Node, start.offset);
    range.setEnd(end.node as Node, end.offset);
    const current = window.getSelection();
    current?.removeAllRanges();
    current?.addRange(range);
    revealCaret(root, range);
  }

  function emit(next: string, caret: number, replay = false) {
    pending.current = { start: caret, end: caret };
    selection.current = { start: caret, end: caret };
    if (next === live.current.value) {
      placeSelection(pending.current);
      pending.current = null;
      return;
    }
    emitted.current = next;
    live.current.onChange(next, caret, replay);
  }

  function commit(result: EditResult | null, kind: EditKind, before: Selection) {
    if (!result || live.current.disabled) return;
    history.record({ value: live.current.value, caret: before.start }, result.chip ? "chip" : kind);
    emit(result.value, result.caret);
  }

  function step(direction: "undo" | "redo") {
    const current = { value: live.current.value, caret: readSelection().start };
    const next = direction === "undo" ? history.undo(current) : history.redo(current);
    if (next) emit(next.value, next.caret, true);
  }

  // A new draft from outside is one undo step; an emptied draft (sent, cleared) starts over. The caret goes to the end,
  // as a textarea's does, unless the composer places it.
  useLayoutEffect(() => {
    const previous = shown.current;
    shown.current = value;
    if (previous === value) return;
    if (emitted.current === value) {
      emitted.current = null;
      return;
    }
    emitted.current = null;
    if (value) history.record({ value: previous, caret: selection.current.start }, "chip");
    else history.clear();
    pending.current ??= { start: value.length, end: value.length };
  }, [value, history]);

  const historyKey = useRef(resetKey);
  useLayoutEffect(() => {
    if (historyKey.current === resetKey) return;
    historyKey.current = resetKey;
    history.clear();
    emitted.current = null;
    pending.current = { start: value.length, end: value.length };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only a Chat switch resets the caret.
  }, [resetKey, history]);

  // Render the DOM from the draft, then put the caret back.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || composition.current) return;
    const restore = pending.current ?? (focused() ? readSelection() : selection.current);
    pending.current = null;
    const reuse = hosts.current;
    const nextHosts = new Map<string, HTMLSpanElement>();
    const nextChips: Chip[] = [];
    const seen = new Map<string, number>();
    const nodes = layout.map((piece) => {
      if (piece.kind === "text") {
        const text = document.createTextNode(piece.text);
        if (!piece.provisional) return text;
        const tail = document.createElement("span");
        tail.dataset.provisional = "";
        tail.className = "rounded-inline bg-hover text-ink-2";
        tail.append(text);
        return tail;
      }
      if (piece.kind === "break") return document.createElement("br");
      if (piece.kind === "filler") {
        const filler = document.createTextNode(FILLER);
        markFiller(filler);
        return filler;
      }
      const base = `${piece.part.kind}:${piece.part.text}`;
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      const key = `${base}#${count}`;
      let host = reuse.get(key);
      if (!host) {
        host = document.createElement("span");
        host.contentEditable = "false";
        host.dataset.chip = "";
        host.dataset.text = piece.part.text;
      }
      nextHosts.set(key, host);
      nextChips.push({ key, host, part: piece.part });
      return host;
    });
    hosts.current = nextHosts;
    placeChildren(root, nodes);
    setChips((current) => (current.length === nextChips.length && current.every((chip, index) => chip.host === nextChips[index]?.host) ? current : nextChips));
    placeSelection(restore);
    if (restore.start === value.length && restore.end === value.length) root.scrollTop = root.scrollHeight;
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `signature` stands for `layout`.
  }, [signature, renders, resetKey]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const end = live.current.value.length;
    if (root && selection.current.start === end && selection.current.end === end) root.scrollTop = root.scrollHeight;
  }, [className, maxHeight]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const beforeInput = (event: InputEvent) => {
      // A composition edits the DOM itself; it is read back when it ends.
      if (event.isComposing || event.inputType === "insertCompositionText" || composition.current) return;
      event.preventDefault();
      if (live.current.disabled) return;
      const { value: draft, parts: current } = live.current;
      const before = readSelection();
      const target = event.getTargetRanges()[0];
      const targetRange = target
        ? {
            start: domOffsetToText(root, target.startContainer, target.startOffset),
            end: domOffsetToText(root, target.endContainer, target.endOffset),
          }
        : before;
      const type = event.inputType;
      if (type === "insertText") return commit(replaceRange(draft, current, before.start, before.end, event.data ?? ""), "type", before);
      if (type === "insertReplacementText") {
        const text = event.data ?? event.dataTransfer?.getData("text/plain") ?? "";
        return commit(replaceRange(draft, current, targetRange.start, targetRange.end, text), "other", before);
      }
      if (type === "insertLineBreak" || type === "insertParagraph") return commit(replaceRange(draft, current, before.start, before.end, "\n"), "type", before);
      if (type === "insertFromPaste" || type === "insertFromYank" || type === "insertFromPasteAsQuotation")
        return commit(replaceRange(draft, current, before.start, before.end, plainText(event.dataTransfer)), "paste", before);
      if (type === "deleteByDrag") {
        dragged.current = targetRange.start === targetRange.end ? before : targetRange;
        return;
      }
      if (type === "insertFromDrop") {
        const text = plainText(event.dataTransfer);
        const source = dragged.current;
        dragged.current = null;
        if (!text) return;
        let at = targetRange.start;
        let base = draft;
        let baseParts = current;
        if (source && source.start !== source.end && (at <= source.start || at >= source.end)) {
          const removed = replaceRange(draft, current, source.start, source.end, "");
          if (at >= source.end) at -= draft.length - removed.value.length;
          base = removed.value;
          baseParts = [{ kind: "text", text: base }];
        }
        return commit(replaceRange(base, baseParts, at, at, text), "paste", before);
      }
      if (type === "deleteContentBackward") return commit(deleteBackward(draft, current, before.start, before.end), "delete", before);
      if (type === "deleteContentForward") return commit(deleteForward(draft, current, before.start, before.end), "delete", before);
      if (DELETE_RANGE_TYPES.has(type)) {
        const range = before.start !== before.end ? before : targetRange;
        if (range.start === range.end) return;
        return commit(replaceRange(draft, current, range.start, range.end, ""), "delete", before);
      }
      if (type === "historyUndo") return step("undo");
      if (type === "historyRedo") return step("redo");
    };
    const compositionStart = () => {
      composition.current = { value: live.current.value, range: readSelection() };
      setComposing(true);
    };
    const compositionEnd = (event: CompositionEvent) => {
      const started = composition.current;
      composition.current = null;
      setComposing(false);
      if (!started) return;
      let next = textOf(root);
      let caret = readSelection().start;
      if (next === started.value && event.data) {
        const result = replaceRange(started.value, live.current.parts, started.range.start, started.range.end, event.data);
        next = result.value;
        caret = result.caret;
      }
      if (next !== started.value && !live.current.disabled) {
        history.record({ value: started.value, caret: started.range.start }, "type");
        emit(next, caret);
      } else pending.current = started.range;
      setRenders((count) => count + 1);
    };
    const input = (event: Event) => {
      if (composition.current || (event as InputEvent).inputType === "insertCompositionText") return;
      const next = textOf(root);
      if (next !== live.current.value && !live.current.disabled) {
        history.record({ value: live.current.value, caret: selection.current.start }, "other");
        emit(next, readSelection().start);
      }
      setRenders((count) => count + 1);
    };
    const selectionChange = () => {
      // Until the DOM shows a draft this editor handed out, the DOM's selection is about the old one.
      if (composition.current || !focused() || emitted.current !== null) return;
      const next = readSelection();
      const own = placed.current;
      placed.current = null;
      // A caret the editor placed (after a draft set from outside) isn't the user moving it: a restored "/undo" must
      // not open the slash menu, as a textarea's value change doesn't.
      if (own && own.start === next.start && own.end === next.end) return;
      pending.current = null;
      if (next.start === selection.current.start && next.end === selection.current.end) return;
      selection.current = next;
      live.current.onSelect(next.start);
    };
    // Tools that drive a textarea read and set `.value`; the field answers the same way.
    Object.defineProperty(root, "value", {
      configurable: true,
      get: () => live.current.value,
      set: (next: unknown) => {
        if (live.current.disabled) return;
        const text = String(next ?? "");
        history.record({ value: live.current.value, caret: selection.current.start }, "other");
        emit(text, text.length);
      },
    });
    root.addEventListener("beforeinput", beforeInput);
    root.addEventListener("compositionstart", compositionStart);
    root.addEventListener("compositionend", compositionEnd);
    root.addEventListener("input", input);
    document.addEventListener("selectionchange", selectionChange);
    return () => {
      root.removeEventListener("beforeinput", beforeInput);
      root.removeEventListener("compositionstart", compositionStart);
      root.removeEventListener("compositionend", compositionEnd);
      root.removeEventListener("input", input);
      document.removeEventListener("selectionchange", selectionChange);
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- reads the latest props through `live`.
  }, [history]);

  useImperativeHandle(
    ref,
    () => ({
      focus() {
        rootRef.current?.focus();
        placeSelection(selection.current);
      },
      setSelection(start: number, end = start) {
        pending.current = { start, end };
        placeSelection({ start, end });
      },
      getSelection: readSelection,
      isCaretOnFirstLine() {
        const { start, end } = readSelection();
        return start === end && !live.current.value.slice(0, start).includes("\n") && (caretOnEdgeRow(rootRef.current, start, true) ?? true);
      },
      isCaretOnLastLine() {
        const { start, end } = readSelection();
        return start === end && !live.current.value.slice(end).includes("\n") && (caretOnEdgeRow(rootRef.current, end, false) ?? true);
      },
      get root() {
        return rootRef.current;
      },
    }),
    [],
  );

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    onKeyDown(event);
    if (event.defaultPrevented || event.nativeEvent.isComposing || composition.current) return;
    const mod = event.metaKey || event.ctrlKey;
    if (mod && !event.altKey && event.key.toLowerCase() === "z") {
      event.preventDefault();
      step(event.shiftKey ? "redo" : "undo");
    } else if (event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "y") {
      event.preventDefault();
      step("redo");
    } else if (!mod && !event.altKey && !event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      const { start, end } = readSelection();
      const left = event.key === "ArrowLeft";
      const caret = start !== end ? (left ? start : end) : caretStep(live.current.value, live.current.parts, start, left ? -1 : 1);
      placeSelection({ start: caret, end: caret });
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    onPaste(event);
    if (event.defaultPrevented) return;
    event.preventDefault();
    const text = plainText(event.clipboardData);
    if (!text) return;
    const before = readSelection();
    commit(replaceRange(live.current.value, live.current.parts, before.start, before.end, text), "paste", before);
  }

  function copySelection(event: ClipboardEvent<HTMLDivElement>, cut: boolean) {
    const before = readSelection();
    if (before.start === before.end) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", live.current.value.slice(before.start, before.end));
    if (cut) commit(replaceRange(live.current.value, live.current.parts, before.start, before.end, ""), "other", before);
  }

  return (
    <div className="relative min-w-0 w-full">
      <div
        ref={rootRef}
        data-prompt-editor
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        aria-placeholder={suggestion ? `Suggested: ${suggestion}. Tab to use it.` : placeholder}
        aria-disabled={disabled || undefined}
        contentEditable={!disabled}
        spellCheck
        tabIndex={disabled ? -1 : 0}
        onKeyDown={handleKeyDown}
        onPointerDown={() => {
          pointerDown.current = true;
        }}
        onFocus={() => {
          // Focus from code (a shortcut, a closed find bar) comes back to the caret; a click places its own.
          if (!pointerDown.current) placeSelection(selection.current);
          pointerDown.current = false;
        }}
        onBlur={() => {
          pointerDown.current = false;
        }}
        onPaste={handlePaste}
        onCopy={(event) => copySelection(event, false)}
        onCut={(event) => copySelection(event, true)}
        // A text field scrolls itself like the textarea it replaces (caret into view, no edge fade over the text), so not ScrollArea.
        style={{ maxHeight, overflowY: "auto" }}
        className={`${className} relative block min-w-0 w-full whitespace-pre-wrap text-ink caret-ink outline-none [overflow-wrap:anywhere]`}
      />
      {!value && !composing && (
        <div
          data-prompt-suggestion={suggestion ? "" : undefined}
          aria-hidden
          className={`${className} pointer-events-none absolute inset-0 overflow-hidden text-ink-3`}
        >
          {suggestion ? (
            <>
              {suggestion}
              <span className="ml-2 inline-flex translate-y-[-1px] items-center gap-1 rounded-control border border-line-strong px-1.5 align-middle text-12 leading-5 font-medium text-ink-3">
                <Icon icon={ArrowRightToLineIcon} size={12} />
                Tab
              </span>
            </>
          ) : (
            placeholder
          )}
        </div>
      )}
      {chips.map((chip) =>
        createPortal(<EditorChip part={chip.part} skillDescriptions={skillDescriptions} quotes={quotes} onOpenImage={onOpenImage} />, chip.host, chip.key),
      )}
    </div>
  );
}

function EditorChip({
  part,
  skillDescriptions,
  quotes,
  onOpenImage,
}: Pick<PromptEditorProps, "skillDescriptions" | "quotes" | "onOpenImage"> & {
  part: Exclude<PromptPart, { kind: "text" }>;
}) {
  const mentions = useChatMentions();
  const mentionComputers = useMentionComputers();
  if (part.kind === "skill") return <SkillChip name={part.name} description={skillDescriptions.get(part.name.toLowerCase())} />;
  if (part.kind === "chat") return <ChatChip title={mentions.chats.find((chat) => chat.id === part.id)?.title ?? "Chat"} />;
  if (part.kind === "project") return <ProjectChip name={part.name} />;
  if (part.kind === "orchestrator") return <AngeloChip />;
  if (part.kind === "computer")
    return <ComputerChip name={part.name} online={mentionComputers.find((computer) => computer.name.toLowerCase() === part.name.toLowerCase())?.online} />;
  if (part.kind === "quote") return <QuoteChip index={part.index} quote={quotes?.[part.index - 1]} />;
  if (part.kind === "image") return <ImageChip index={part.index} onOpen={onOpenImage?.bind(null, part.index)} />;
  return <FileChip path={part.path} />;
}

/**
 * Makes `nodes` the children of `root`, in order, without taking out a node that is already there. A chip taken out and
 * put back loses `:hover` until the pointer moves, so `replaceChildren` made the chip under a resting pointer flash its
 * hover border on every keystroke.
 */
function placeChildren(root: Node, nodes: readonly Node[]) {
  const keep = new Set(nodes);
  for (let child = root.firstChild, next: ChildNode | null; child; child = next) {
    next = child.nextSibling;
    if (!keep.has(child)) child.remove();
  }
  let at = root.firstChild;
  for (const node of nodes) {
    if (node === at) at = at.nextSibling;
    else root.insertBefore(node, at);
  }
}

// Programmatic selection doesn't scroll a capped field; keep the caret in view.
function revealCaret(root: HTMLElement, range: Range) {
  if (root.scrollHeight <= root.clientHeight) return;
  let rect = range.getClientRects()[0];
  // On an empty line the caret sits before a BR, and Chromium gives that collapsed range no rectangle.
  // The BR measures this line; its container would measure the whole field and leave the caret offscreen.
  if (!rect && range.collapsed && range.startContainer instanceof Element) {
    const next = range.startContainer.childNodes[range.startOffset];
    if (next instanceof HTMLBRElement) rect = next.getBoundingClientRect();
  }
  if (!rect) return;
  const box = root.getBoundingClientRect();
  if (rect.bottom > box.bottom) root.scrollTop += rect.bottom - box.bottom;
  else if (rect.top < box.top) root.scrollTop -= box.top - rect.top;
}
