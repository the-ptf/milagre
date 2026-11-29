import type { RouteSupervisor as SharedSupervisor } from "@milagre/shared/route-supervisor";
import type { RelayTransport } from "./relay-transport.ts";

export { createRouteSupervisor, PROBE_TIMEOUT } from "@milagre/shared/route-supervisor";
export type RouteSupervisor = SharedSupervisor<RelayTransport>;
