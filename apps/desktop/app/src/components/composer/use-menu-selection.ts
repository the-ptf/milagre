import { useState } from "react";
import { menuSelection, stepMenuSelection } from "@milagre/shared/prompt-mentions";

/**
 * The selected row of a `/` or `@` menu, kept by its key so results arriving later don't move it: the first row as soon as
 * there is one, then the row the arrows or the pointer moved to, and the first row again whenever `scope` changes (the
 * menu opens or closes, the query or the Project changes).
 */
export function useMenuSelection(rows: readonly { key: string }[], scope: string) {
  const [state, setState] = useState<{ scope: string; key: string | null }>({ scope, key: null });
  const selected = menuSelection(rows, state.scope === scope ? state.key : null);
  const current = rows[selected]?.key ?? null;
  if (state.scope !== scope || state.key !== current) setState({ scope, key: current });
  return {
    selected,
    step: (step: 1 | -1) => setState({ scope, key: stepMenuSelection(rows, current, step) }),
    select: (index: number) => setState({ scope, key: rows[index]?.key ?? null }),
  };
}
