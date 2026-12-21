import { Image, View, type StyleProp, type ViewStyle } from "react-native";
import type { Attachment } from "./attachments";
import { radius } from "./design-tokens";
import { Attachment01Icon, Cancel01Icon, Image01Icon } from "./icon-data";
import { Icon } from "./icons";
import { useTheme } from "./theme";
import { DISABLED_OPACITY, IconButton, PullDown } from "./ui";

export type PhotoSource = "photos" | "camera" | "paste";

const SOURCES = [
  { id: "photos", title: "Photo Library", systemImage: "photo.on.rectangle" },
  { id: "camera", title: "Take Photo", systemImage: "camera" },
  { id: "video", title: "Record Video", systemImage: "video" },
  { id: "paste", title: "Paste image", systemImage: "doc.on.clipboard" },
] as const;

/** The button that attaches photos from the library, the camera or the clipboard, and with `onRecord` a recording. */
export function PhotoPicker({
  label = "Attach photos to your answer",
  disabled,
  small = false,
  onPick,
  onRecord,
}: {
  label?: string;
  disabled: boolean;
  small?: boolean;
  onPick: (kind: PhotoSource) => void;
  onRecord?: () => void;
}) {
  const size = small ? 32 : 44;
  return (
    <PullDown
      label={label}
      nativeTrigger={small ? { systemImage: "photo", disabled } : { systemImage: "paperclip", image: "attachment", iconSize: 18, disabled }}
      sections={[{ items: SOURCES.filter((source) => onRecord || source.id !== "video").map((source) => ({ ...source, disabled })) }]}
      onSelect={(kind) => (kind === "video" ? onRecord?.() : onPick(kind as PhotoSource))}
    >
      <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center", opacity: disabled ? DISABLED_OPACITY.control : 1 }}>
        <Icon icon={small ? Image01Icon : Attachment01Icon} tone="ink2" size={18} />
      </View>
    </PullDown>
  );
}

/** Attached photos, each with a button that removes it. */
export function PhotoStrip({
  photos,
  disabled,
  size = 64,
  inset = -10,
  style,
  onRemove,
}: {
  photos: Attachment[];
  disabled: boolean;
  size?: number;
  inset?: number;
  style?: StyleProp<ViewStyle>;
  onRemove: (id: string) => void;
}) {
  const { colors } = useTheme();
  if (!photos.length) return null;
  return (
    <View style={[{ flexDirection: "row", flexWrap: "wrap", gap: 8 }, style]}>
      {photos.map((item) => (
        <View key={item.id} style={{ width: size, height: size }}>
          <Image
            source={{ uri: item.uri }}
            accessibilityLabel={item.name}
            style={{ width: size, height: size, borderRadius: radius.control, backgroundColor: colors.field }}
          />
          <View style={{ position: "absolute", top: inset, right: inset }}>
            <IconButton label={`Remove ${item.name}`} icon={Cancel01Icon} filled size={32} disabled={disabled} onPress={() => onRemove(item.id)} />
          </View>
        </View>
      ))}
    </View>
  );
}
