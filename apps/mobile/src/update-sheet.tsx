import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState, Image, Modal, View, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as SecureStore from "expo-secure-store";
import * as Updates from "expo-updates";
import { createUpdateController, undatedRollbackId, watchUpdates, type UpdateState } from "./update-controller";
import { lineHeight, radius, type } from "./design-tokens";
import { SpinnerRing } from "./icons";
import { useTheme } from "./theme";
import { PillButton, useAnnounce } from "./ui";

const AppUpdates = createContext<{
  state: UpdateState;
  /** A check asked for from Settings: its row shows the outcome, so an update it finds opens no sheet. */
  checkHere: () => Promise<void>;
  install: () => Promise<void>;
} | null>(null);
export function useAppUpdates() {
  const updates = useContext(AppUpdates);
  if (!updates) throw new Error("App updates need UpdateShell.");
  return updates;
}

export function UpdateShell({ children }: { children: ReactNode }) {
  const { isStartupProcedureRunning, isChecking, isDownloading, isUpdatePending, checkError, downloadError, downloadedUpdate, availableUpdate } =
    Updates.useUpdates();
  const controller = useMemo(
    () =>
      createUpdateController({
        enabled: !__DEV__ && Updates.isEnabled,
        runningUpdateId: Updates.updateId,
        isEmbeddedLaunch: Updates.isEmbeddedLaunch,
        check: Updates.checkForUpdateAsync,
        fetch: Updates.fetchUpdateAsync,
        reload: () => Updates.reloadAsync({ reloadScreenOptions: { spinner: { enabled: true } } }),
      }),
    [],
  );
  const state = useSyncExternalStore(controller.subscribe, controller.get, controller.get);
  useEffect(() => {
    controller.syncNative({
      isStartupProcedureRunning,
      isChecking,
      isDownloading,
      isUpdatePending,
      checkError,
      downloadError,
      downloadedUpdate,
      availableUpdate,
    });
    if (AppState.currentState === "active") void controller.check();
  }, [controller, isStartupProcedureRunning, isChecking, isDownloading, isUpdatePending, checkError, downloadError, downloadedUpdate, availableUpdate]);
  useEffect(
    () =>
      watchUpdates(controller, {
        active: () => AppState.currentState === "active",
        watchActive: (listener) => {
          const subscription = AppState.addEventListener("change", listener);
          return () => subscription.remove();
        },
        schedule: (refresh, ms) => {
          const timer = setInterval(refresh, ms);
          return () => clearInterval(timer);
        },
      }),
    [controller],
  );
  const { presented, dismiss, hold } = useUpdatePresentation(state);
  const checkHere = useCallback(() => {
    hold();
    return controller.check(true);
  }, [hold, controller]);
  const value = useMemo(() => ({ state, checkHere, install: controller.install }), [state, checkHere, controller]);
  return (
    <AppUpdates.Provider value={value}>
      {children}
      {presented && (
        <Modal
          visible
          presentationStyle="fullScreen"
          animationType="fade"
          onRequestClose={() => {
            if (state.status !== "restarting") dismiss();
          }}
        >
          <UpdateSheet state={state} onUpdate={() => void controller.install()} onRetry={() => void controller.check(true)} onDismiss={dismiss} />
        </Modal>
      )}
    </AppUpdates.Provider>
  );
}

const dismissedUpdateKey = "milagre.dismissed-update.v1";

export function useUpdatePresentation(state: UpdateState) {
  const [dismissedId, setDismissedId] = useState(() => {
    try {
      return SecureStore.getItem(dismissedUpdateKey);
    } catch {
      return null;
    }
  });
  const actionable = state.status === "ready" || state.status === "error";
  const eligible = actionable && state.updateId !== undatedRollbackId && (!state.updateId || state.updateId !== dismissedId);
  const [presentation, setPresentation] = useState({
    status: state.status,
    updateId: state.updateId,
    presented: eligible && AppState.currentState === "active",
    dismissed: false,
    held: false,
  });
  if (presentation.status !== state.status || presentation.updateId !== state.updateId) {
    const settled = actionable || state.status === "up-to-date" || state.status === "idle" || state.status === "check-error";
    const dismissed = (presentation.held && actionable) || (presentation.dismissed && (!state.updateId || state.updateId === presentation.updateId));
    setPresentation({
      ...presentation,
      status: state.status,
      updateId: state.updateId,
      dismissed,
      held: presentation.held && !settled,
      presented: presentation.presented || (!dismissed && eligible && AppState.currentState === "active"),
    });
  }
  const dismiss = useCallback(() => {
    setPresentation((previous) => ({ ...previous, presented: false, dismissed: true }));
    if (state.updateId) {
      setDismissedId(state.updateId);
      void SecureStore.setItemAsync(dismissedUpdateKey, state.updateId).catch(() => {});
    }
  }, [state.updateId]);
  const hold = useCallback(() => setPresentation((previous) => ({ ...previous, held: true })), []);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") setPresentation((previous) => ({ ...previous, presented: previous.presented || (!previous.dismissed && eligible) }));
    });
    return () => subscription.remove();
  }, [eligible]);
  return { presented: presentation.presented, dismiss, hold };
}

