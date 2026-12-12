/**
 * The phone Chat header slides away while the user scrolls down the transcript and comes back when they scroll up, or
 * when the transcript reaches its top or its very end. Only a scroll the user drives counts: following a streaming
 * reply or jumping to the end never hides it.
 */
export const HIDE_AFTER = 24;
export const SHOW_AFTER = 12;
export const EDGE_ZONE = 8;

export type AutoHide = { hidden: boolean; travel: number };
export const SHOWN: AutoHide = { hidden: false, travel: 0 };

export function nextAutoHide(
  state: AutoHide,
  { offset, previous, distance, user }: { offset: number; previous: number; distance: number; user: boolean },
): AutoHide {
  if (offset <= EDGE_ZONE || distance <= EDGE_ZONE) return state.hidden || state.travel ? SHOWN : state;
  const delta = offset - previous;
  if (!user || delta === 0) return state;
  const travel = Math.sign(delta) === Math.sign(state.travel) ? state.travel + delta : delta;
  if (!state.hidden && travel > HIDE_AFTER) return { hidden: true, travel: 0 };
  if (state.hidden && -travel > SHOW_AFTER) return SHOWN;
  return { hidden: state.hidden, travel };
}
