import { useCallback, useEffect, useRef, useState } from "react";
import { CommentAdd01Icon, SmartphoneIcon } from "@hugeicons/core-free-icons";
import {
  simulatorCommentArea,
  simulatorCommentImageName,
  simulatorCommentsInOrder,
  simulatorCommentsMessage,
  type ParsedSimulatorComment,
  type SimulatorArea,
} from "@milagre/shared/simulator-comments";
import { simulatorRuntimeLabel, type SimulatorDevice } from "@milagre/shared/simulator";
import type { SimulatorConnectionState } from "@milagre/shared/simulator-receiver";
import type { ImageAttachment } from "../../model";
import { TOAST } from "../../lib/toast";
import Tooltip from "../primitives/Tooltip";
import { IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { useSentImageSource } from "./CommentImages";
import { BUBBLE_WIDTH, CommentLayer, CommentPin } from "./CommentPin";
import { SEND_AT_ONCE } from "./comment-batch";
import { SendCommentsButton } from "./SendCommentsButton";

export type SendSimulatorComments = (text: string, images: ImageAttachment[]) => Promise<boolean>;
export type SimulatorCapture = { image: string; width: number; height: number };
export type ScreenRect = { left: number; top: number; width: number; height: number };

type Draft = {
  key: string;
  deviceId: string;
  device: { name: string; runtime?: string };
  point: { x: number; y: number };
  area: SimulatorArea;
  drawn: boolean;
  text: string;
  capture?: SimulatorCapture;
  error?: string;
};

/** A bubble's room under its pin: the capture, the text row and their padding. */
const newKey = () => crypto.randomUUID().replace(/-/g, "").slice(0, 8);

/**
 * Comments pinned on a simulator's screen, kept per Chat while its panel is closed: a click captures a standard square
 * around it, a drag captures the box drawn, and Send hands every written one whose capture is ready to the agent with it.
 */
export function useSimulatorComments(onSend?: SendSimulatorComments) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [commenting, setCommenting] = useState(false);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const latest = useRef(drafts);
  useEffect(() => {
    latest.current = drafts;
  }, [drafts]);
  const update = useCallback((key: string, patch: Partial<Draft>) => {
    setDrafts((current) => current.map((draft) => (draft.key === key ? { ...draft, ...patch } : draft)));
  }, []);
  const remove = useCallback((key: string) => {
    setDrafts((current) => current.filter((draft) => draft.key !== key));
    setOpen((current) => (current === key ? null : current));
  }, []);
  const pin = useCallback(
    (
      device: SimulatorDevice,
      screen: ScreenRect,
      capture: (area: SimulatorArea, screen: ScreenRect) => Promise<SimulatorCapture>,
      x: number,
      y: number,
      drawn?: { w: number; h: number },
    ) => {
      const key = newKey();
      const area = simulatorCommentArea({ x, y }, screen, drawn ? { x, y, ...drawn } : null);
      const runtime = simulatorRuntimeLabel(device);
      setDrafts((current) => [
        ...current,
        { key, deviceId: device.id, device: { name: device.name, ...(runtime ? { runtime } : {}) }, point: { x, y }, area, drawn: !!drawn, text: "" },
      ]);
      setOpen(key);
      capture(area, screen).then(
        (result) => update(key, { capture: result }),
        (error: unknown) => update(key, { error: error instanceof Error ? error.message : "Could not capture the screen." }),
      );
    },
    [update],
  );
  const send = async () => {
    if (!onSend || sending) return;
    const batch = simulatorCommentsInOrder(latest.current.filter((draft) => draft.text.trim() && draft.capture)).slice(0, SEND_AT_ONCE);
    if (!batch.length) return;
    setSending(true);
    setFailed(false);
    try {
      const images = batch.flatMap((draft) =>
        draft.capture ? [{ id: `simulator-comment-${draft.key}`, name: simulatorCommentImageName(draft.key), dataUrl: draft.capture.image }] : [],
      );
      const message = simulatorCommentsMessage(batch.map(({ key, device, point, area, drawn, text }) => ({ id: key, device, point, area, drawn, text })));
      if (!(await onSend(message, images))) throw Error("not sent");
      const sent = new Set(batch.map((draft) => draft.key));
      setDrafts((current) => current.filter((draft) => !sent.has(draft.key) || draft.text !== batch.find((item) => item.key === draft.key)?.text));
      setOpen(null);
      setCommenting(false);
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };
  return { drafts, open, setOpen, commenting, setCommenting, sending, failed, update, remove, pin, send, canSend: !!onSend };
}

export type SimulatorComments = ReturnType<typeof useSimulatorComments>;

/** The panel header's comment toggle and, while there are written drafts, Send with their count. */
export function SimulatorCommentControls({ comments, connection }: { comments: SimulatorComments; connection: SimulatorConnectionState }) {
  const live = connection === "live" || connection === "view-only";
  const written = comments.drafts.filter((draft) => draft.text.trim() && draft.capture).length;
  const label = comments.commenting ? "Stop commenting" : "Comment on the simulator";
  return (
    <>
      <SendCommentsButton
        total={written}
        canSend={comments.canSend}
        sending={comments.sending}
        failed={comments.failed}
        slot="simulator-send-comments"
        onSend={() => void comments.send()}
      />
      <Tooltip label={label} side="bottom" align="end">
        <IconButton
          label={label}
          icon={CommentAdd01Icon}
          tone="accent"
          size={32}
          aria-pressed={comments.commenting}
          data-slot="simulator-comment-toggle"
          disabled={!live && !comments.commenting}
          onClick={() => comments.setCommenting(!comments.commenting)}
        />
      </Tooltip>
    </>
  );
}

/**
 * Over the simulator's screen: the comment layer while commenting (a click pins, a drag draws a box) and this device's
 * draft pins, each opening its capture and text.
 */
export function SimulatorCommentOverlay({
  comments,
  device,
  screen,
  room,
  capture,
}: {
  comments: SimulatorComments;
  device: SimulatorDevice;
  screen: ScreenRect;
  room: { width: number; height: number };
  capture: (area: SimulatorArea, screen: ScreenRect) => Promise<SimulatorCapture>;
}) {
  const { drafts, open, commenting, setCommenting, setOpen } = comments;
  const pins = drafts.filter((draft) => draft.deviceId === device.id);
  const openHere = pins.some((draft) => draft.key === open);
  useEffect(() => {
    if (!commenting) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("[data-slot=artifact-comment-bubble]")) return;
      event.preventDefault();
      setCommenting(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commenting, setCommenting]);
  const controls = {
    onOpen: setOpen,
    onText: (key: string, text: string) => comments.update(key, { text }),
    onRemove: comments.remove,
    onSend: () => void comments.send(),
  };
  if (!pins.length && !commenting) return null;
  return (
    <div data-slot="simulator-comments" className={`absolute ${commenting || openHere ? "" : "pointer-events-none"}`} style={screen}>
      <CommentLayer commenting={commenting && !openHere} title={device.name} onPin={(x, y, area) => comments.pin(device, screen, capture, x, y, area)}>
        {openHere && <div aria-hidden className="pointer-events-auto absolute inset-0" />}
        {pins.map((draft, index) => {
          const isOpen = draft.key === open;
          const left = screen.left + (draft.drawn ? (draft.area.x + draft.area.w) * screen.width + 6 : draft.point.x * screen.width);
          const top = screen.top + (draft.drawn ? draft.area.y : draft.point.y) * screen.height;
          return (
            <CommentPin
              key={draft.key}
              number={index + 1}
              open={isOpen}
              scale={1}
              offsetX={Math.max(8, Math.min(left, room.width - BUBBLE_WIDTH - 8)) - left}
              fit={{ above: Math.max(0, top - 8), below: room.height - 8 - top }}
              pin={{
                key: draft.key,
                x: draft.drawn ? draft.area.x : draft.point.x,
                y: draft.drawn ? draft.area.y : draft.point.y,
                ...(draft.drawn ? { w: draft.area.w, h: draft.area.h } : {}),
                text: draft.text,
                design: { title: device.name },
                capture: draft.capture ? { src: draft.capture.image, label: draft.drawn ? "Capture of the area drawn" : "Capture around the tap" } : undefined,
                captureError: draft.error,
                capturing: !draft.capture && !draft.error,
              }}
              comments={controls}
            />
          );
        })}
      </CommentLayer>
      {commenting && !openHere && (
        <div
          data-slot="simulator-comment-hint"
          className={`pointer-events-none absolute top-2 left-1/2 w-max max-w-[calc(100%-16px)] -translate-x-1/2 text-center ${TOAST}`}
        >
          Click to comment · Drag to capture an area · Esc to stop
        </div>
      )}
    </div>
  );
}

/** A sent message of simulator comments, as the transcript shows it: each comment beside the capture it carried. */
export function SimulatorCommentsCard({ comments, images }: { comments: ParsedSimulatorComment[]; images?: ImageAttachment[] }) {
  const devices = [...new Set(comments.map((comment) => comment.device.name))];
  const first = comments[0]!;
  return (
    <div data-slot="simulator-comments-card" className="w-full max-w-md overflow-hidden rounded-card border border-line bg-surface text-13">
      <div className="flex items-start gap-2 border-b border-line px-3 py-2">
        <Icon icon={SmartphoneIcon} size={16} className="mt-px shrink-0 text-ink-2" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">
            {comments.length === 1 ? "A comment" : `${comments.length} comments`} on {devices.length === 1 ? devices[0] : `${devices.length} simulators`}
          </div>
          {devices.length === 1 && first.device.runtime && <div className="truncate text-12 text-ink-3">{first.device.runtime}</div>}
        </div>
      </div>
      {comments.map((comment) => (
        <SimulatorCommentRow key={comment.id} comment={comment} image={images?.find((item) => item.name === simulatorCommentImageName(comment.id))} />
      ))}
    </div>
  );
}

function SimulatorCommentRow({ comment, image }: { comment: ParsedSimulatorComment; image?: ImageAttachment }) {
  const src = useSentImageSource(image);
  return (
    <div data-slot="simulator-comment" className="flex gap-3 border-b border-line px-3 py-3 last:border-b-0">
      <div className="relative shrink-0">
        <div className="grid size-20 place-items-center overflow-hidden rounded-chip border border-line-strong bg-paper">
          {src ? <img src={src} alt={comment.drawn ? "Capture of the area drawn" : "Capture around the tap"} className="size-full object-contain" /> : null}
        </div>
        <span className="absolute -top-2 -right-2 flex size-5 items-center justify-center rounded-full bg-ink text-10 font-semibold text-on-ink shadow-pin">
          {comment.number}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="whitespace-pre-wrap break-words">{comment.text}</div>
        <div className="mt-0.5 truncate text-12 text-ink-3">{comment.drawn ? "Area drawn" : "Tap"}</div>
      </div>
    </div>
  );
}
