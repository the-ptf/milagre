import { useEffect, useRef, useState } from "react";
import { Cancel01Icon, Video01Icon } from "@hugeicons/core-free-icons";
import { ORCHESTRATOR_MAX_VIDEOS, type OrchestratorVideo } from "@milagre/shared/orchestrator";
import { VIDEO_BITS_PER_SECOND, VIDEO_SECONDS, cameraProblem, recordingType, tooLong, uploadAngeloVideo, videoName } from "../../lib/angelo-videos";
import { Button, IconButton } from "../primitives/Button";
import { Dialog } from "../primitives/Dialog";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import Tooltip from "../primitives/Tooltip";
import { PILL_BUTTON } from "../PillDictation";

type Phase =
  | { kind: "starting" }
  | { kind: "ready" }
  | { kind: "recording" }
  | { kind: "recorded"; file: File; url: string }
  | { kind: "failed"; message: string; settings: boolean };

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** Records from the camera and microphone, plays the take back, and saves it on the host once it's used. */
export function VideoRecorder({ onUse, onClose }: { onUse: (video: OrchestratorVideo) => void; onClose: () => void }) {
  const live = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const startedAt = useRef(0);
  const [phase, setPhase] = useState<Phase>({ kind: "starting" });
  const [seconds, setSeconds] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [sending, setSending] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true }).then(
      (media) => {
        if (!current) return media.getTracks().forEach((track) => track.stop());
        stream.current = media;
        if (live.current) live.current.srcObject = media;
        setPhase({ kind: "ready" });
      },
      (failure: unknown) => current && setPhase({ kind: "failed", ...cameraProblem(failure) }),
    );
    return () => {
      current = false;
      if (recorder.current?.state === "recording") recorder.current.stop();
      recorder.current = null;
      stream.current?.getTracks().forEach((track) => track.stop());
      stream.current = null;
    };
  }, [attempt]);

  useEffect(() => {
    if (phase.kind !== "recording") return;
    const tick = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt.current) / 1000);
      setSeconds(Math.min(elapsed, VIDEO_SECONDS));
      if (elapsed >= VIDEO_SECONDS && recorder.current?.state === "recording") recorder.current.stop();
    }, 250);
    return () => clearInterval(tick);
  }, [phase.kind]);

  const url = phase.kind === "recorded" ? phase.url : null;
  useEffect(() => (url ? () => URL.revokeObjectURL(url) : undefined), [url]);

  function record() {
    const media = stream.current;
    if (!media) return;
    const type = recordingType((candidate) => MediaRecorder.isTypeSupported(candidate));
    const take = new MediaRecorder(media, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: VIDEO_BITS_PER_SECOND });
    const chunks: Blob[] = [];
    take.addEventListener("dataavailable", (event) => event.data.size > 0 && chunks.push(event.data));
    take.addEventListener("stop", () => {
      if (recorder.current !== take) return;
      recorder.current = null;
      const blob = new Blob(chunks, { type: take.mimeType || type || "video/webm" });
      if (!blob.size) return setPhase({ kind: "failed", message: "Nothing was recorded. Try again.", settings: false });
      if (tooLong(blob.size)) return setPhase({ kind: "failed", message: "This video is larger than 50 MiB. Record a shorter one.", settings: false });
      const file = new File([blob], videoName(blob.type, new Date()), { type: blob.type });
      setPhase({ kind: "recorded", file, url: URL.createObjectURL(file) });
    });
    recorder.current = take;
    take.start(1000);
    startedAt.current = Date.now();
    setSeconds(0);
    setError("");
    setPhase({ kind: "recording" });
  }

  async function use(file: File) {
    setSending(0);
    setError("");
    try {
      onUse(await uploadAngeloVideo(file, (sent, total) => setSending(total ? sent / total : 0)));
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setSending(null);
    }
  }

  const retake = () => {
    setPhase({ kind: "ready" });
    setError("");
  };
  const busy = sending !== null;
  const actions =
    phase.kind === "failed" ? (
      <>
        {phase.settings && (
          <Button variant="ghost" onClick={() => void window.milagre.camera.openSettings()}>
            Open Settings
          </Button>
        )}
        <Button
          onClick={() => {
            setPhase({ kind: "starting" });
            setAttempt((count) => count + 1);
          }}
        >
          Try Again
        </Button>
      </>
    ) : phase.kind === "recorded" ? (
      <>
        <Button variant="ghost" disabled={busy} onClick={retake}>
          Retake
        </Button>
        <Button disabled={busy} onClick={() => void use(phase.file)}>
          {busy ? `Sending ${Math.round((sending ?? 0) * 100)}%` : "Use Video"}
        </Button>
      </>
    ) : phase.kind === "recording" ? (
      <Button variant="danger" onClick={() => recorder.current?.stop()}>
        Stop
      </Button>
    ) : (
      <Button disabled={phase.kind !== "ready"} onClick={record}>
        Record
      </Button>
    );

  return (
    <Dialog
      data-video-recorder
      title="Record a video"
      description={`Angelo gets the video with your message. Up to ${VIDEO_SECONDS / 60} minutes.`}
      width={560}
      onClose={busy ? undefined : onClose}
      actions={actions}
    >
      <div className="mt-3 flex flex-col gap-2">
        <div className="relative aspect-video overflow-hidden rounded-card bg-black">
          <video
            ref={live}
            aria-label="Camera preview"
            autoPlay
            muted
            playsInline
            className={`size-full -scale-x-100 object-cover ${phase.kind === "recorded" || phase.kind === "failed" ? "hidden" : ""}`}
          />
          {phase.kind === "recorded" && <video aria-label="Recorded video" src={phase.url} controls playsInline className="size-full object-contain" />}
          {phase.kind === "recording" && (
            <span
              data-video-timer
              className="absolute top-3 left-3 flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-12 font-medium text-white tabular-nums"
            >
              <span aria-hidden className="size-2 animate-pulse rounded-full bg-red" />
              {clock(seconds)} / {clock(VIDEO_SECONDS)}
            </span>
          )}
          {phase.kind === "starting" && <p className="absolute inset-0 flex items-center justify-center text-13 text-white/80">Starting the camera…</p>}
          {phase.kind === "failed" && (
            <p role="alert" className="absolute inset-0 flex items-center justify-center p-6 text-center text-13 text-white/90">
              {phase.message}
            </p>
          )}
        </div>
        <InlineError size={12}>{error || null}</InlineError>
      </div>
    </Dialog>
  );
}

