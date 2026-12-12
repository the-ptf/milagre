import { useRef, useState } from "react";
import { Image, Text, View } from "react-native";
import { Add01Icon, Attachment01Icon, Cancel01Icon, Video01Icon } from "./icon-data";
import {
  ANGELO_UPLOAD_SCOPE,
  ORCHESTRATOR_MAX_IMAGES,
  ORCHESTRATOR_MAX_VIDEOS,
  withOrchestratorVideo,
  type OrchestratorVideo,
} from "@milagre/shared/orchestrator";
import { discardPastedImage, pickAttachments, preparePastedImage, recordVideo, type PastedImage } from "./attachment-picker";
import type { Attachment } from "./attachments";
import type { Client } from "./client";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Icon } from "./icons";
import { DISABLED_OPACITY } from "./primitives/press-style";
import { useTheme } from "./theme";
import { IconButton, ProgressBar, PullDown } from "./ui";

export type OrchestratorImage = { id: string; name: string; dataUrl: string };
type Picked = Attachment & { image: OrchestratorImage };
type ImageSource = "photos" | "camera" | "paste" | "video";
export type OrchestratorVideoItem = OrchestratorVideo & { id: string };
type OrchestratorVideoUpload = { id: string; name: string; progress: number };
const NO_UPLOADS: readonly OrchestratorVideoUpload[] = [];

const SEND_CHARS = 900 * 1024;
const TOO_BIG = "These photos are too big to send together. Remove one and try again.";

export function useOrchestratorImages(client: Client) {
  const [{ items, error }, setDraft] = useState<{ items: Picked[]; error: string }>({ items: [], error: "" });
  const [videos, setVideos] = useState<OrchestratorVideoItem[]>([]);
  const recorded = useRef<OrchestratorVideoItem[]>([]);
  const keepVideos = (next: OrchestratorVideoItem[]) => {
    recorded.current = next;
    setVideos(next);
  };
  const [uploads, setUploads] = useState<OrchestratorVideoUpload[]>([]);
  const [picking, setPicking] = useState(false);
  const preparing = useRef(false);
  const committed = useRef<Picked[]>([]);
  const commit = (next: Picked[], notice = "") => {
    committed.current = next;
    setDraft({ items: next, error: notice });
  };
  /** Saves each video on the computer at once, so sending doesn't wait, keeping every one that made it; resolves to the first failure. */
  async function keepUploads(movies: Attachment[]): Promise<string> {
    const queued = movies.filter((movie) => movie.base64);
    setUploads(queued.map((movie) => ({ id: movie.id, name: movie.name, progress: 0 })));
    try {
      for (const movie of queued) {
        const progress = (sent: number, total: number) =>
          setUploads((current) => current.map((item) => (item.id === movie.id ? { ...item, progress: total ? sent / total : 0 } : item)));
        try {
          const file = await client.upload(ANGELO_UPLOAD_SCOPE, movie.name, movie.base64!, progress);
          keepVideos(withOrchestratorVideo(recorded.current, { id: file.path, name: movie.name, path: file.path }));
        } catch (failure) {
          return (failure as Error).message;
        } finally {
          setUploads((current) => current.filter((item) => item.id !== movie.id));
        }
      }
      return "";
    } finally {
      setUploads([]);
    }
  }
  /** Why these photos can't all go: too many, or too large to send together. */
  function photoProblem(next: Picked[]) {
    if (next.length > ORCHESTRATOR_MAX_IMAGES) return `Attach at most ${ORCHESTRATOR_MAX_IMAGES} photos.`;
    return next.reduce((total, item) => total + item.image.dataUrl.length, 0) > SEND_CHARS ? TOO_BIG : "";
  }
  /** Resolves to the 1-based numbers the added photos took, counted when they were added, for `[Image #N]` chips. */
  async function attach(source: ImageSource | PastedImage): Promise<number[]> {
    if (preparing.current) {
      if (typeof source !== "string") {
        discardPastedImage(source);
        setDraft((draft) => ({ ...draft, error: "Wait for the attachment above to finish, then paste again." }));
      }
      return [];
    }
    preparing.current = true;
    setPicking(true);
    setDraft((draft) => ({ ...draft, error: "" }));
    try {
      if (source === "video" && recorded.current.length >= ORCHESTRATOR_MAX_VIDEOS) throw new Error(`Attach at most ${ORCHESTRATOR_MAX_VIDEOS} videos.`);
      const added = source === "video" ? await recordVideo() : typeof source === "string" ? await pickAttachments(source) : [await preparePastedImage(source)];
      const movies = added.filter((item) => item.video);
      const photos = added.filter((item): item is Picked => Boolean(item.image?.dataUrl));
      const refused = photos.length ? photoProblem([...committed.current, ...photos]) : "";
      if (photos.length && !refused) commit([...committed.current, ...photos]);
      const room = Math.max(0, ORCHESTRATOR_MAX_VIDEOS - recorded.current.length);
      const failed = await keepUploads(movies.slice(0, room));
      const notice =
        refused ||
        failed ||
        (movies.length > room
          ? `Attach at most ${ORCHESTRATOR_MAX_VIDEOS} videos.`
          : photos.length + movies.length < added.length
            ? "Only photos and videos can go to Angelo."
            : "");
      setDraft((draft) => ({ ...draft, error: notice }));
      if (refused) return [];
      return photos.map((photo) => committed.current.findIndex((item) => item.id === photo.id) + 1).filter((number) => number > 0);
    } catch (failure) {
      setDraft((draft) => ({ ...draft, error: (failure as Error).message }));
      return [];
    } finally {
      preparing.current = false;
      setPicking(false);
    }
  }
  return {
    items,
    videos,
    uploads,
    error,
    picking,
    attach,
    images: () => items.map((item) => item.image),
    /** The photos as of the last change, ahead of the render that shows them. */
    current: () => committed.current,
    remove: (id: string) => commit(committed.current.filter((item) => item.id !== id)),
    removeVideo: (id: string) => keepVideos(recorded.current.filter((video) => video.id !== id)),
    clear: () => {
      commit([]);
      keepVideos([]);
    },
    restore: (kept: Picked[], keptVideos: OrchestratorVideoItem[]) => {
      commit(kept);
      keepVideos(keptVideos);
    },
  };
}

