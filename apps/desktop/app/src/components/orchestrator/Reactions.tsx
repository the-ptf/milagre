import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { SmileIcon, SmilePlusIcon } from "@hugeicons/core-free-icons";
import { MORE_REACTIONS, QUICK_REACTIONS, reactionChips, reactionLabel, toggledReaction, type MessageReaction } from "@milagre/shared/orchestrator-reactions";
import { useMascotLook } from "../../lib/orchestrator-store";
import { IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { Popover } from "../primitives/Popover";
import { rovingIndex } from "../primitives/roving";

const EMOJI =
  "flex size-8 shrink-0 items-center justify-center rounded-full text-22 leading-none transition-[background-color,scale] duration-fast ease-enter hover:bg-hover-2 hover:scale-110 focus-visible:bg-hover-2 aria-pressed:bg-accent-tint";
const MORE_COLUMNS = 8;

function focusChoice(choice: HTMLElement | null | undefined) {
  choice?.focus({ preventScroll: true });
  choice?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function rove(event: KeyboardEvent<HTMLDivElement>, columns: number) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-reaction-choice]")];
  const next = items[rovingIndex(event.key, items.indexOf(document.activeElement as HTMLElement), items.length, { columns })];
  if (!next) return;
  event.preventDefault();
  focusChoice(next);
}

/** The smiley beside a message's Reply: opens the quick set (thumbs up, thumbs down, heart, laugh, party) and More for the rest; one choice closes it. */
export function ReactButton({
  end,
  reactions,
  onReact,
}: {
  end: boolean;
  reactions: readonly MessageReaction[] | undefined;
  onReact: (emoji: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const mine = reactions?.find((entry) => entry.by === "user")?.emoji ?? null;
  useEffect(() => {
    const choices = bar.current?.parentElement;
    if (!open || !choices) return;
    focusChoice(
      more
        ? choices.querySelector<HTMLElement>("[data-reaction-more] [data-reaction-choice]")
        : (choices.querySelector<HTMLElement>(`[data-reaction-choice="${mine}"]`) ?? choices.querySelector<HTMLElement>("[data-reaction-choice]")),
    );
  }, [open, more, mine]);
  const close = () => {
    setOpen(false);
    setMore(false);
  };
  const pick = (emoji: string) => {
    close();
    onReact(toggledReaction(reactions, emoji));
  };
  const choice = (emoji: string) => (
    <button
      key={emoji}
      type="button"
      data-reaction-choice={emoji}
      aria-label={emoji}
      aria-pressed={mine === emoji}
      className={EMOJI}
      onClick={() => pick(emoji)}
    >
      {emoji}
    </button>
  );
  return (
    <>
      <IconButton
        ref={anchor}
        label="React"
        icon={SmileIcon}
        size={24}
        aria-expanded={open}
        data-react-button
        onClick={() => (open ? close() : setOpen(true))}
        className={`shrink-0 transition-opacity group-hover/reply:opacity-100 focus-visible:opacity-100 ${open ? "opacity-100" : "opacity-0"}`}
      />
      {open && (
        <Popover
          anchor={anchor}
          align={end ? "end" : "start"}
          role="dialog"
          label="Reactions"
          onClose={close}
          data-reaction-bar
          className={`min-w-0! p-1! ${more ? "" : "rounded-full!"}`}
        >
          <div ref={bar} className="flex items-center gap-0.5" onKeyDown={(event) => rove(event, 0)}>
            {QUICK_REACTIONS.map(choice)}
            {!more && (
              <button type="button" data-reaction-choice="more" aria-label="More emoji" className={`${EMOJI} text-ink-2`} onClick={() => setMore(true)}>
                <Icon icon={SmilePlusIcon} size={18} />
              </button>
            )}
          </div>
          {more && (
            <div data-reaction-more className="mt-1 grid grid-cols-8 gap-0.5 border-t border-line pt-1" onKeyDown={(event) => rove(event, MORE_COLUMNS)}>
              {MORE_REACTIONS.map(choice)}
            </div>
          )}
        </Popover>
      )}
    </>
  );
}

/** The emoji on a message, a round badge over its bubble's top corner (left on the owner's, right on Angelo's); the owner's own is tinted, and a click puts or takes off theirs. */
export function ReactionChips({
  end,
  reactions,
  onReact,
}: {
  end: boolean;
  reactions: readonly MessageReaction[] | undefined;
  onReact: (emoji: string | null) => void;
}) {
  const { name } = useMascotLook();
  const chips = reactionChips(reactions);
  if (!chips.length) return null;
  return (
    <div
      data-reactions
      className={`relative z-10 -mt-3.5 flex h-8 shrink-0 items-center gap-0.5 self-start rounded-full bg-surface p-0.5 shadow-raised ring-2 ring-canvas ${end ? "-mr-4" : "-ml-4"}`}
    >
      {chips.map((chip) => (
        <button
          key={chip.emoji}
          type="button"
          data-reaction={chip.emoji}
          aria-label={reactionLabel(chip, name)}
          aria-pressed={chip.mine}
          onClick={() => onReact(toggledReaction(reactions, chip.emoji))}
          className={`flex h-7 min-w-7 items-center justify-center gap-0.5 rounded-full text-16 leading-none transition-colors hover:bg-hover-2 aria-pressed:bg-accent-tint ${chip.by.length > 1 ? "px-1.5" : ""}`}
        >
          <span>{chip.emoji}</span>
          {chip.by.length > 1 && <span className="text-11 font-medium text-ink-2 tabular-nums">{chip.by.length}</span>}
        </button>
      ))}
    </div>
  );
}
