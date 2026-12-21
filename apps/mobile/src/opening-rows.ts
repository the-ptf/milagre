import { startTransition, useCallback, useState } from "react";

const ROW_HEIGHT = 40;
const LINE_HEIGHT = 22;
const CHARACTER_WIDTH = 9;
const FEWEST = 3;
const SCREENS = 1.5;

type Row = { hidden?: boolean; message: { body: string } };
type Screen = { width: number; height: number };

/**
 * How many of the last rows to draw: `count` once the Chat is `filled`, and before that only as many as cover the screen,
 * going by the length of their text. One long message counts for a screen at most.
 */
export function drawnRows(rows: readonly Row[], count: number, filled: boolean, { width, height }: Screen): number {
  const most = Math.min(count, rows.length);
  if (filled) return count;
  const perLine = Math.max(20, width / CHARACTER_WIDTH);
  let covered = 0;
  let shown = 0;
  for (let drawn = 1; drawn <= most; drawn++) {
    const { hidden, message } = rows[rows.length - drawn]!;
    if (hidden) continue;
    const lines = message.body.split("\n").reduce((sum, line) => sum + Math.ceil(line.length / perLine), 0);
    covered += Math.min(height, ROW_HEIGHT + lines * LINE_HEIGHT);
    if (++shown >= FEWEST && covered >= height * SCREENS) return drawn;
  }
  return count;
}

/**
 * Whether the open Chat is on screen (`placed`) and all its rows are drawn (`filled`). What the screen shows is drawn
 * first; the messages above it follow in a render that a tap or scroll can interrupt.
 */
export function useChatPlacing(chat: string) {
  const [placed, setPlaced] = useState<string | null>(null);
  const [filled, setFilled] = useState<string | null>(null);
  const fill = useCallback(() => setFilled(chat), [chat]);
  const markPlaced = useCallback(() => {
    setPlaced(chat);
    startTransition(fill);
  }, [chat, fill]);
  return { placed: placed === chat, filled: filled === chat, markPlaced, fill };
}
