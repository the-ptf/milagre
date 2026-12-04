import { useLayoutEffect, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { MessageSquareQuoteIcon } from "@hugeicons/core-free-icons";
import { quoteLabel, type ComposerQuote } from "@milagre/shared/prompt-parts";
import { CHIP, ICON_SIZE } from "./PromptChip";
import Tooltip from "./primitives/Tooltip";

const TOOLTIP_CHARACTERS = 600;
const tooltipText = (text: string) => (text.length > TOOLTIP_CHARACTERS ? `${text.slice(0, TOOLTIP_CHARACTERS).trimEnd()}…` : text);

/** A `[Quote #N]` token in the composer: the start of its passage, the whole of it (and where it came from) on hover. */
export function QuoteChip({ index, quote }: { index: number; quote?: ComposerQuote }) {
  const label = quote ? `“${quote.text.replace(/\s+/g, " ").trim()}` : quoteLabel(index);
  return (
    <span data-chip="quote" data-source={quote?.source} className={`${CHIP} max-w-[min(14rem,100%)] border-line-strong bg-hover text-ink`}>
      <HugeiconsIcon icon={MessageSquareQuoteIcon} size={ICON_SIZE} strokeWidth={1.8} aria-hidden className="shrink-0 text-ink-2" />
      <Tooltip label={quote ? (quote.source ? `${quote.source}: ${tooltipText(quote.text)}` : tooltipText(quote.text)) : label} wrap className="flex min-w-0">
        <span data-quote-text className="truncate self-baseline">
          {label}
        </span>
      </Tooltip>
    </span>
  );
}

export function SentQuote({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [clamped, setClamped] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element && !open) setClamped(element.scrollHeight > element.clientHeight + 1);
  }, [text, open]);
  const expandable = clamped || open;
  return (
    <div
      ref={ref}
      data-sent-quote
      role={expandable ? "button" : undefined}
      tabIndex={expandable ? 0 : undefined}
      aria-expanded={expandable ? open : undefined}
      onClick={expandable ? () => window.getSelection()?.isCollapsed !== false && setOpen((current) => !current) : undefined}
      onKeyDown={
        expandable
          ? (event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              setOpen((current) => !current);
            }
          : undefined
      }
      className={`border-l-2 border-line-strong pl-2 text-12 leading-[1.45] break-words whitespace-pre-wrap text-ink-3 [overflow-wrap:anywhere] ${open ? "" : "line-clamp-3"} ${expandable ? "cursor-pointer" : ""}`}
    >
      {text}
    </div>
  );
}
