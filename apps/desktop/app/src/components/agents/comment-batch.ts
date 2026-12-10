import { designFeedbackMessage, type DesignComment } from "@milagre/shared/artifact";
import type { ImageAttachment } from "../../model";
import { placeOf, type DesignPin } from "./comment-model.ts";

export const SEND_AT_ONCE = 50;
export const HIGHLIGHT = "Look at this part.";
const IMAGE_ONLY = "See the attached image.";

export const isWritten = (pin: Pick<DesignPin, "text" | "images">) => !!pin.text.trim() || !!pin.images?.length;

/** The drafts the next Send takes: the written ones, oldest first, at most SEND_AT_ONCE. */
export const nextBatch = (pins: readonly DesignPin[]) => pins.filter(isWritten).slice(0, SEND_AT_ONCE);

/**
 * One agent message for a batch of drafts, with every draft's images attached in order and each comment naming its own
 * by their place among all of them; `comments` is what the host keeps, without the images.
 */
export function draftBatch(pins: readonly DesignPin[]) {
  const images: ImageAttachment[] = [];
  const comments: DesignComment[] = [];
  const numbered: DesignComment[] = [];
  for (const pin of pins) {
    const comment: DesignComment = { id: pin.key, design: pin.design, x: pin.x, y: pin.y, text: pin.text.trim() || IMAGE_ONLY, ...placeOf(pin) };
    const own = pin.images ?? [];
    comments.push(comment);
    numbered.push(own.length ? { ...comment, images: own.map((_image, index) => images.length + index + 1) } : comment);
    images.push(...own);
  }
  return { comments, images, message: designFeedbackMessage({ comments: numbered }) };
}

/**
 * The drafts left once a batch is sent: the ones it took go, a draft edited while it was sending stays under a new key
 * (the sent one keeps its id), and drafts added meanwhile stay as they are.
 */
export function settleDrafts(current: readonly DesignPin[], batch: readonly DesignPin[], newKey: () => string): DesignPin[] {
  const sent = new Map(batch.map((pin) => [pin.key, pin]));
  return current.flatMap((pin) => {
    const was = sent.get(pin.key);
    if (!was) return [pin];
    if (was.text === pin.text && was.images === pin.images) return [];
    return [{ ...pin, key: newKey() }];
  });
}

/** The Send control's tooltip, the same on the Browser panel, the design canvas and the Artifact page. */
export function sendCommentsLabel({ canSend, failed, total }: { canSend: boolean; failed: boolean; total: number }) {
  const count = Math.min(total, SEND_AT_ONCE);
  if (!canSend) return "Open this Chat to send";
  if (failed) return "Didn't send. Try again";
  if (total > count) return `Send the first ${count} of ${total} comments to the agent. Send again for the rest.`;
  return `Send ${count === 1 ? "your comment" : `${count} comments`} to the agent`;
}
