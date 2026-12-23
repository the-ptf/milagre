import { useEffect, useRef, useState } from "react";
import { Image, Pressable, Text, View, type ViewInstance } from "react-native";
import { router } from "expo-router";
import { Image01Icon } from "./icon-data";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import type { Client } from "./client";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Icon } from "./icons";
import type { OrchestratorImage } from "./orchestrator-images";
import { useTheme } from "./theme";
import { showImages, type ViewerImage } from "./viewer-store";

const read = new Map<string, Promise<OrchestratorImage[]>>();

/** A message's photos, read once per computer: they never change. */
function messagePhotos(client: Client, messageId: string) {
  const key = `${client.url}\n${messageId}`;
  let photos = read.get(key);
  if (!photos) {
    photos = client.call<OrchestratorImage[]>("orchestrator:message:images", [messageId]).then(
      (found) => (Array.isArray(found) ? found : []),
      () => {
        read.delete(key);
        return [];
      },
    );
    read.set(key, photos);
  }
  return photos;
}

function open(photos: ViewerImage[], index: number, thumbs: (ViewInstance | null)[]) {
  void Promise.all(
    photos.map(
      (photo, at) =>
        new Promise<ViewerImage>((resolve) => {
          const thumb = thumbs[at];
          if (!thumb) return resolve(photo);
          thumb.measureInWindow((x, y, width, height) => resolve(width && height ? { ...photo, from: { x, y, width, height } } : photo));
        }),
    ),
  ).then((measured) => {
    showImages(measured, index);
    return router.push("/viewer");
  });
}

/** The photos the owner sent, as Chats show them: thumbnails that open full screen. The count stands in once they're gone. */
export function SentPhotos({ message, client, onLongPress }: { message: OrchestratorMessage; client: Client | null; onLongPress?: () => void }) {
  const { colors } = useTheme();
  const [photos, setPhotos] = useState<OrchestratorImage[] | null>(null);
  const thumbs = useRef<(ViewInstance | null)[]>([]);
  const sent = message.images > 0 && !message.id.startsWith("sending-") && !!client;
  useEffect(() => {
    if (!sent || !client) return;
    let live = true;
    void messagePhotos(client, message.id).then((found) => live && setPhotos(found));
    return () => {
      live = false;
    };
  }, [client, message.id, sent]);
  if (photos?.length) {
    const viewer = photos.map((photo) => ({ name: photo.name, source: { uri: photo.dataUrl } }));
    const size = photos.length === 1 ? 220 : 130;
    return (
      <View style={{ alignSelf: "flex-end", flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: space.xs, maxWidth: 264 }}>
        {photos.map((photo, index) => (
          <Pressable
            key={photo.id}
            ref={(view) => {
              thumbs.current[index] = view;
            }}
            accessibilityRole="imagebutton"
            accessibilityLabel={`${photo.name}. Open full screen`}
            accessibilityActions={onLongPress ? [{ name: "react", label: "React" }] : undefined}
            onAccessibilityAction={(event) => event.nativeEvent.actionName === "react" && onLongPress?.()}
            onPress={() => open(viewer, index, thumbs.current)}
            onLongPress={onLongPress}
          >
            <Image
              source={{ uri: photo.dataUrl }}
              resizeMode="cover"
              style={{ width: size, height: size, borderRadius: radius.card, borderCurve: "continuous", backgroundColor: colors.canvas }}
            />
          </Pressable>
        ))}
      </View>
    );
  }
  if (!message.images || (photos === null && sent)) return null;
  return (
    <View style={{ alignSelf: "flex-end", flexDirection: "row", alignItems: "center", gap: space.xs }}>
      <Icon icon={Image01Icon} tone="ink3" size={12} />
      <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
        {message.images === 1 ? "1 photo" : `${message.images} photos`}
      </Text>
    </View>
  );
}
