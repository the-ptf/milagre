export type KeyPair = { publicKey: Uint8Array; secretKey: Uint8Array };
export type Channel = {
  seal(value: unknown): Uint8Array;
  /** Seals bytes for the other side to open with openRaw() or, for JSON, open(). */
  sealEncoded(plain: Uint8Array): Uint8Array;
  openRaw(frame: Uint8Array): Uint8Array;
  open(frame: Uint8Array): unknown;
};
export type Random = (n: number) => Uint8Array;
export type RelayAuthCode = "unknown-phone" | "bad-token" | "bad-hello";

export class RelayAuthError extends Error {
  code: RelayAuthCode;
  constructor(code: RelayAuthCode, message: string);
}

export function b64url(bytes: Uint8Array): string;
export function fromB64url(text: string): Uint8Array;
export function boxKeyPair(random: Random): KeyPair;
export function signKeyPair(random: Random): KeyPair;
export function hostIdOf(signPublicKey: Uint8Array): string;
export type DeviceKind = "phone" | "desktop";
export function helloName(value: unknown): string | null;
export function phoneHello(args: {
  phone: KeyPair;
  host: Uint8Array;
  token: string;
  random: Random;
  name?: string | null;
  kind?: DeviceKind;
  caps?: string[];
}): {
  message: Uint8Array;
  ephemeral: KeyPair;
};
export const FLEET_CHANNEL_TOKEN: string;
export function hostAccept(args: {
  host: KeyPair;
  hello: Uint8Array;
  isKnown: (phoneKey: string) => boolean;
  fleetAccess?: (id: string, kind: string) => unknown;
  canPair?: boolean | ((phoneKey: string) => boolean);
  token: string;
  random: Random;
  caps?: string[];
}): {
  fleet?: boolean;
  reply: Uint8Array;
  channel: Channel;
  phoneKey: string;
  firstPairing: boolean;
  kind: DeviceKind;
  name: string | null;
  caps: string[];
};
/** The channel, and what the computer said it takes (`caps`, empty from a computer that predates them). */
export function phoneFinish(args: { ephemeral: KeyPair; phone: KeyPair; host: Uint8Array; reply: Uint8Array }): Channel & { caps: string[] };
/** Six digits both sides of a first pairing show, so the person can check that the request is from the device in hand. */
export function phonePairingCode(args: { phone: KeyPair; host: Uint8Array }): string;
export function hostPairingCode(args: { host: KeyPair; phone: Uint8Array }): string;
/** "123456" as "123 456"; anything else unchanged. */
export function formatPairingCode(code: string): string;
