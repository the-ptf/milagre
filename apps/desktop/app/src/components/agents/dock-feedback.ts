import { useCallback, useEffect, useMemo, useState } from "react";
import { commentReplyMessage, designFeedbackMessage, newCommentId, sentNumbers, type ArtifactComment, type HtmlArtifact } from "@milagre/shared/artifact";
import type { ArtifactRef, ImageAttachment } from "../../model";
import { bridgeForKey } from "../../lib/computer-bridge";
import { useEvent } from "../../lib/stable";
import { draftBatch, HIGHLIGHT, isWritten, nextBatch, settleDrafts } from "./comment-batch";
import { htmlSentPins, placeOf, type DesignPin, type PinControls, type PinPlace } from "./comment-model";

/** The two bodies of the Artifact panel: the canvas of every design, and the Chat's HTML page. */
export type DockPage = "canvas" | "page" | `library:${string}`;

const unsent = new Map<string, DesignPin[]>();
const DRAFTS = "drafts:";

type FeedbackOptions = {
  page: DockPage;
  chatId: string;
  designs: ArtifactRef[];
  html: HtmlArtifact | null;
  versions: Record<string, number | null>;
  onVersion: (id: string, version: number | null) => void;
  sent: DesignPin[];
  hostComments: ArtifactComment[];
  openComment?: string;
  openNonce: number;
  onSend?: (text: string, images?: ImageAttachment[]) => Promise<boolean>;
  onCommentsAdded: () => void;
  onSent: () => void;
};

export type DockFeedback = ReturnType<typeof useDockFeedback>;

/**
 * One body of the Artifact panel's comments: the drafts not sent yet, comment mode and the open pin. Drafts gather
 * until Send takes them all to the agent in one message; a reply on a sent comment goes at once. Drafts outlive the
 * panel closing, by Chat and body.
 */
