import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { SvgXml } from "react-native-svg";
import type { Artifact } from "@milagre/shared/artifact";
import { designSvg, type DesignDocument } from "@milagre/shared/design";
import { designPreviewDocument } from "@milagre/shared/design-preview";
import type { Client } from "./client";
import { space } from "./design-tokens";
import { useTheme } from "./theme";

const PREVIEW_HEIGHT = 140;

/** A design's `document`, read from the host, for a small preview in its transcript card. */
export function useDesignDocument(client: Client | null, chatId: string | undefined, id: string, version: number): DesignDocument | null {
  const [document, setDocument] = useState<DesignDocument | null>(null);
  useEffect(() => {
    if (!client || !chatId || chatId.includes("#new:")) return;
    let live = true;
    client
      .call<Artifact>("artifact:get", [{ chatId, id, version }])
      .then((artifact) => live && artifact.format === "design" && artifact.document && setDocument(artifact.document))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [client, chatId, id, version]);
  return document;
}

/** A design's screen drawn as SVG, scaled to fit a fixed-height strip above its card's row. */
export function DesignPreview({ document }: { document: DesignDocument }) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const svg = useMemo(() => {
    try {
      return designSvg(designPreviewDocument(document), { embedFonts: false });
    } catch {
      return null;
    }
  }, [document]);
  const scale = svg && width > space.lg * 2 ? Math.min((width - space.lg * 2) / document.width, (PREVIEW_HEIGHT - space.lg * 2) / document.height) : 0;
  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{
        height: PREVIEW_HEIGHT,
        alignItems: "center",
        justifyContent: "center",
        padding: space.lg,
        backgroundColor: colors.paper,
        borderBottomWidth: 1,
        borderColor: colors.line,
      }}
    >
      {svg && scale > 0 && (
        <SvgXml xml={svg} width={Math.max(1, Math.round(document.width * scale))} height={Math.max(1, Math.round(document.height * scale))} />
      )}
    </View>
  );
}