/** `round`: the pill composer's "+" in a filled circle; otherwise a paperclip. */
export function OrchestratorAttachButton({ disabled, onAttach, round = false }: { disabled: boolean; onAttach: (kind: ImageSource) => void; round?: boolean }) {
  const { colors } = useTheme();
  const circle = round ? { width: 40, height: 40, borderRadius: radius.full, overflow: "hidden" as const, backgroundColor: colors.field } : null;
  return (
    <PullDown
      label="Attach photos or videos"
      style={circle ? [circle, { alignItems: "center", justifyContent: "center" }] : undefined}
      nativeTrigger={{ systemImage: round ? "plus" : "paperclip", image: round ? undefined : "attachment", iconSize: 18, disabled }}
      sections={[
        {
          items: [
            { id: "photos", title: "Photo Library", systemImage: "photo.on.rectangle", disabled },
            { id: "camera", title: "Take Photo", systemImage: "camera", disabled },
            { id: "video", title: "Record Video", systemImage: "video", disabled },
            { id: "paste", title: "Paste image", systemImage: "doc.on.clipboard", disabled },
          ],
        },
      ]}
      onSelect={(kind) => onAttach(kind as ImageSource)}
    >
      <View style={[{ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: disabled ? DISABLED_OPACITY.control : 1 }, circle]}>
        <Icon icon={round ? Add01Icon : Attachment01Icon} tone="ink2" size={18} />
      </View>
    </PullDown>
  );
}

export function OrchestratorImageStrip({ items, disabled, onRemove }: { items: Attachment[]; disabled: boolean; onRemove: (id: string) => void }) {
  const { colors } = useTheme();
  if (!items.length) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.lg, paddingHorizontal: space.md, paddingVertical: space.xs }}>
      {items.map((item) => (
        <View key={item.id} style={{ width: 64, height: 64 }}>
          <Image
            source={{ uri: item.uri }}
            accessibilityLabel={item.name}
            style={{ width: 64, height: 64, borderRadius: radius.control, backgroundColor: colors.field }}
          />
          <View style={{ position: "absolute", top: -space.xs, right: -space.xs }}>
            <IconButton label={`Remove ${item.name}`} icon={Cancel01Icon} filled size={32} disabled={disabled} onPress={() => onRemove(item.id)} />
          </View>
        </View>
      ))}
    </View>
  );
}

export function OrchestratorVideoStrip({
  videos,
  uploads = NO_UPLOADS,
  disabled,
  onRemove,
}: {
  videos: readonly OrchestratorVideo[];
  uploads?: readonly OrchestratorVideoUpload[];
  disabled?: boolean;
  onRemove?: (id: string) => void;
}) {
  const { colors } = useTheme();
  if (!videos.length && !uploads.length) return null;
  const chip = {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    maxWidth: "100%",
    minHeight: 32,
    paddingLeft: space.md,
    borderRadius: radius.full,
    backgroundColor: colors.field,
  } as const;
  const caption = { fontSize: type.footnote, lineHeight: lineHeight.footnote, color: colors.ink2, flexShrink: 1 } as const;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm, paddingHorizontal: space.xs }}>
      {videos.map((video) => (
        <View key={video.path} accessibilityLabel={`Video ${video.name}`} style={[chip, { paddingRight: onRemove ? 0 : space.md }]}>
          <Icon icon={Video01Icon} tone="ink2" size={16} />
          <Text numberOfLines={1} style={caption}>
            {video.name}
          </Text>
          {onRemove ? (
            <IconButton label={`Remove ${video.name}`} icon={Cancel01Icon} size={32} disabled={disabled} onPress={() => onRemove(video.path)} />
          ) : null}
        </View>
      ))}
      {uploads.map((item) => {
        const percent = Math.round(item.progress * 100);
        return (
          <View key={item.id} style={[chip, { paddingRight: space.md, minWidth: 180 }]}>
            <Icon icon={Video01Icon} tone="ink3" size={16} />
            <View style={{ flexShrink: 1, flexGrow: 1, gap: 2, paddingVertical: space.xs }}>
              <Text numberOfLines={1} style={caption}>
                {item.name}
              </Text>
              <ProgressBar size={4} value={item.progress} accessibilityLabel={`Uploading ${item.name}`} />
            </View>
            <Text style={[caption, { color: colors.ink3, fontVariant: ["tabular-nums"] }]}>{`${percent}%`}</Text>
          </View>
        );
      })}
    </View>
  );
}
