export function fleetCommand(input: { fleet: string; actor: string; command: unknown; state: unknown; now: number }): {
  state: unknown;
  result: unknown;
  heartbeat?: boolean;
};
