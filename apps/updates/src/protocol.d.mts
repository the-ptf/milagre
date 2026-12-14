/** What the Worker reads from R2. */
export interface UpdatesBucket {
  getText(key: string): Promise<string | null>;
  getObject(key: string): Promise<{ body: ReadableStream | null; contentType: string | undefined; etag: string } | null>;
}
export interface SignedItem {
  signature: string | null;
}
/** The record at `pointerKey`: what a phone on this channel, platform and runtime gets, signed at publish time. */
export interface Pointer {
  version: 1;
  channel: string;
  platform: string;
  runtimeVersion: string;
  keyId: string | null;
  current:
    | ({ type: "update"; id: string; createdAt: string; manifest: string } & SignedItem)
    | ({ type: "rollBackToEmbedded"; createdAt: string; directive: string } & SignedItem);
  noUpdate: ({ directive: string } & SignedItem) | null;
  history: Array<{ type: "update" | "rollBackToEmbedded"; id?: string; createdAt: string; commit?: string; message?: string; republishedFrom?: string }>;
}
/** A Structured Field Values dictionary, as Expo sends `expo-expect-signature`. */
export function parseDictionary(header: string | null | undefined): Record<string, string | number | boolean>;
export function signatureHeader(signature: string, keyId: string | null): string;
/** The response structure the Accept header prefers, or null when it accepts none the protocol has. */
export function negotiate(accept: string | null | undefined): "multipart/mixed" | "application/expo+json" | "application/json" | null;
export function multipart(parts: Array<{ name: string; contentType: string; body: string; headers?: Record<string, string> }>, boundary: string): Uint8Array;
export function handleRequest(request: Request, options: { bucket: UpdatesBucket; defaultChannel: string; boundary?: string }): Promise<Response>;
