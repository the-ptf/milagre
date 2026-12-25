import { useEffect, useRef } from "react";
import { Cancel01Icon, Mic01Icon } from "@hugeicons/core-free-icons";
import { NOTICE_SECONDS } from "@milagre/shared/voice-dictation";
import { useSettings } from "../lib/settings";
import { withDictation } from "@milagre/shared/question-composer";
import { DictationNotice } from "./DictationNotice";
import { DownloadRing, DroppingArrow } from "./DownloadRing";
import { Icon } from "./primitives/Icon";
import Tooltip from "./primitives/Tooltip";
import { useDictation } from "./useDictation";

export const PILL_BUTTON = "flex size-7 shrink-0 items-center justify-center rounded-full";

/** Dictation into a pill composer: the words land after what is already typed, live while you speak. */
export function usePillDictation(scope: string, text: string, setText: (text: string) => void) {
  const base = useRef<string | null>(null);
  const dictation = useDictation("", scope, (heard, _anchor, correction) => {
    const before = base.current;
    base.current = null;
    if (before === null) return;
    const value = withDictation(before, heard);
    setText(value);
    void correction?.text.then((fixed) => setText(withDictation(before, fixed)));
  });
  const live = dictation.partial.text;
  useEffect(() => {
    if (base.current !== null && live) setText(withDictation(base.current, live));
  }, [live, setText]);
  const idle = dictation.phase === "idle";
  useEffect(() => {
    if (!idle || base.current === null) return;
    setText(base.current);
    base.current = null;
  }, [idle, setText]);
  const { error, dismiss } = dictation;
  useEffect(() => {
    if (!error || error.kind === "permission") return;
    const timer = setTimeout(dismiss, NOTICE_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [error, dismiss]);
  return {
    dictation,
    enabled: useSettings().dictationEnabled,
    start() {
      base.current = text;
      void dictation.start({ selection: { start: text.length, end: text.length } });
    },
  };
}

/** The pill's microphone: a round button, the download ring while the speech model arrives, then stop and discard. */
export function PillMic({ pill }: { pill: ReturnType<typeof usePillDictation> }) {
  const { dictation } = pill;
  if (!pill.enabled) return null;
  return (
    <span className="relative flex shrink-0">
      {dictation.error && <DictationNotice error={dictation.error} onOpenSettings={dictation.openSettings} />}
      {dictation.download ? (
        <Tooltip label={`Downloading speech model · ${Math.round((dictation.download.received / dictation.download.total) * 100)}%`} align="end">
          <button
            type="button"
            aria-label={`Downloading speech model, ${Math.round((dictation.download.received / dictation.download.total) * 100)}%. Cancel`}
            onClick={dictation.cancel}
            className={`${PILL_BUTTON} text-ink`}
          >
            <DownloadRing size={24} progress={dictation.download.received / dictation.download.total}>
              <DroppingArrow size={12} well={18} />
            </DownloadRing>
          </button>
        </Tooltip>
      ) : dictation.phase !== "idle" ? (
        <span data-dictation-capsule className="flex h-7 items-center gap-0.5 rounded-full bg-field px-0.5">
          <button
            type="button"
            aria-label="Discard dictation"
            title="Discard dictation"
            onClick={dictation.cancel}
            className="flex size-6 items-center justify-center rounded-full text-ink-2 transition-colors hover:text-ink"
          >
            <Icon icon={Cancel01Icon} size={12} />
          </button>
          {dictation.phase === "recording" ? (
            <button
              ref={dictation.setMeter}
              type="button"
              aria-label="Stop dictation"
              title="Stop dictation"
              onClick={() => void dictation.stop()}
              className="relative flex size-6 items-center justify-center rounded-full"
            >
              <span
                aria-hidden
                className="absolute inset-1 rounded-full bg-red/25 motion-safe:transition-transform motion-safe:duration-75"
                style={{ transform: "scale(calc(1 + var(--level, 0) * 0.38))" }}
              />
              <span aria-hidden className="relative block size-2.5 rounded-inline bg-red" />
            </button>
          ) : (
            <span aria-hidden className="flex size-6 items-center justify-center">
              <span className="block size-3.5 rounded-full border-2 border-line border-t-ink-2 border-r-ink-2 motion-safe:animate-spin" />
            </span>
          )}
        </span>
      ) : (
        <Tooltip label="Dictate" align="end">
          <button
            type="button"
            aria-label="Dictate"
            onClick={pill.start}
            className={`${PILL_BUTTON} text-ink-3 transition-colors hover:bg-hover hover:text-ink`}
          >
            <Icon icon={Mic01Icon} size={16} />
          </button>
        </Tooltip>
      )}
    </span>
  );
}
