import type { ArtifactComment, CommentReply } from "@milagre/shared/artifact";
import type { ArtifactRef, ImageAttachment } from "../../model";

export type PinPlace = {
  nodeId?: string;
  anchor?: string;
  near?: string;
  quote?: string;
  tab?: { id: string; title: string };
  w?: number;
  h?: number;
};

export type DesignPin = PinPlace & {
  key: string;
  design: ArtifactRef;
  x: number;
  y: number;
  text: string;
  resolved?: string;
  resolvedBy?: "user";
  commentId?: string;
  images?: ImageAttachment[];
  replies?: CommentReply[];
  createdAt?: number;
};

export type PinControls = {
  showResolved?: boolean;
  pins: DesignPin[];
  sent: DesignPin[];
  open: string | null;
  sending?: boolean;
  onPin: (design: ArtifactRef, x: number, y: number, place?: PinPlace) => string | void;
  onOpen: (key: string | null) => void;
  onText: (key: string, text: string) => void;
  onImages: (key: string, images: ImageAttachment[]) => void;
  onRemove: (key: string) => void;
  /** Sends every written draft on this surface to the agent in one message. */
  onSend?: () => void;
  onReply: (key: string, text: string) => Promise<boolean>;
  onResolve: (key: string, resolved: boolean) => void;
  onEdit: (key: string, text: string) => void;
  onDelete: (key: string) => void;
  onHighlight?: (design: ArtifactRef, x: number, y: number, place: PinPlace) => void;
};

/** What a sent pin shows from the host's copy of its comment: its current text, its thread and who resolved it. */
export function threadOf(comment: ArtifactComment): Pick<DesignPin, "text" | "replies" | "createdAt" | "resolved" | "resolvedBy"> {
  const replies = comment.replies?.length
    ? comment.replies
    : comment.resolved?.note
      ? [{ from: "agent" as const, text: comment.resolved.note, at: comment.resolved.at }]
      : [];
  return {
    text: comment.text,
    replies,
    createdAt: comment.createdAt,
    ...(comment.resolved ? { resolved: comment.resolved.note } : {}),
    ...(comment.resolved?.by ? { resolvedBy: comment.resolved.by } : {}),
  };
}

export function placeOf(comment: PinPlace): PinPlace {
  return {
    ...(comment.nodeId ? { nodeId: comment.nodeId } : {}),
    ...(comment.anchor ? { anchor: comment.anchor } : {}),
    ...(comment.near ? { near: comment.near } : {}),
    ...(comment.quote ? { quote: comment.quote } : {}),
    ...(comment.tab ? { tab: comment.tab } : {}),
    ...(comment.w && comment.h ? { w: comment.w, h: comment.h } : {}),
  };
}

export function htmlSentPins(comments: ArtifactComment[], page: { id: string; version: number; title: string } | null): DesignPin[] {
  if (!page) return [];
  return comments.flatMap((comment) =>
    !comment.deletedAt && comment.design.id === page.id && comment.design.version === page.version && comment.x !== undefined && comment.y !== undefined
      ? [
          {
            key: `sent:${comment.id}`,
            commentId: comment.id,
            design: { id: comment.design.id, title: comment.design.title, version: comment.design.version, format: "html" as const },
            x: comment.x,
            y: comment.y,
            ...placeOf(comment),
            ...threadOf(comment),
          },
        ]
      : [],
  );
}
