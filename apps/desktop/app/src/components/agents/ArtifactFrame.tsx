import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ARTIFACT_CSP,
  DESIGN_CODE_CSP,
  ARTIFACT_PAGE,
  artifactCsp,
  artifactDocument,
  readPageMessage,
  type Artifact,
  type ArtifactAsset,
  type ArtifactPageMessage,
  type PagePin,
} from "@milagre/shared/artifact";

export type PageState = {
  mode?: { input: "mouse"; comment: boolean; cursor?: string; draft?: string };
  pins?: PagePin[];
  watch?: string | null;
  scale?: number;
  reveal?: { key: string; nonce: number };
};

export type PageFiles = { chatId: string; assets: ArtifactAsset[] };
export const pageFiles = (chatId: string | null | undefined, artifact: Artifact | null | undefined): PageFiles | undefined =>
  chatId && artifact?.format === "html" && artifact.assets?.length ? { chatId, assets: artifact.assets } : undefined;
const PREVIEW_CSP = artifactCsp("milagre-artifact:");

export function tellPage(frame: HTMLIFrameElement | null, command: Record<string, unknown> & { t: string }) {
  frame?.contentWindow?.postMessage({ ...command, milagre: ARTIFACT_PAGE }, "*");
}

export function ArtifactFrame({
  html,
  title,
  preview = false,
  format = "design",
  code = false,
  still = false,
  page,
  onPage,
  frameRef,
  files,
  onLoad,
}: {
  html: string;
  title: string;
  preview?: boolean;
  format?: "design" | "html";
  code?: boolean;
  /** A still picture of an interactive design: nothing in it runs. */
  still?: boolean;
  files?: PageFiles;
  page?: PageState;
  onPage?: (message: ArtifactPageMessage) => void;
  frameRef?: React.RefObject<HTMLIFrameElement | null>;
  onLoad?: () => void;
}) {
  const document = useMemo(() => artifactDocument(html, { page: format === "html", code }), [html, format, code]);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const ready = useRef(false);
  const told = useRef<Record<string, string>>({});
  const pageRef = useRef(page);
  pageRef.current = page;
  const onPageRef = useRef(onPage);
  onPageRef.current = onPage;
  const tell = useCallback((all: boolean) => {
    const state = pageRef.current;
    if (!ready.current || !state) return;
    const parts: [string, Record<string, unknown> & { t: string }][] = [];
    if (state.mode) parts.push(["mode", { t: "mode", ...state.mode }]);
    if (state.scale !== undefined) parts.push(["scale", { t: "scale", s: state.scale }]);
    if (state.pins) parts.push(["pins", { t: "pins", pins: state.pins, watch: state.watch ?? null }]);
    if (state.reveal) parts.push(["reveal", { t: "reveal", k: state.reveal.key, n: state.reveal.nonce }]);
    for (const [name, command] of parts) {
      const key = JSON.stringify(command);
      if (!all && told.current[name] === key) continue;
      told.current[name] = key;
      tellPage(frame.current, command);
    }
  }, []);
  useEffect(() => tell(false));
  useEffect(() => {
    if (format !== "html") return;
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const data = event.data as { milagre?: unknown } | null;
      if (!data || typeof data !== "object" || data.milagre !== ARTIFACT_PAGE) return;
      const message = readPageMessage(data);
      if (!message) return;
      if (message.t === "ready") {
        ready.current = true;
        tell(true);
      }
      onPageRef.current?.(message);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [format, tell]);
  const setFrame = useCallback(
    (element: HTMLIFrameElement | null) => {
      frame.current = element;
      ready.current = false;
      if (frameRef) frameRef.current = element;
    },
    [frameRef],
  );
  const [registered, setRegistered] = useState<{ html: string; files: string; url: string } | null>(null);
  const [previewError, setPreviewError] = useState("");
  const filesKey = files ? `${files.chatId}\n${files.assets.map((asset) => `${asset.name}:${asset.hash}`).join("\n")}` : "";
  const filesRef = useRef(files);
  filesRef.current = files;
  useEffect(() => {
    if ((format !== "html" && !code && !still) || !window.milagre?.createArtifactPreview) return;
    let live = true;
    let url: string | undefined;
    setPreviewError("");
    void window.milagre
      .createArtifactPreview(html, still ? { inline: true } : code ? { code: true } : filesRef.current)
      .then((value) => {
        url = value;
        if (live) setRegistered({ html, files: filesKey, url });
        else void window.milagre.releaseArtifactPreview(url);
      })
      .catch((cause) => {
        if (live) setPreviewError(String(cause));
      });
    return () => {
      live = false;
      if (url) void window.milagre.releaseArtifactPreview(url);
    };
  }, [html, format, code, still, filesKey]);
  const isolated = (format === "html" || code || still) && !!window.milagre?.createArtifactPreview;
  const url = registered?.html === html && registered.files === filesKey ? registered.url : undefined;
  if (isolated && !url)
    return (
      <div role={previewError ? "alert" : "status"} className={`grid size-full place-items-center text-12 ${previewError ? "text-red-ink" : "text-ink-3"}`}>
        {previewError || (code || still ? "Loading design…" : "Loading artifact…")}
      </div>
    );
  return (
    <iframe
      ref={setFrame}
      onLoad={onLoad}
      title={title}
      srcDoc={isolated ? undefined : document}
      src={isolated ? url : undefined}
      sandbox={still ? "" : "allow-scripts"}
      // The policy a second time, as the embedder's (Chromium holds the document to it), beside the <meta> inside.
      {...{ csp: code ? DESIGN_CODE_CSP : isolated && !still ? PREVIEW_CSP : ARTIFACT_CSP }}
      referrerPolicy="no-referrer"
      tabIndex={preview ? -1 : undefined}
      className={`block size-full border-0 bg-paper ${preview ? "pointer-events-none" : ""}`}
    />
  );
}
