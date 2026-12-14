import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AppState, Linking } from "react-native";
import * as SecureStore from "expo-secure-store";
import { widgetSnapshot, type WidgetSource } from "@milagre/shared/widget-snapshot";
import { allComputers } from "./all-computers";
import type { HostView } from "./all-computers-store";
import { nativeActivity } from "./live-activity-native";
import { useSession } from "./session";

const HIDE_TITLES_KEY = "milagre.widgets.hide-titles.v1";
const WRITE_AFTER = 1000;
const REFRESH_EVERY = 60_000;

const Context = createContext({ available: false, hideTitles: false, error: "", setHideTitles: async (_hide: boolean) => {} });
export const useWidgets = () => useContext(Context);

function widgetSources(views: readonly HostView[], hiddenComputers: ReadonlySet<string>): WidgetSource[] {
  return views.flatMap((view) =>
    hiddenComputers.has(view.hostId)
      ? []
      : [
          {
            id: view.hostId,
            name: view.name,
            online: view.state !== "offline",
            seenAt: view.lastSuccess,
            projects: view.projects.flatMap((project) => {
              const copy = view.copies.get(project.path);
              if (project.hidden || project.link || !copy || copy.project.link) return [];
              const name = project.name || copy.project.name || project.path.split("/").at(-1) || "Project";
              return [{ path: copy.project.path, name, state: copy.project.state, runs: copy.runs.runs }];
            }),
          },
        ],
  );
}

function useSnapshotWriter(hideTitles: boolean | null) {
  const session = useSession();
  const hidden = session.hosts
    .filter((host) => host.hidden)
    .map((host) => host.id)
    .join("\n");
  useEffect(() => {
    const native = nativeActivity;
    if (!native || hideTitles === null) return;
    const hiddenComputers = new Set(hidden.split("\n").filter(Boolean));
    let written = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const write = (after = WRITE_AFTER) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const json = JSON.stringify(widgetSnapshot(widgetSources(allComputers.views(), hiddenComputers), { now: Date.now(), hideTitles }));
        if (json === written) return;
        written = json;
        native.writeWidgetsAsync(json).catch(() => {
          written = "";
        });
      }, after);
    };
    write();
    const unsubscribe = allComputers.subscribe(() => write());
    const tick = setInterval(() => write(), REFRESH_EVERY);
    const appState = AppState.addEventListener("change", (state) => {
      if (state !== "inactive") write(0);
    });
    return () => {
      clearTimeout(timer);
      clearInterval(tick);
      unsubscribe();
      appState.remove();
    };
  }, [hideTitles, hidden]);
}

function useWidgetRoutes() {
  useEffect(() => {
    const take = () => {
      void nativeActivity
        ?.takeWidgetRouteAsync()
        .then((url) => (url ? Linking.openURL(url) : undefined))
        .catch(() => {});
    };
    take();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") take();
    });
    return () => subscription.remove();
  }, []);
}

/** Keeps the home screen and lock screen widgets' snapshot current and opens what a widget's quick action asked for. */
export function WidgetsProvider({ children }: { children: ReactNode }) {
  const [hideTitles, setHide] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    SecureStore.getItemAsync(HIDE_TITLES_KEY)
      .then((value) => setHide(value === "on"))
      .catch(() => setError("Could not read the widget settings."));
  }, []);
  useSnapshotWriter(hideTitles);
  useWidgetRoutes();
  const setHideTitles = useCallback(async (hide: boolean) => {
    setError("");
    try {
      await SecureStore.setItemAsync(HIDE_TITLES_KEY, hide ? "on" : "off", { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
      setHide(hide);
    } catch {
      setError("Could not save the widget setting.");
    }
  }, []);
  const value = useMemo(
    () => ({ available: !!nativeActivity && hideTitles !== null, hideTitles: !!hideTitles, error, setHideTitles }),
    [hideTitles, error, setHideTitles],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
