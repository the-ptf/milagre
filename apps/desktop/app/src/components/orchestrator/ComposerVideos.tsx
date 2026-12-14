import { useState } from "react";
import { Cancel01Icon, Video01Icon } from "@hugeicons/core-free-icons";
import { ORCHESTRATOR_MAX_VIDEOS, withOrchestratorVideo, type OrchestratorVideo } from "@milagre/shared/orchestrator";
import { tooLong, uploadAngeloVideo } from "../../lib/angelo-videos";
import { IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";

export type QuickVideo = OrchestratorVideo & { id: string };
type Upload = { id: string; name: string; progress: number };

const message = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure));

/** The videos a composer holds until it sends: each one attached uploads to this computer's host at once, shown as a chip above the field. */
export function useComposerVideos(enabled: boolean, sending: boolean) {
  const [list, setList] = useState<QuickVideo[]>([]);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [error, setError] = useState("");
  const remove = (id: string) => setList((current) => current.filter((video) => video.id !== id));

  async function upload(file: File, id: string) {
    const progress = (sent: number, total: number) =>
      setUploads((current) => current.map((item) => (item.id === id ? { ...item, progress: total ? sent / total : 0 } : item)));
    try {
      const saved = await uploadAngeloVideo(file, progress);
      setList((current) => withOrchestratorVideo(current, { ...saved, id: saved.path }));
    } catch (failure) {
      setError(message(failure));
    } finally {
      setUploads((current) => current.filter((item) => item.id !== id));
    }
  }

  function add(files: File[]) {
    if (!files.length || sending) return;
    const room = ORCHESTRATOR_MAX_VIDEOS - list.length - uploads.length;
    const big = files.find((file) => tooLong(file.size));
    const usable = files.filter((file) => !tooLong(file.size)).slice(0, Math.max(0, room));
    setError(
      big
        ? `${big.name} is larger than 50 MiB. Trim it, then attach it again.`
        : files.length > room
          ? `Attach at most ${ORCHESTRATOR_MAX_VIDEOS} videos.`
          : "",
    );
    const started = usable.map((file) => ({ file, id: `${Date.now()}-${Math.random().toString(36).slice(2)}` }));
    setUploads((current) => [...current, ...started.map(({ file, id }) => ({ id, name: file.name, progress: 0 }))]);
    for (const { file, id } of started) void upload(file, id);
  }

  return {
    enabled,
    list,
    error,
    /** Starts uploading the videos among `files` and hands back the rest, which are photos or refused files. */
    take(files: File[]) {
      if (sending) return [];
      const movies = enabled ? files.filter(isVideo) : [];
      add(movies);
      return files.filter((file) => !movies.includes(file));
    },
    /** A video still on its way to the host, which sending would leave behind. */
    uploading: uploads.length > 0,
    clear: () => {
      setList([]);
      setError("");
    },
    strip:
      list.length || uploads.length ? (
        <div className="px-3 pt-3">
          <VideoChips videos={list} uploads={uploads} onRemove={sending ? undefined : remove} />
        </div>
      ) : null,
  };
}

const isVideo = (file: File) => file.type.startsWith("video/");
const NO_UPLOADS: readonly Upload[] = [];

export function VideoChips({
  videos,
  uploads = NO_UPLOADS,
  onRemove,
}: {
  videos: readonly QuickVideo[];
  uploads?: readonly Upload[];
  onRemove?: (id: string) => void;
}) {
  if (!videos.length && !uploads.length) return null;
  const chip = "flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full bg-field pr-1 pl-2.5 text-12 text-ink-2";
  return (
    <ul aria-label="Videos" className="flex flex-wrap gap-1.5">
      {videos.map((video) => (
        <li key={video.id} data-video-chip className={chip}>
          <Icon icon={Video01Icon} size={14} className="shrink-0" />
          <span className="min-w-0 truncate">{video.name}</span>
          {onRemove ? (
            <IconButton label={`Remove ${video.name}`} icon={Cancel01Icon} size={20} onClick={() => onRemove(video.id)} />
          ) : (
            <span className="w-1.5" />
          )}
        </li>
      ))}
      {uploads.map((item) => (
        <li key={item.id} data-video-uploading className={`${chip} pr-2.5`}>
          <Icon icon={Video01Icon} size={14} className="shrink-0 opacity-50" />
          <span className="min-w-0 truncate">{item.name}</span>
          <span className="shrink-0 text-ink-3 tabular-nums">{Math.round(item.progress * 100)}%</span>
        </li>
      ))}
    </ul>
  );
}