export type QuickVideo = OrchestratorVideo & { id: string };

/** The videos a pill composer holds until it sends: its record button (with the recorder it opens) and the chips above the field. */
export function useComposerVideos(enabled: boolean, sending: boolean) {
  const [list, setList] = useState<QuickVideo[]>([]);
  const [recording, setRecording] = useState(false);
  const add = (video: OrchestratorVideo) => setList((current) => [...current, { ...video, id: video.path }].slice(0, ORCHESTRATOR_MAX_VIDEOS));
  const remove = (id: string) => setList((current) => current.filter((video) => video.id !== id));
  return {
    list,
    clear: () => setList([]),
    strip: list.length ? (
      <div className="px-3 pt-3">
        <VideoChips videos={list} onRemove={sending ? undefined : remove} />
      </div>
    ) : null,
    button: enabled ? (
      <>
        <PillRecord disabled={sending || list.length >= ORCHESTRATOR_MAX_VIDEOS} onRecord={() => setRecording(true)} />
        {recording && <VideoRecorder onUse={add} onClose={() => setRecording(false)} />}
      </>
    ) : null,
  };
}

export function PillRecord({ disabled, onRecord }: { disabled: boolean; onRecord: () => void }) {
  return (
    <Tooltip label={disabled ? `Attach at most ${ORCHESTRATOR_MAX_VIDEOS} videos` : "Record a video"}>
      <button
        type="button"
        aria-label="Record a video"
        disabled={disabled}
        onClick={onRecord}
        className={`${PILL_BUTTON} text-ink-3 transition-colors enabled:hover:bg-hover enabled:hover:text-ink disabled:opacity-40`}
      >
        <Icon icon={Video01Icon} size={16} />
      </button>
    </Tooltip>
  );
}

export function VideoChips({ videos, onRemove }: { videos: readonly QuickVideo[]; onRemove?: (id: string) => void }) {
  if (!videos.length) return null;
  return (
    <ul aria-label="Videos" className="flex flex-wrap gap-1.5">
      {videos.map((video) => (
        <li key={video.id} data-video-chip className="flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full bg-field pr-1 pl-2.5 text-12 text-ink-2">
          <Icon icon={Video01Icon} size={14} className="shrink-0" />
          <span className="min-w-0 truncate">{video.name}</span>
          {onRemove ? (
            <IconButton label={`Remove ${video.name}`} icon={Cancel01Icon} size={20} onClick={() => onRemove(video.id)} />
          ) : (
            <span className="w-1.5" />
          )}
        </li>
      ))}
    </ul>
  );
}
