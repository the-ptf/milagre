import { useRef, useState } from "react";
import { ArrowTurnBackwardIcon, ArrowUp02Icon, Cancel01Icon, Delete02Icon, MoreHorizontalIcon, PencilEdit02Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { activityAgo } from "@milagre/shared/chat-row";
import type { KeyEventLike } from "@milagre/shared/keybindings";
import { shortcutCommand, useKeybindings } from "../../lib/keybindings";
import { useShortcutHints } from "../../lib/shortcut-hints";
import { IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { MenuRow, Popover } from "../primitives/Popover";
import { CommentImageStrip, imageFilesOf, useCommentImages } from "./CommentImages";
import type { DesignPin, PinControls } from "./comment-model";

export type CardControls = Pick<PinControls, "onText"> & Partial<Pick<PinControls, "onImages" | "onSend" | "onReply" | "onResolve" | "onEdit" | "onDelete">>;

export const COMMENT_MENU = "data-comment-menu";

/** What a comment pinned on a live screen shows of it: the part captured when it was pinned, or why there is none. */
export type CommentCapture = { captureError?: string };

/**
 * An open comment: a sent one shows its text, its thread and its actions (resolve, edit, delete, close) with a reply
 * row under it that sends at once. Enter or the arrow keeps a draft. The composer shortcut sends the batch.
 */
export function CommentCard({
  pin,
  sent,
  label,
  comments,
  onClose,
  compact = false,
}: {
  pin: Pick<DesignPin, "key" | "text" | "images" | "resolved" | "replies" | "createdAt"> & CommentCapture;
  sent: boolean;
  label: string;
  comments: CardControls;
  onClose: () => void;
  compact?: boolean;
}) {
  const [reply, setReply] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const onImages = comments.onImages;
  const attached = useCommentImages(pin.images, !sent && onImages ? (images) => onImages(pin.key, images) : undefined);
  const value = sent ? reply : pin.text;
  const ready = !!value.trim() || (!sent && !!pin.images?.length);
  useKeybindings();
  const isQuickSend = (event: KeyEventLike) => (!sent || !event.shiftKey) && shortcutCommand(event) === "chat.sendStay";
  const showShortcut = useShortcutHints((keys) => isQuickSend({ ...keys, key: "Enter" })) && ready && (sent || !!comments.onSend);
  const canReply = !sent || !!comments.onReply;
  const sendReply = async () => {
    if (ready && (await comments.onReply?.(pin.key, reply))) setReply("");
  };
  const keep = () => ready && onClose();
  const saveEdit = () => {
    if (editing?.trim() && editing.trim() !== pin.text) comments.onEdit?.(pin.key, editing.trim());
    setEditing(null);
  };
  return (
    <div className="flex flex-col gap-2">
      {pin.captureError && (
        <p role="alert" data-slot="comment-capture-error" className="px-1 text-11 text-red-ink">
          {pin.captureError}
        </p>
      )}
      {sent && !compact && <CardHeader pin={pin} comments={comments} onClose={onClose} onEdit={() => setEditing(pin.text)} />}
      {sent &&
        (editing === null ? (
          <p className={`px-1 text-13 leading-5 whitespace-pre-wrap ${compact ? "line-clamp-3" : ""}`}>{pin.text}</p>
        ) : (
          <textarea
            autoFocus
            data-comment-edit
            aria-label={`Edit ${label}`}
            value={editing}
            onChange={(event) => setEditing(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                saveEdit();
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setEditing(null);
              }
            }}
            className="field-sizing-content max-h-[8lh] min-h-[2lh] w-full resize-none rounded-control bg-surface px-1.5 py-1 text-13 leading-5 shadow-btn outline-none"
          />
        ))}
      {sent && compact && !!pin.replies?.length && (
        <span className="px-1 text-11 text-ink-3">{pin.replies.length === 1 ? "1 reply" : `${pin.replies.length} replies`}</span>
      )}
      {sent && !compact && !!pin.replies?.length && (
        <div data-slot="artifact-comment-replies" className="flex flex-col gap-2 px-1">
          {pin.replies.map((item) => (
            <div key={`${item.from}-${item.at}-${item.text.length}`} data-from={item.from} className="flex gap-2 text-13 leading-5 text-ink-2">
              <span aria-hidden className={`w-0.5 shrink-0 rounded-full ${item.from === "agent" ? "bg-ink-4" : "bg-line-strong"}`} />
              <p className="min-w-0 whitespace-pre-wrap">{item.text}</p>
            </div>
          ))}
        </div>
      )}
      {!sent && <CommentImageStrip images={attached.images} onRemove={attached.remove} />}
      {attached.error && (
        <p role="alert" className="px-1 text-11 text-red-ink">
          {attached.error}
        </p>
      )}
      {canReply && (
        <div data-slot="artifact-comment-reply" className={`flex items-end gap-2 pl-1 ${sent ? "border-t border-line pt-2" : ""}`}>
          <textarea
            autoFocus={!sent && !compact}
            rows={1}
            aria-label={sent ? `Reply to ${label}` : label}
            value={value}
            placeholder={sent ? "Reply" : "Add a comment"}
            onPaste={(event) => {
              const files = imageFilesOf(event.clipboardData);
              if (sent || !files.length || !attached.enabled) return;
              event.preventDefault();
              void attached.add(files);
            }}
            onChange={(event) => (sent ? setReply(event.target.value) : comments.onText(pin.key, event.target.value))}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                const quickSend = isQuickSend(event.nativeEvent);
                if (event.shiftKey && !quickSend) return;
                event.preventDefault();
                if (sent) void sendReply();
                else if (quickSend) comments.onSend?.();
                else keep();
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onClose();
              }
            }}
            className="field-sizing-content max-h-[8lh] min-h-[1lh] min-w-0 flex-1 resize-none bg-transparent text-13 leading-5 outline-none placeholder:text-ink-3"
          />
          <button
            type="button"
            aria-label={sent ? "Send" : "Keep as a draft"}
            data-slot={sent ? "artifact-comment-send" : "artifact-comment-keep"}
            disabled={!ready}
            onClick={() => (sent ? void sendReply() : keep())}
            className={`mb-px grid size-5 shrink-0 place-items-center rounded-full transition-colors duration-fast ${ready ? "bg-ink text-on-ink active:scale-press" : "bg-field text-ink-4"}`}
          >
            <Icon
              icon={ArrowUp02Icon}
              size={12}
              className={`transition-transform duration-base ease-enter motion-reduce:transition-none ${showShortcut ? "rotate-90" : ""}`}
            />
          </button>
        </div>
      )}
    </div>
  );
}

