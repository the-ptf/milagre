import { useSyncExternalStore } from "react";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import type { FleetCommand, FleetState } from "@milagre/shared/fleet";
import {
  answeredElsewhere,
  canAnswerRequests,
  fleetAllowCommand,
  fleetDenyCommand,
  fleetMembership,
  type FleetAccess,
  type FleetAnswer,
  type FleetComputerChoice,
  type FleetMembership,
  type FleetRequest,
} from "@milagre/shared/fleet-devices";
import { bridgeFor } from "./computer-bridge";
import { useFleetSetting } from "./fleet-setting";
import { updateSettings } from "./settings";

const LOCAL_MS = 3000;
const READ_MS = 15_000;
const CLOSE_READ_MS = 5000;

export type FleetDirectory = {
  state: FleetState | null;
  membership: FleetMembership;
  error: string;
  answers: (FleetAnswer & { at: number })[];
  flash: { id: string; count: number };
};

const local = () => bridgeFor(LOCAL_COMPUTER);
const listeners = new Set<() => void>();
const answeredHere = new Set<string>();
let directory: FleetDirectory = { state: null, membership: { status: "none" }, error: "", answers: [], flash: { id: "", count: 0 } };
let requests: FleetRequest[] = [];
let closeWatchers = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let lastRead = 0;
let busy = 0;

function publish(patch: Partial<FleetDirectory>) {
  directory = { ...directory, ...patch };
  for (const listener of listeners) listener();
}

function accept(state: FleetState) {
  const membership = fleetMembership(state);
  const now = Date.now();
  if (membership.status !== "member") {
    requests = [];
    publish({ state, membership, error: "" });
    return state;
  }
  const answered = answeredElsewhere(requests, membership.snapshot, answeredHere, now).map((answer) => ({ ...answer, at: now }));
  requests = membership.snapshot.requests;
  for (const id of answeredHere) if (!requests.some((request) => request.member.id === id)) answeredHere.delete(id);
  publish({ state, membership, error: "", answers: answered.length ? [...directory.answers, ...answered] : directory.answers });
  return state;
}

async function refresh() {
  if (busy) return;
  try {
    const now = Date.now();
    const state = await local().fleetCommand({ op: "local" });
    if (busy) return;
    accept(state);
    if (state.fleet && now - lastRead >= (closeWatchers ? CLOSE_READ_MS : READ_MS)) {
      lastRead = now;
      const next = await local().fleetCommand({ op: "read" });
      if (!busy) accept(next);
    }
  } catch (error) {
    if (!busy) publish({ error: (error as Error).message });
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    void refresh();
    timer = setInterval(() => void refresh(), LOCAL_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size || !timer) return;
    clearInterval(timer);
    timer = null;
  };
}

const snapshotOf = () => directory;
export const readFleetDirectory = snapshotOf;
export const useFleetDirectory = () => useSyncExternalStore(subscribe, snapshotOf);

export async function runFleet(command: FleetCommand) {
  busy++;
  try {
    const state = await local().fleetCommand(command);
    return accept(state);
  } finally {
    busy--;
  }
}

export function watchFleetClosely() {
  closeWatchers++;
  lastRead = 0;
  void refresh();
  return () => {
    closeWatchers--;
  };
}

export function answerFleetRequest(request: FleetRequest, allow: boolean, choice: { access: FleetAccess; computers: FleetComputerChoice }) {
  answeredHere.add(request.member.id);
  return runFleet(allow ? fleetAllowCommand(request, choice) : fleetDenyCommand(request)).catch((error: Error) => {
    answeredHere.delete(request.member.id);
    throw error;
  });
}

export function dismissFleetAnswer(id: string) {
  publish({ answers: directory.answers.filter((answer) => answer.request.member.id !== id) });
}

export const flashFleetRequest = (id: string) => publish({ flash: { id, count: directory.flash.count + 1 } });

export async function connectFleetComputer(id: string) {
  await local().fleetConnect(id);
  updateSettings({ otherComputers: true });
}

export function useFleetReplacesPairing() {
  const enabled = useFleetSetting();
  const { membership } = useSyncExternalStore(enabled ? subscribe : noSubscribe, snapshotOf);
  return enabled && membership.status === "member";
}

const noSubscribe = () => () => {};

export function useFleetRequestCount() {
  const enabled = useFleetSetting();
  const { membership } = useSyncExternalStore(enabled ? subscribe : noSubscribe, snapshotOf);
  if (!enabled || membership.status !== "member" || !canAnswerRequests(membership.me)) return 0;
  return membership.snapshot.requests.length;
}
