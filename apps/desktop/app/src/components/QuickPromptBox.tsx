import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { ArrowUp02Icon, Attachment01Icon, AudioWave01Icon } from "@hugeicons/core-free-icons";
import { inkOnMascot } from "@milagre/shared/orchestrator";
import { shortcutCommand } from "../lib/keybindings";
import { caretPoint, type ScreenPoint } from "../lib/orchestrator-board";
import { Attachments } from "./Attachments";
import { PromptMenuFrame } from "./composer/PromptMenu";
import { AngeloPromptField } from "./orchestrator/AngeloPromptField";
import { useImageChips } from "./orchestrator/use-image-chips";
import { useComposerVideos, type QuickVideo } from "./orchestrator/ComposerVideos";
import type { PromptEditorHandle } from "./PromptEditor";
import { Icon } from "./primitives/Icon";
import { InlineError } from "./primitives/InlineError";
import Tooltip from "./primitives/Tooltip";
import { FileDropOverlay, useFileDropZone } from "./FileDropZone";
import { PILL_BUTTON, PillMic, usePillDictation } from "./PillDictation";
import { useQuickImages, type QuickImage } from "./useQuickImages";

const MAX_HEIGHT = 160;

let measure: CanvasRenderingContext2D | null = null;
function charWidth(field: HTMLTextAreaElement) {
  measure ??= document.createElement("canvas").getContext("2d");
  if (!measure) return 8;
  measure.font = getComputedStyle(field).font;
  return measure.measureText("abcdefghijklmnopqrstuvwxyz ").width / 27;
}

const drafts = new Map<string, string>();

/** Where the caret is on screen in a rich field, from the browser's own selection. */
function selectionPoint(): ScreenPoint | null {
  const range = window.getSelection()?.rangeCount ? window.getSelection()?.getRangeAt(0) : null;
  const rect = range?.getClientRects()[0] ?? range?.getBoundingClientRect();
  return rect && (rect.width || rect.height) ? { x: rect.left, y: rect.top + rect.height / 2 } : null;
}

function dropFiles(event: DragEvent<HTMLElement>, take: (files: File[]) => void) {
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  take(Array.from(event.dataTransfer.files));
}