/** An update is on its way or waiting: the gear and Settings › App update carry a dot until it installs. */
export const updatePending = (state: UpdateState) => state.status === "ready" || state.status === "downloading" || state.status === "error";

export function UpdateSettingsBadge() {
  const { state } = useAppUpdates();
  const { colors } = useTheme();
  if (!updatePending(state)) return null;
  return (
    <View
      accessibilityLabel="Update available"
      pointerEvents="none"
      style={{ position: "absolute", right: 4, top: 4, width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors.green }}
    />
  );
}

export function UpdateSheet({ state, onUpdate, onRetry, onDismiss }: { state: UpdateState; onUpdate: () => void; onRetry: () => void; onDismiss: () => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const busy = state.status === "checking" || state.status === "downloading" || state.status === "restarting";
  const title =
    state.status === "checking"
      ? "Checking for updates"
      : state.status === "downloading"
        ? "Downloading update"
        : state.status === "restarting"
          ? "Updating Milagre"
          : state.status === "up-to-date"
            ? "Milagre is up to date"
            : state.status === "check-error"
              ? "Could not check for updates"
              : "Update Milagre";
  const description =
    state.status === "ready"
      ? "A newer version is ready. Update for the latest fixes, or keep going on this one."
      : state.status === "restarting"
        ? "Milagre is restarting with the new version."
        : state.status === "up-to-date"
          ? "You have the latest version."
          : busy
            ? "You can keep using Milagre while the update downloads."
            : "";
  const retry = state.status === "error" || state.status === "check-error";
  useAnnounce(state.error ? `${title}. ${state.error}` : title);
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.page,
        paddingTop: insets.top + 48,
        paddingBottom: insets.bottom + 16,
        paddingLeft: insets.left + 24,
        paddingRight: insets.right + 24,
      }}
    >
      <View style={{ alignItems: "center", gap: 8 }}>
        <Text
          accessibilityRole="header"
          style={{ color: colors.ink, fontSize: type.title2, lineHeight: lineHeight.title2, fontWeight: "600", textAlign: "center" }}
        >
          {title}
        </Text>
        {description ? (
          <Text style={{ maxWidth: 320, color: colors.ink2, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, textAlign: "center" }}>
            {description}
          </Text>
        ) : null}
        {state.error ? (
          <Text
            selectable
            accessibilityRole="alert"
            style={{ maxWidth: 320, color: colors.redInk, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, textAlign: "center" }}
          >
            {state.error}
          </Text>
        ) : null}
      </View>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 24 }}>
        <Image source={require("../assets/splash-mark-dark.png")} accessibilityIgnoresInvertColors style={{ width: 112, height: 112, tintColor: colors.ink }} />
        {busy && <SpinnerRing size={20} tone="ink2" />}
      </View>
      <View style={{ flexDirection: "row", justifyContent: "center", gap: 12 }}>
        {state.status === "up-to-date" ? (
          <PillButton title="Done" onPress={onDismiss} style={{ flex: 1, maxWidth: 240 }} />
        ) : state.status === "restarting" ? (
          <PillButton title="Restarting…" disabled onPress={onUpdate} style={{ flex: 1, maxWidth: 240 }} />
        ) : (
          <>
            <PillButton title="Not now" secondary onPress={onDismiss} />
            {state.status === "ready" || retry ? (
              <PillButton
                title={state.error ? "Try again" : "Update"}
                onPress={state.status === "ready" ? onUpdate : onRetry}
                style={{ flex: 1, maxWidth: 240 }}
              />
            ) : null}
          </>
        )}
      </View>
    </View>
  );
}