export function useDockFeedback({
  page,
  chatId,
  designs,
  html,
  versions,
  onVersion,
  sent,
  hostComments,
  openComment,
  openNonce,
  onSend,
  onCommentsAdded,
  onSent,
}: FeedbackOptions) {
  const unsentKey = page === "canvas" ? chatId : `${chatId}#artifacts`;
  const [kept] = useState(() => unsent.get(unsentKey));
  const [pins, setPins] = useState<DesignPin[]>(() => kept?.filter(isWritten) ?? []);
  const [commenting, setCommenting] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [sendFailed, setSendFailed] = useState(false);
  const [error, setError] = useState("");
  const shownSent = useMemo(() => (page === "page" ? htmlSentPins(hostComments, html) : sent), [page, hostComments, html, sent]);
  const pinFor = useCallback(
    (key: string | null | undefined) => {
      if (!key || page !== "page") return key ?? null;
      const commentId = sent.find((pin) => pin.key === key)?.commentId;
      return commentId ? `sent:${commentId}` : key;
    },
    [page, sent],
  );
  const [openPin, setOpenPin] = useState<string | null>(() => pinFor(openComment));
  const [reveal, setReveal] = useState<{ key: string; nonce: number } | null>(() => {
    const key = pinFor(openComment);
    return key ? { key, nonce: openNonce } : null;
  });
  useEffect(() => {
    if (!openComment) return;
    const key = pinFor(openComment);
    setOpenPin(key);
    if (key) setReveal({ key, nonce: openNonce });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- asked again by the nonce, not by the sent list changing.
  }, [openComment, openNonce]);
  useEffect(() => {
    if (pins.length) unsent.set(unsentKey, pins);
    else unsent.delete(unsentKey);
  }, [unsentKey, pins]);
  useEffect(() => {
    if (!kept || page !== "canvas") return;
    for (const item of kept.filter(isWritten).map((pin) => pin.design)) {
      const newest = designs.find((design) => design.id === item.id)?.version;
      if (newest !== undefined && item.version < newest && versions[item.id] == null) onVersion(item.id, item.version);
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, as the panel opens with the kept drafts.
  }, []);
  const designIds = designs.map((design) => design.id).join("|");
  useEffect(() => {
    if (page !== "canvas") return;
    const ids = new Set(designIds.split("|"));
    setPins((current) => (current.every((pin) => ids.has(pin.design.id)) ? current : current.filter((pin) => ids.has(pin.design.id))));
  }, [page, designIds]);
  const toggleComment = useCallback(() => setCommenting((value) => !value), []);
  const host = () => bridgeForKey(chatId).artifacts;
  const commentOf = (key: string) => shownSent.find((pin) => pin.key === key);
  const failed = (what: string) => setError(`The ${what} didn't send. Try again.`);
  const sendAll = useEvent(async () => {
    const batch = nextBatch(pins);
    if (!onSend || sending || !batch.length) return;
    const { comments, images, message } = draftBatch(batch);
    setSending(DRAFTS);
    setSendFailed(false);
    setError("");
    try {
      if (!(await onSend(message, images))) return setSendFailed(true);
      void host()
        .addComments?.({ chatId, comments })
        .then(onCommentsAdded, () => {});
      const keys = new Set(batch.map((pin) => pin.key));
      setPins((current) => settleDrafts(current, batch, newCommentId));
      setOpenPin((current) => (current && keys.has(current) ? null : current));
      setCommenting(false);
    } finally {
      setSending(null);
    }
  });
  const reply = useEvent(async (key: string, text: string) => {
    const pin = commentOf(key);
    if (!onSend || !pin?.commentId || !text.trim()) return false;
    setError("");
    if (!(await onSend(commentReplyMessage({ id: pin.commentId, design: pin.design, text: pin.text }, text)))) {
      failed("reply");
      return false;
    }
    void host()
      .replyComment?.({ chatId, id: pin.commentId, text })
      .then(onCommentsAdded, () => {});
    return true;
  });
  const change = useEvent((key: string, request: { text?: string; resolved?: boolean } | "delete") => {
    const id = commentOf(key)?.commentId;
    if (!id) return;
    const done = request === "delete" ? host().deleteComment?.({ chatId, id }) : host().updateComment?.({ chatId, id, ...request });
    void done?.then(onCommentsAdded, () => setError("That change didn't save. Try again."));
  });
  const highlight = useEvent((design: ArtifactRef, x: number, y: number, place: PinPlace) =>
    setPins((current) => [...current, { key: newCommentId(), design, x, y, text: HIGHLIGHT, ...placeOf(place) }]),
  );
  const sendChoice = async (design: ArtifactRef, taken: "choice" | "unchoice") => {
    if (!onSend || sending) return;
    setSending(design.id);
    setError("");
    try {
      if (await onSend(designFeedbackMessage({ [taken]: design, comments: [] }))) onSent();
      else failed("choice");
    } finally {
      setSending(null);
    }
  };
  const choose = (design: ArtifactRef) => sendChoice(design, "choice");
  const unchoose = (design: ArtifactRef) => sendChoice(design, "unchoice");
  const controls: PinControls = useMemo(
    () => ({
      showResolved,
      pins,
      sent: shownSent,
      open: openPin,
      sending: sending === DRAFTS,
      onPin: (design, x, y, place) => {
        const key = newCommentId();
        setPins((current) => [...current.filter((pin) => pin.key !== openPin || isWritten(pin)), { key, design, x, y, text: "", ...placeOf(place ?? {}) }]);
        setOpenPin(key);
        return key;
      },
      onOpen: setOpenPin,
      onText: (key, text) => setPins((current) => current.map((pin) => (pin.key === key ? { ...pin, text } : pin))),
      onImages: (key, images) => setPins((current) => current.map((pin) => (pin.key === key ? { ...pin, images } : pin))),
      onRemove: (key) => {
        setPins((current) => current.filter((pin) => pin.key !== key));
        setOpenPin((current) => (current === key ? null : current));
      },
      onSend: () => void sendAll(),
      onReply: reply,
      onResolve: (key, resolved) => {
        change(key, { resolved });
        if (resolved) setOpenPin((current) => (current === key ? null : current));
      },
      onEdit: (key, text) => change(key, { text }),
      onDelete: (key) => {
        change(key, "delete");
        setOpenPin((current) => (current === key ? null : current));
      },
      onHighlight: highlight,
    }),
    [showResolved, pins, shownSent, openPin, sending, sendAll, reply, change, highlight],
  );
  const numbers = useMemo(() => {
    const byId = sentNumbers(hostComments);
    return new Map([...byId].map(([id, number]) => [`sent:${id}`, number] as const));
  }, [hostComments]);
  const drafts = pins.filter(isWritten).length;
  return {
    controls,
    numbers,
    reveal,
    sending,
    error,
    drafts,
    sendFailed,
    canSend: !!onSend,
    sendAll,
    choose,
    unchoose,
    commenting,
    setCommenting,
    toggleComment,
    showResolved,
    setShowResolved,
  };
}
