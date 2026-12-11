import { useRef, useState } from "react";
import { Image, View } from "react-native";
import { Add01Icon, Attachment01Icon, Cancel01Icon } from "./icon-data";
import { ORCHESTRATOR_MAX_IMAGES } from "@milagre/shared/orchestrator";
import { discardPastedImage, pickAttachments, preparePastedImage, type PastedImage } from "./attachment-picker";
import type { Attachment } from "./attachments";
import { radius, space } from "./design-tokens";
import { Icon } from "./icons";
import { DISABLED_OPACITY } from "./primitives/press-style";
import { useTheme } from "./theme";
import { IconButton, PullDown } from "./ui";

export type OrchestratorImage = { id: string; name: string; dataUrl: string };
type Picked = Attachment & { image: OrchestratorImage };
type ImageSource = "photos" | "camera" | "paste";

const SEND_CHARS = 900 * 1024;
const TOO_BIG = "These photos are too big to send together. Remove one and try again.";

export function useOrchestratorImages() {
  const [{ items, error }, setDraft] = useState<{ items: Picked[]; error: string }>({ items: [], error: "" });
  const [picking, setPicking] = useState(false);
  const preparing = useRef(false);
  const committed = useRef<Picked[]>([]);
  const commit = (next: Picked[], notice = "") => {
    committed.current = next;
    setDraft({ items: next, error: notice });
  };
  /** Resolves to the 1-based numbers the added photos took, counted when they were added, for `[Image #N]` chips. */
  async function attach(source: ImageSource | PastedImage): Promise<number[]> {
    if (preparing.current) {
      if (typeof source !== "string") discardPastedImage(source);
      return [];
    }
    preparing.current = true;
    setPicking(true);
    setDraft((draft) => ({ ...draft, error: "" }));
    try {
      const added = typeof source === "string" ? await pickAttachments(source) : [await preparePastedImage(source)];
      const photos = added.filter((item): item is Picked => Boolean(item.image?.dataUrl));
      const start = committed.current.length;
      const next = [...committed.current, ...photos];
      const refused =
        next.length > ORCHESTRATOR_MAX_IMAGES
          ? `Attach at most ${ORCHESTRATOR_MAX_IMAGES} photos.`
          : next.reduce((total, item) => total + item.image.dataUrl.length, 0) > SEND_CHARS
            ? TOO_BIG
            : null;
      if (refused) {
        setDraft((draft) => ({ ...draft, error: refused }));
        return [];
      }
      commit(next, photos.length < added.length ? "Only photos can go to Angelo." : "");
      return photos.map((_, index) => start + index + 1);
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
    error,
    picking,
    attach,
    images: () => items.map((item) => item.image),
    /** The photos as of the last change, ahead of the render that shows them. */
    current: () => committed.current,
    remove: (id: string) => commit(committed.current.filter((item) => item.id !== id)),
    clear: () => commit([]),
    restore: (kept: Picked[]) => commit(kept),
  };
}

/** `round`: the pill composer's "+" in a filled circle; otherwise a paperclip. */
export function OrchestratorAttachButton({ disabled, onAttach, round = false }: { disabled: boolean; onAttach: (kind: ImageSource) => void; round?: boolean }) {
  const { colors } = useTheme();
  const circle = round ? { width: 40, height: 40, borderRadius: radius.full, overflow: "hidden" as const, backgroundColor: colors.field } : null;
  return (
    <PullDown
      label="Attach photos"
      style={circle ? [circle, { alignItems: "center", justifyContent: "center" }] : undefined}
      nativeTrigger={{ systemImage: round ? "plus" : "paperclip", image: round ? undefined : "attachment", iconSize: 18, disabled }}
      sections={[
        {
          items: [
            { id: "photos", title: "Photo Library", systemImage: "photo.on.rectangle", disabled },
            { id: "camera", title: "Take Photo", systemImage: "camera", disabled },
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
