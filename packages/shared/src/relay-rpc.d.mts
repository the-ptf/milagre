export type RelayRequest = {
  t: "req";
  id: number;
  method: "GET" | "POST";
  path: string;
  headers: Record<string, string>;
  /** Base64 of this slice of the request body when bytes is absent; '' when there is none. Every part repeats id, method, path and headers. */
  chunk?: string;
  /** This slice as raw bytes: only to a computer whose accept listed "bin", which sends it as encodeBinary(header, bytes). */
  bytes?: Uint8Array;
  more: boolean;
};
export type RelayResponsePart = {
  t: "res";
  id: number;
  status: number;
  headers: Record<string, string>;
  /** Base64 of this slice of the body when bytes is absent. */
  chunk?: string;
  bytes?: Uint8Array;
  more: boolean;
  z?: 1;
  /** The body follows as `size` bytes of sealed parts, encrypted with this one-time key (base64url): only to a phone whose hello listed GCM_CAP. */
  sealed?: { key: string; size: number };
};
export type RelayLiveOpen = { t: "live-open"; id: number; path: string };
export type RelayLive = { t: "live"; id: number; data: string };
export type RelayLiveClose = { t: "live-close"; id: number; code?: number };
export type RelayPing = { t: "ping" };
export type RelayPong = { t: "pong" };
/** The messages of one window, in order, as one frame: a Mac sends these only to a device whose hello asked for "batch". */
export type RelayBatch = { t: "batch"; items: RelayMessage[] };
export type RelayMessage = RelayRequest | RelayResponsePart | RelayLiveOpen | RelayLive | RelayLiveClose | RelayPing | RelayPong | RelayBatch;

export type AssembledResponse = { done: false } | { done: true; status: number; headers: Record<string, string>; body: Uint8Array; z?: 1 };
export type ResponseAssembler = {
  add(part: RelayResponsePart): AssembledResponse;
  drop(id: number): void;
};

export const CHUNK: number;
export const MAX_RESPONSE: number;
/** First byte of a plaintext that is a JSON header (its length as uint32) followed by raw bytes, instead of JSON. */
export const BINARY: number;
/** First byte of a frame that carries a slice of a sealed body: SEALED_PART, the request id as uint32, then the bytes. */
export const SEALED_PART: number;
/** A phone that lists this opens large bodies with its native AES-256-GCM instead of the channel's JavaScript cipher. */
export const GCM_CAP: string;
/** What sealing adds to a body: the 12-byte nonce before it and the 16-byte tag after it. */
export const GCM_OVERHEAD: number;
export function sealedPart(id: number, bytes: Uint8Array): Uint8Array;
export function readSealedPart(frame: Uint8Array): { id: number; bytes: Uint8Array };
export function encodeBinary(header: object, bytes: Uint8Array): Uint8Array;
/** A sealed message's plaintext: JSON, or a binary frame whose bytes come back as `bytes`. */
export function decodeFrame(plain: Uint8Array): RelayMessage;
export function toBase64(bytes: Uint8Array): string;
export function fromBase64(text: string): Uint8Array;
export function splitBody(bytes: Uint8Array, size?: number): string[];
export function splitBodyBytes(bytes: Uint8Array, size?: number): Uint8Array[];
export function createAssembler(): ResponseAssembler;
