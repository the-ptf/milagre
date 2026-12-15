import { useCallback } from "react";
import { useFocusEffect } from "expo-router";

const CALL_WITHIN = 30_000;
let callUntil = 0;

/** Angelo's page starts a call once it can, if it opens soon: a widget, Siri or the Action button asked for one. */
export function callWhenReady(now = Date.now()) {
  callUntil = now + CALL_WITHIN;
}

function takeWaitingCall(now = Date.now()) {
  const due = now < callUntil;
  callUntil = 0;
  return due;
}

export function useWaitingCall(ready: boolean, start: () => void) {
  useFocusEffect(
    useCallback(() => {
      if (ready && takeWaitingCall()) start();
    }, [ready, start]),
  );
}
