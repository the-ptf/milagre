import { lazy, Suspense, useEffect, useState } from "react";
import { onDesignLibraryOpen, type DesignLibraryTarget } from "../../lib/design-library-page";
import type { AppView } from "../../lib/run-pane";

const DesignLibraryPage = lazy(() => import("./DesignLibraryPage").then((module) => ({ default: module.DesignLibraryPage })));

/**
 * The Project whose Design library `openDesignLibrary` last asked for, calling `onShow` with that view. Call it where it
 * stays mounted while a Link is shown, so a Link Chat's Designs action reaches it.
 */
export function useDesignLibraryTarget(onShow: (view: AppView) => void) {
  const [target, setTarget] = useState<DesignLibraryTarget | null>(null);
  useEffect(
    () =>
      onDesignLibraryOpen((next) => {
        setTarget(next);
        onShow("design-library");
      }),
    [onShow],
  );
  return target;
}

/** The window's Design library view: it draws `target` while `view` is "design-library". Leaving it is like leaving any other view. */
export function DesignLibraryView({ view, target }: { view: AppView; target: DesignLibraryTarget | null }) {
  if (view !== "design-library" || !target) return null;
  return (
    <Suspense fallback={null}>
      <DesignLibraryPage key={target.projectKey} target={target} />
    </Suspense>
  );
}
