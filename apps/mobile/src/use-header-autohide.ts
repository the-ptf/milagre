import { useCallback, useRef, useState } from "react";
import { SHOWN, nextAutoHide, type AutoHide } from "./header-autohide";

type Scroll = Parameters<typeof nextAutoHide>[1];

/**
 * The Chat header as the transcript scrolls under it: `under` once the transcript has left its top, and `hidden` while the
 * phone's own bar is away. The phone hides its bar only where it stands below the status bar, not in a Duo's side column
 * or top strip. `edge` is the height of the fade under it: the header's clearance, or just the status bar's when hidden.
 */
export function useHeaderAutoHide(phone: boolean, column: boolean, insets: { top: number; barBottom: number }, key: string) {
  const enabled = phone && !column && insets.barBottom > insets.top;
  const state = useRef<AutoHide & { key: string }>({ key, ...SHOWN });
  const [hiddenKey, setHiddenKey] = useState<string | null>(null);
  const [under, setUnder] = useState(false);
  const onScroll = useCallback(
    (scroll: Scroll) => {
      setUnder(scroll.offset > 4);
      const current = state.current.key === key ? state.current : SHOWN;
      const next = enabled ? nextAutoHide(current, scroll) : SHOWN;
      state.current = { key, ...next };
      setHiddenKey(next.hidden ? key : null);
    },
    [enabled, key],
  );
  const hidden = enabled && hiddenKey === key;
  const edge = useCallback((clear: number) => (hidden ? insets.top + 12 : clear), [hidden, insets.top]);
  return { under, hidden, edge, onScroll };
}
