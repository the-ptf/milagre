import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { BABYSIT_DEFAULTS, type BabysitSettings } from "./babysit.mjs";

type Patch = Partial<BabysitSettings>;
export type SaveState = "idle" | "saving" | "saved" | "error";

export function createDebouncedSave(save: (patch: Patch) => Promise<void>, ms = 500, onState?: (state: SaveState) => void) {
  let pending: Patch | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = 0;
  let generation = 0;
  let state: SaveState = "idle";
  const set = (next: SaveState) => {
    state = next;
    onState?.(next);
  };
  const flush = async () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const patch = pending;
    pending = null;
    if (!patch) return;
    const sent = generation;
    inFlight += 1;
    set("saving");
    try {
      await save(patch);
      if (sent !== generation) return;
      inFlight -= 1;
      if (!inFlight && !pending) set("saved");
    } catch {
      if (sent !== generation) return;
      inFlight -= 1;
      set("error");
    }
  };
  return {
    edit(patch: Patch) {
      pending = { ...pending, ...patch };
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => void flush(), ms);
    },
    flush,
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      pending = null;
      inFlight = 0;
      generation += 1;
    },
    get state() {
      return state;
    },
  };
}

/** A Babysit PRs text field that saves 500 ms after typing stops and on blur, and keeps what is typed while a save is out. */
export function useBabysitAutosave(
  saved: string,
  key: "instructions" | "ownRuleText",
  save: (patch: Patch) => Promise<void>,
  input: RefObject<{ blur(): void } | null>,
) {
  const [value, setValue] = useState(saved);
  const [state, setState] = useState<SaveState>(saved ? "saved" : "idle");
  const focused = useRef(false);
  const dirty = useRef(false);
  const saver = useMemo(() => createDebouncedSave(save, 500, setState), [save]);
  useEffect(() => {
    if (state === "saved") dirty.current = false;
  }, [state]);
  useEffect(() => {
    if (focused.current || dirty.current) return;
    setValue(saved);
    setState((current) => (current === "saving" ? current : saved ? "saved" : "idle"));
  }, [saved]);
  useEffect(() => () => void saver.flush(), [saver]);
  return {
    value,
    state,
    reset: () => {
      saver.cancel();
      dirty.current = false;
      focused.current = false;
      setValue(BABYSIT_DEFAULTS[key]);
      setState("idle");
      input.current?.blur();
    },
    onChange: (next: string) => {
      setValue(next);
      setState("idle");
      dirty.current = true;
      saver.edit({ [key]: next });
    },
    onFocus: () => {
      focused.current = true;
    },
    onBlur: () => {
      focused.current = false;
      void saver.flush();
    },
  };
}
