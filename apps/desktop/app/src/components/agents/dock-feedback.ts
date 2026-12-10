import { useCallback, useEffect, useMemo, useState } from "react";
import {
  commentReplyMessage,
  designFeedbackMessage,
  newCommentId,
  sentNumbers,
  type ArtifactComment,
  type DesignComment,
  type HtmlArtifact,
} from "@milagre/shared/artifact";
import type { ArtifactRef, ImageAttachment } from "../../model";
import { bridgeForKey } from "../../lib/computer-bridge";
import { useEvent } from "../../lib/stable";
import { htmlSentPins, placeOf, type DesignPin, type PinControls, type PinPlace } from "./comment-model";

/** The two bodies of the Artifact panel: the canvas of every design, and the Chat's HTML page. */
export type DockPage = "canvas" | "page" | `library:${string}`;

const isWritten = (pin: DesignPin) => !!pin.text.trim() || !!pin.images?.length;
const IMAGE_ONLY = "See the attached image.";
const HIGHLIGHT = "Look at this part.";

const unsent = new Map<string, DesignPin[]>();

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
 * One body of the Artifact panel's comments: the drafts not sent yet, comment mode and the open pin. Each comment goes
 * to the agent from its own reply row, a reply on a sent one too; drafts outlive the panel closing, by Chat and body.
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
  const sendPin = useEvent(async (key: string) => {
    const pin = pins.find((item) => item.key === key);
    if (!onSend || sending || !pin || !isWritten(pin)) return;
    setSending(key);
    setError("");
    try {
      const comment: DesignComment = { id: key, design: pin.design, x: pin.x, y: pin.y, text: pin.text.trim() || IMAGE_ONLY, ...placeOf(pin) };
      const images = pin.images ?? [];
      const numbered = images.length ? { ...comment, images: images.map((_image, index) => index + 1) } : comment;
      if (!(await onSend(designFeedbackMessage({ comments: [numbered] }), images))) return failed("comment");
      void host()
        .addComments?.({ chatId, comments: [comment] })
        .then(onCommentsAdded, () => {});
      setPins((current) => current.filter((item) => item.key !== key));
      setOpenPin((current) => (current === key ? (page === "page" ? `sent:${key}` : null) : current));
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
  const highlight = useEvent(async (design: ArtifactRef, x: number, y: number, place: PinPlace) => {
    if (!onSend || sending) return;
    const key = newCommentId();
    const comment: DesignComment = { id: key, design, x, y, text: HIGHLIGHT, ...placeOf(place) };
    setSending(key);
    setError("");
    try {
      if (!(await onSend(designFeedbackMessage({ comments: [comment] })))) return failed("highlight");
      void host()
        .addComments?.({ chatId, comments: [comment] })
        .then(onCommentsAdded, () => {});
    } finally {
      setSending(null);
    }
  });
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
      sending,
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
      onSendPin: (key) => void sendPin(key),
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
      onHighlight: (design, x, y, place) => void highlight(design, x, y, place),
    }),
    [showResolved, pins, shownSent, openPin, sending, sendPin, reply, change, highlight],
  );
  const numbers = useMemo(() => {
    const byId = sentNumbers(hostComments);
    return new Map([...byId].map(([id, number]) => [`sent:${id}`, number] as const));
  }, [hostComments]);
  return {
    controls,
    numbers,
    reveal,
    sending,
    error,
    choose,
    unchoose,
    commenting,
    setCommenting,
    toggleComment,
    showResolved,
    setShowResolved,
  };
}
