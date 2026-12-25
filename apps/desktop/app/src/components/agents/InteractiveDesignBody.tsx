import { useEffect, useRef, useState } from "react";
import { DESIGN_STILL_LIMIT, type Artifact } from "@milagre/shared/artifact";
import { ArtifactFrame } from "./ArtifactFrame";
import { useFramedHtml } from "./artifact-read";
import { designStills, useDesignStill, useStillTurn } from "./design-stills";

const STILL_WAIT = 8000;

/** An interactive design on the canvas: it runs while it is live, and shows a still picture of itself the rest of the time. */
export function InteractiveDesignBody({
  artifact,
  title,
  previewKey,
  allowLive,
  live,
  onPainted,
}: {
  artifact: Artifact;
  title: string;
  previewKey: string;
  allowLive: boolean;
  live: boolean;
  onPainted: (ready: boolean) => void;
}) {
  const still = useDesignStill(previewKey);
  const turn = useStillTurn(previewKey, allowLive && !live && still === undefined);
  const [stillShown, setStillShown] = useState(false);
  const [frameShown, setFrameShown] = useState(false);
  const runs = allowLive && (live || turn || still === null || (frameShown && !stillShown));
  const painted = stillShown || frameShown;
  useEffect(() => {
    onPainted(painted);
  }, [painted, onPainted]);
  return (
    <div className="relative size-full" data-painted={painted || undefined} data-slot="design-renderer" data-running={runs || undefined}>
      {typeof still === "string" && (
        <div inert aria-hidden={frameShown || undefined} className="absolute inset-0" style={{ opacity: stillShown ? 1 : 0 }}>
          <ArtifactFrame html={still} title={title} still preview onLoad={() => setStillShown(true)} />
        </div>
      )}
      {runs && <RunningFrame artifact={artifact} title={title} previewKey={previewKey} onShown={setFrameShown} />}
    </div>
  );
}

function RunningFrame({ artifact, title, previewKey, onShown }: { artifact: Artifact; title: string; previewKey: string; onShown: (shown: boolean) => void }) {
  const html = useFramedHtml(artifact);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    onShown(shown);
    return () => onShown(false);
  }, [shown, onShown]);
  useEffect(() => {
    if (designStills.get(previewKey) !== undefined) return;
    const answer = (still: string | null) => {
      if (designStills.get(previewKey) === undefined) designStills.keep(previewKey, still);
    };
    const timer = setTimeout(() => answer(null), STILL_WAIT);
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow || event.data?.milagreStill !== 1) return;
      clearTimeout(timer);
      const still: unknown = event.data.html;
      answer(typeof still === "string" && still.length > 0 && still.length <= DESIGN_STILL_LIMIT ? still : null);
    };
    window.addEventListener("message", onMessage);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
    };
  }, [previewKey]);
  return (
    <div
      inert={!shown}
      aria-hidden={!shown || undefined}
      className="absolute inset-0 transition-opacity duration-[120ms] motion-reduce:transition-none"
      style={{ opacity: shown ? 1 : 0 }}
    >
      <ArtifactFrame
        html={html}
        title={title}
        code
        frameRef={frame}
        onLoad={() => {
          setShown(true);
          frame.current?.contentWindow?.postMessage({ milagreStill: 1 }, "*");
        }}
      />
    </div>
  );
}
