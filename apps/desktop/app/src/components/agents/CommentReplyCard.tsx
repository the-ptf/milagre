import { CommentAdd01Icon } from "@hugeicons/core-free-icons";
import type { parseCommentReply } from "@milagre/shared/artifact";
import { Icon } from "../primitives/Icon";

/** A reply the user sent from a comment's reply row, shown in the transcript as what it answers, not the agent's prompt. */
export function CommentReplyCard({ reply }: { reply: NonNullable<ReturnType<typeof parseCommentReply>> }) {
  return (
    <div data-slot="comment-reply" className="w-full max-w-md overflow-hidden rounded-card border border-line bg-surface text-13">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2 text-12 text-ink-2">
        <Icon icon={CommentAdd01Icon} size={14} />
        Reply
      </div>
      <div className="px-3 py-2">
        <p className="whitespace-pre-wrap break-words text-ink">{reply.text}</p>
        <p className="mt-0.5 truncate text-11 text-ink-3">
          On "{reply.said}" · {reply.design.title}
        </p>
      </div>
    </div>
  );
}