/** Grows a textarea with its text, and whether the pill's field has wrapped onto a line of its own. */
function useWrapped(text: string, fieldNode: () => HTMLElement | null) {
  const [wrapped, setWrapped] = useState(false);
  const wrapAt = useRef<number | null>(null);
  useLayoutEffect(() => {
    const node = fieldNode();
    if (!node) return;
    if (node instanceof HTMLTextAreaElement) {
      node.style.height = "auto";
      node.style.height = `${Math.min(node.scrollHeight, MAX_HEIGHT)}px`;
    }
    const style = getComputedStyle(node);
    const lines = (node.scrollHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / (parseFloat(style.lineHeight) || 22);
    if (wrapAt.current === null ? lines > 1.5 : text.length < wrapAt.current) {
      wrapAt.current = wrapAt.current === null ? text.length : null;
      setWrapped(wrapAt.current !== null);
    }
  }, [text, wrapped]);
  return wrapped;
}

/** Drops on the pill itself, or with `zone` anywhere on it, drawn over the zone while files hover it. */
function usePillDrop(
  zone: HTMLElement | null | undefined,
  take: (files: File[]) => void,
  focus: () => void,
  onDragOver: (event: DragEvent<HTMLElement>) => void,
  videos: boolean,
  sending: boolean,
) {
  const over = useFileDropZone(zone ?? null, (files) => {
    if (sending) return;
    take(files);
    focus();
  });
  return {
    frame: zone ? {} : { onDragOver, onDrop: (event: DragEvent<HTMLElement>) => dropFiles(event, take) },
    overlay: <FileDropOverlay zone={zone ?? null} over={over && !sending} label={videos ? "Drop photos or videos" : "Drop photos"} />,
  };
}

function PillAttach({ videos, disabled, onFiles }: { videos: boolean; disabled: boolean; onFiles: (files: File[]) => void }) {
  const files = useRef<HTMLInputElement>(null);
  const label = videos ? "Attach photos or videos" : "Attach photos";
  return (
    <>
      <input
        ref={files}
        type="file"
        accept={videos ? "image/*,video/*" : "image/*"}
        multiple
        hidden
        onChange={(event) => {
          onFiles(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />
      <Tooltip label={label}>
        <button
          type="button"
          aria-label={label}
          disabled={disabled}
          onClick={() => files.current?.click()}
          className={`${PILL_BUTTON} text-ink-3 transition-colors enabled:hover:bg-hover enabled:hover:text-ink disabled:opacity-40`}
        >
          <Icon icon={Attachment01Icon} size={16} />
        </button>
      </Tooltip>
    </>
  );
}

/** The pill's right end: the mic, then Send, or while empty the button that talks instead of typing. */
function PillSend({
  voice,
  talk,
  mic,
  disabled,
  wrapped,
  onSend,
}: {
  voice: { label: string; color: string } | null;
  talk: () => void;
  mic: ReactNode;
  disabled: boolean;
  wrapped: boolean;
  onSend: (withMod: boolean) => void;
}) {
  return (
    <div className={`flex items-end gap-2 ${wrapped ? "ml-auto" : ""}`}>
      {mic}
      {voice ? (
        <Tooltip label={voice.label} align="end">
          <button
            type="button"
            aria-label={voice.label}
            onClick={talk}
            className={`${PILL_BUTTON} transition-[filter,scale] duration-fast hover:brightness-110 active:scale-press`}
            style={{ background: voice.color, color: inkOnMascot(voice.color) }}
          >
            <Icon icon={AudioWave01Icon} size={14} />
          </button>
        </Tooltip>
      ) : (
        <button
          type="button"
          aria-label="Send"
          disabled={disabled}
          onClick={(event) => onSend(event.metaKey || event.ctrlKey)}
          className={`${PILL_BUTTON} bg-ink text-on-ink transition-[opacity,scale] duration-fast enabled:hover:opacity-90 enabled:active:scale-press disabled:cursor-not-allowed disabled:opacity-30`}
        >
          <Icon icon={ArrowUp02Icon} size={14} />
        </button>
      )}
    </div>
  );
}

function fieldClassFor(shape: "box" | "pill", wrapped: boolean, large: boolean) {
  if (shape === "pill") return `min-h-[22px] py-[3px] text-15 leading-[22px] ${wrapped ? "order-first basis-full px-2" : ""}`;
  return large ? "min-h-8 text-15" : "min-h-5 text-13";
}

export type QuickSubmit<Result> = (text: string, images: QuickImage[], withMod: boolean, videos: QuickVideo[]) => Promise<Result>;

export function QuickPromptBox<Result>({
  submit,
  maxImages,
  label,
  placeholder,
  size = "compact",
  autoFocus = false,
  header,
  leading,
  onSent,
  onCaret,
  onEscape,
  hidden = false,
  focusSignal = 0,
  shape = "box",
  voice,
  angelo,
  video = false,
  draftKey,
  dropZone,
  ref,
}: {
  submit: QuickSubmit<Result>;
  maxImages: number;
  label: string;
  placeholder: string;
  size?: "large" | "compact";
  autoFocus?: boolean;
  header?: ReactNode;
  leading?: ReactNode;
  onSent?: (result: Result, from: DOMRect, withMod: boolean) => void;
  onCaret?: (caret: ScreenPoint | null) => void;
  onEscape?: () => void;
  hidden?: boolean;
  focusSignal?: number;
  /** "pill": one line that grows as you type, with attach and dictate beside the field. */
  shape?: "box" | "pill";
  /** On a pill, the button that stands in for send while the field is empty: talk instead of type, in this colour. */
  voice?: { label: string; color: string; onTalk?: () => void };
  /** Angelo's field: `/` for skills, `@` for Projects and computers, ↑ through what you sent; `onType` hears each change. */
  angelo?: { history: readonly string[]; onType?: (text: string) => void };
  /** The paperclip and drops also take videos, saved on this computer's host to send with the text. */
  video?: boolean;
  /** Keeps the unsent text across unmounts under this key. */
  draftKey?: string;
  /** Files dropped anywhere on this element land here, with the drop target drawn over it, instead of only on the box. */
  dropZone?: HTMLElement | null;
  ref?: Ref<HTMLDivElement>;
}) {
  const [text, setText] = useState(() => (draftKey ? (drafts.get(draftKey) ?? "") : ""));
  useEffect(() => {
    if (draftKey) drafts.set(draftKey, text);
  }, [draftKey, text]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const editor = useRef<PromptEditorHandle>(null);
  const fieldNode = () => (angelo ? editor.current?.root : field.current) ?? null;
  const attached = useQuickImages(maxImages);
  const videos = useComposerVideos(video, sending);
  const large = size === "large";
  const held = attached.images.length + videos.list.length + Number(videos.uploading);
  const empty = !text.trim() && !held;
  const wrapped = useWrapped(text, fieldNode);
  const pill = usePillDictation(label, text, setText);
  const chips = useImageChips(Boolean(angelo), attached, text, setText, editor);
  const take = (files: File[]) => void chips.attach(attached.add(videos.take(files)));
  const drop = usePillDrop(dropZone, take, () => (angelo ? editor.current : field.current)?.focus(), attached.onDragOver, videos.enabled, sending);
  useEffect(() => {
    if (autoFocus || focusSignal) (angelo ? editor.current : field.current)?.focus();
  }, [autoFocus, focusSignal]);

  const look = () => {
    if (!onCaret) return;
    if (angelo) return onCaret(selectionPoint());
    const node = field.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    onCaret(
      caretPoint(node.value.slice(0, node.selectionStart ?? node.value.length), charWidth(node), {
        left: rect.left,
        top: rect.top - node.scrollTop,
        width: node.clientWidth,
        padLeft: parseFloat(style.paddingLeft) || 0,
        padTop: parseFloat(style.paddingTop) || 0,
        lineHeight: parseFloat(style.lineHeight) || 20,
      }),
    );
  };

  async function send(withMod: boolean) {
    const node = fieldNode();
    if (empty || sending || videos.uploading || attached.reading || !node) return;
    const from = node.getBoundingClientRect();
    setSending(true);
    setError(null);
    if (draftKey) drafts.delete(draftKey);
    try {
      const result = await submit(text.trim(), attached.images, withMod, videos.list);
      setText("");
      chips.clear();
      videos.clear();
      onCaret?.(null);
      if (!withMod) node.blur();
      onSent?.(result, from, withMod);
    } catch (cause) {
      if (draftKey) drafts.set(draftKey, text);
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSending(false);
    }
    if (withMod) requestAnimationFrame(() => (angelo ? editor.current : field.current)?.focus());
  }

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing) return;
    if (shortcutCommand(event.nativeEvent) === "chat.sendStay") {
      event.preventDefault();
      void send(true);
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send(false);
    } else if (event.key === "Escape" && onEscape) {
      event.preventDefault();
      event.stopPropagation();
      onEscape();
    }
  }

  const fieldClass = fieldClassFor(shape, wrapped, large);
  const textarea = angelo ? (
    <AngeloPromptField
      ref={editor}
      value={text}
      onChange={(typed, replay) => {
        const next = chips.typed(typed, replay);
        setText(next);
        angelo.onType?.(next);
        requestAnimationFrame(look);
      }}
      onKeyDown={handleKey}
      onPaste={chips.paste}
      images={attached.images.length}
      onOpenImage={chips.open}
      onSelect={() => requestAnimationFrame(look)}
      history={angelo.history}
      label={label}
      placeholder={placeholder}
      disabled={sending}
      wrapperClassName={shape === "pill" && wrapped ? "order-first basis-full" : ""}
      className={`border-0 bg-transparent p-0 text-ink outline-none ${fieldClass}`}
    />
  ) : (
    <textarea
      ref={field}
      rows={1}
      value={text}
      aria-label={label}
      placeholder={placeholder}
      disabled={sending}
      onChange={(event) => {
        setText(event.target.value);
        requestAnimationFrame(look);
      }}
      onPaste={(event) => void attached.onPaste(event)}
      onKeyUp={look}
      onClick={look}
      onFocus={look}
      onBlur={() => !text && onCaret?.(null)}
      onKeyDown={handleKey}
      className={`min-w-0 flex-1 resize-none border-0 bg-transparent p-0 text-ink outline-none placeholder:text-ink-3 ${fieldClass}`}
    />
  );
  const Frame = angelo ? PromptMenuFrame : "div";
  if (shape === "pill")
    return (
      <div ref={ref} data-quick-prompt-box="pill" className="flex flex-col gap-2" style={hidden ? { visibility: "hidden" } : undefined}>
        <Frame
          className={`promptbar-surface relative flex flex-col border border-line ${header || wrapped || held ? "rounded-window" : "rounded-full"}`}
          {...drop.frame}
        >
          {header && <div className="flex flex-col gap-2 px-3.5 pt-3">{header}</div>}
          {attached.images.length > 0 && (
            <div className="px-3 pt-3">
              <Attachments
                images={attached.images}
                previewId={chips.previewId}
                onPreview={chips.setPreviewId}
                removeImage={sending ? undefined : chips.remove}
              />
            </div>
          )}
          {videos.strip}
          <div className={`flex items-end gap-1.5 px-2 py-1.5 ${wrapped ? "flex-wrap" : ""}`}>
            <PillAttach videos={videos.enabled} disabled={sending} onFiles={take} />
            {textarea}
            <PillSend
              voice={voice && empty && pill.dictation.phase === "idle" && pill.enabled ? voice : null}
              talk={voice?.onTalk ?? pill.start}
              mic={<PillMic pill={pill} />}
              disabled={empty || sending || videos.uploading || attached.reading}
              wrapped={wrapped}
              onSend={(withMod) => void send(withMod)}
            />
          </div>
        </Frame>
        <InlineError size={12} className="px-1">
          {error || attached.error || videos.error || null}
        </InlineError>
        {drop.overlay}
      </div>
    );

  return (
    <div ref={ref} data-quick-prompt-box={size} className="flex flex-col gap-2" style={hidden ? { visibility: "hidden" } : undefined}>
      <Frame
        className="relative flex flex-col gap-2 rounded-window border border-line bg-surface p-3 shadow-raised"
        onDragOver={attached.onDragOver}
        onDrop={(event) => void chips.attach(attached.onDrop(event))}
      >
        {header}
        <div className="flex items-start gap-3">
          {leading}
          {textarea}
        </div>
        {attached.images.length > 0 && (
          <div className="-mb-2">
            <Attachments images={attached.images} previewId={chips.previewId} onPreview={chips.setPreviewId} removeImage={sending ? undefined : chips.remove} />
          </div>
        )}
        <div className="flex h-7 items-center justify-end">
          <button
            type="button"
            aria-label="Send"
            disabled={empty || sending || attached.reading}
            onClick={(event) => void send(event.metaKey || event.ctrlKey)}
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-ink text-on-ink transition-[opacity,scale] duration-fast enabled:hover:opacity-90 enabled:active:scale-press disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Icon icon={ArrowUp02Icon} size={16} />
          </button>
        </div>
      </Frame>
      <InlineError size={12} className="px-1">
        {error || attached.error || null}
      </InlineError>
    </div>
  );
}
