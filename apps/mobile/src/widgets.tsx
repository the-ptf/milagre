import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AppState, Linking, Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { widgetSnapshot, widgetTheme, type WidgetSource } from "@milagre/shared/widget-snapshot";
import { allComputers } from "./all-computers";
import type { HostView } from "./all-computers-store";
import { AngeloWidgetLook } from "./angelo-widget-look";
import { callWhenReady } from "./call-when-ready";
import { useSession } from "./session";
import { getThemeSettings, subscribeTheme } from "./theme-store";
import { widgetTokens, widgetUsage } from "./widget-usage-native";
import { nativeWidgets } from "./widgets-native";

const HIDE_TITLES_KEY = "milagre.widgets.hide-titles.v1";
const WRITE_AFTER = 1000;
const REFRESH_EVERY = 60_000;
const CALL_LINK = "milagre://call-angelo";

const Context = createContext({ showsTitles: false, hideTitles: false, error: "", setHideTitles: async (_hide: boolean) => {} });
export const useWidgets = () => useContext(Context);

function widgetSources(views: readonly HostView[]): WidgetSource[] {
  return views.map((view) => ({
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
    accounts: widgetUsage.of(view.hostId),
    analytics: widgetTokens.of(view.hostId),
  }));
}

function useSnapshotWriter(hideTitles: boolean | null) {
  const session = useSession();
  const hidden = session.hosts
    .filter((host) => host.hidden)
    .map((host) => host.id)
    .join("\n");
  useEffect(() => {
    const native = nativeWidgets;
    if (!native || hideTitles === null) return;
    const hiddenComputers = new Set(hidden.split("\n").filter(Boolean));
    let written = "";
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const write = (after = WRITE_AFTER) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const views = allComputers.views().filter((view) => !hiddenComputers.has(view.hostId));
        refreshUsage(views);
        const json = JSON.stringify(widgetSnapshot(widgetSources(views), { now: Date.now(), hideTitles, theme: widgetTheme(getThemeSettings()) }));
        if (json === written) return;
        written = json;
        native.writeWidgetsAsync(json).catch(() => {
          written = "";
        });
      }, after);
    };
    const refreshUsage = (views: HostView[]) => {
      if (AppState.currentState !== "active") return;
      const online = views.filter((view) => view.state === "online").map((view) => view.hostId);
      for (const readings of [widgetUsage, widgetTokens])
        void readings.refresh(online).then((asked) => {
          if (asked && !stopped) write(0);
          return undefined;
        });
    };
    void Promise.all([widgetUsage.loaded, widgetTokens.loaded]).then(() => {
      if (!stopped) write();
      return undefined;
    });
    const unsubscribe = [allComputers.subscribe(() => write()), subscribeTheme(() => write())];
    const tick = setInterval(() => write(), REFRESH_EVERY);
    const appState = AppState.addEventListener("change", (state) => {
      if (state !== "inactive") write(0);
    });
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(tick);
      unsubscribe.forEach((stop) => stop());
      appState.remove();
    };
  }, [hideTitles, hidden]);
}

function useWidgetRoutes() {
  useEffect(() => {
    const native = nativeWidgets;
    if (!native) return;
    const take = () => {
      if (AppState.currentState !== "active") return;
      void native
        .takeWidgetRouteAsync()
        .then((url) => {
          if (url === CALL_LINK) callWhenReady();
          return url ? Linking.openURL(url) : undefined;
        })
        .catch(() => {});
    };
    take();
    const subscriptions = [AppState.addEventListener("change", take), native.addListener("widgetRoute", take)];
    return () => subscriptions.forEach((subscription) => subscription.remove());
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
    () => ({ showsTitles: Platform.OS === "ios" && !!nativeWidgets && hideTitles !== null, hideTitles: !!hideTitles, error, setHideTitles }),
    [hideTitles, error, setHideTitles],
  );
  return (
    <Context.Provider value={value}>
      {children}
      <AngeloWidgetLook />
    </Context.Provider>
  );
}
