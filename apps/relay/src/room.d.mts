export const MAX_PHONES: number;
export const MAX_UNANSWERED: number;
export const MAX_PENDING_HOSTS: number;
export const PENDING_PER_ADDRESS: number;
export const PROOF_MS: number;
export const UNANSWERED_PER_ADDRESS: number;
export const ANSWER_MS: number;
export const HELLO_MAX: number;
export const MAX_PARKED: number;
export const HOOK: 4;
export const HOOK_SET: 5;
export const HOOK_ACK: 6;
export const HOOK_RESULT: 7;
export type Payload = string | ArrayBuffer | ArrayBufferView;
export interface RoomSocket {
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
}
export function frame(type: number, conn: bigint, payload?: Uint8Array): Uint8Array;
export function unframe(bytes: ArrayBuffer | Uint8Array): { type: number; conn: bigint; payload: Uint8Array };
/** What the room marks on a socket so a fresh room can rebuild after eviction; null once the room is done with it. */
export type RoomSocketState =
  | { role: "pending"; challenge: string; address: string; since: number }
  | { role: "host"; next: string }
  | { role: "phone"; conn: string; address?: string; since?: number; spoke?: true }
  | { role: "parked"; code: number; reason: string };
type Refusal = { code: number; reason: string };
export interface Room {
  /** Why a new host socket from `address` would be turned away right now, or null. Only when one needs their place, parks the oldest unproven hosts past their time, then one from the network holding the most. */
  hostRefusal(address?: string): Refusal | null;
  /** `address` is the client's addressKey: unproven hosts and unanswered phones are counted per address. */
  hostOpened(socket: RoomSocket, address?: string): void;
  /** Returns the hook frame handler's promise when the frame was HOOK_SET or HOOK_ACK. */
  hostMessage(socket: RoomSocket, data: Payload): void | Promise<void>;
  hostClosed(socket: RoomSocket): void;
  /** Why a new phone from `address` would be turned away right now, or null. Parks phones the Mac left unanswered past their time and, when too many wait, one from the network holding the most. */
  phoneRefusal(address?: string): Refusal | null;
  /** Sends a whole frame to the proven Mac; false when there is none or the send failed. */
  sendHost(bytes: Uint8Array): boolean;
  phoneOpened(socket: RoomSocket, address?: string): bigint | null;
  phoneMessage(socket: RoomSocket, data: Payload): void;
  phoneClosed(socket: RoomSocket): void;
  /** Rebuilds a fresh room from surviving sockets and their last marks, in the runtime's listing order. */
  restore(entries: { socket: RoomSocket; state: unknown }[]): void;
}
export function createRoom(options: {
  id: string;
  nonce?: () => Uint8Array;
  now?: () => number;
  /** Called whenever a socket's role or state changes. */
  mark?: (socket: RoomSocket, state: RoomSocketState | null) => void;
  /** The Mac proved its key and heard ready. */
  onHostReady?: () => void;
  /** A HOOK_SET or HOOK_ACK frame from the Mac on conn 0. */
  onHostFrame?: (type: number, payload: Uint8Array) => void | Promise<void>;
}): Room;