function CardHeader({
  pin,
  comments,
  onClose,
  onEdit,
}: {
  pin: Pick<DesignPin, "key" | "resolved" | "createdAt">;
  comments: CardControls;
  onClose: () => void;
  onEdit: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [now] = useState(() => Date.now());
  const more = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex items-center gap-0.5 pl-1">
      <span className="min-w-0 flex-1 truncate text-11 text-ink-3">
        <span className="mr-1.5 text-12 font-medium text-ink">You</span>
        {pin.createdAt ? activityAgo(pin.createdAt, now) : ""}
      </span>
      {comments.onResolve && (
        <IconButton
          size={24}
          data-slot="artifact-comment-resolve"
          label={pin.resolved === undefined ? "Resolve" : "Reopen"}
          icon={pin.resolved === undefined ? Tick02Icon : ArrowTurnBackwardIcon}
          onClick={() => comments.onResolve?.(pin.key, pin.resolved === undefined)}
        />
      )}
      {(comments.onEdit || comments.onDelete) && (
        <IconButton ref={more} size={24} label="More" icon={MoreHorizontalIcon} aria-expanded={menu} onClick={() => setMenu((open) => !open)} />
      )}
      <IconButton size={24} label="Close" icon={Cancel01Icon} data-slot="artifact-comment-close" onClick={onClose} />
      {menu && (
        <Popover anchor={more} align="end" width={180} role="menu" label="Comment actions" onClose={() => setMenu(false)} {...{ [COMMENT_MENU]: "" }}>
          {comments.onEdit && (
            <MenuRow
              icon={PencilEdit02Icon}
              title="Edit"
              onClick={() => {
                setMenu(false);
                onEdit();
              }}
            />
          )}
          {comments.onDelete && (
            <MenuRow
              icon={Delete02Icon}
              title="Delete thread"
              danger
              data-slot="artifact-comment-delete"
              onClick={() => {
                setMenu(false);
                comments.onDelete?.(pin.key);
              }}
            />
          )}
        </Popover>
      )}
    </div>
  );
}
