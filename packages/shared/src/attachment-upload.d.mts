export type AttachmentUploadRequest = { projectPath: string; name: string; base64: string; transferId?: string; offset?: number; totalBytes?: number };
export type UploadedAttachment = { path: string; name?: string; id?: string };
export const ATTACHMENT_CHUNK_CHARS: number;
/** A computer whose accept lists this takes `/attachments` as ATTACHMENT_PART_TYPE bodies, and a transfer's parts in any order. */
export const RAW_PARTS: string;
export const ATTACHMENT_PART_TYPE: string;
/** The request without base64 as JSON (its length as uint32 first), then the bytes base64 held. */
export function attachmentPartBody(request: AttachmentUploadRequest): Uint8Array;
export function readAttachmentPart(body: Uint8Array): { meta: Record<string, unknown>; bytes: Uint8Array };
/**
 * Sends the file whole, or as parts of a transfer: the first part alone, then `inFlight` parts at a time. Send more
 * than one at a time only to a computer that takes parts in any order (RAW_PARTS).
 */
export function uploadAttachment<T extends UploadedAttachment>(
  send: (request: AttachmentUploadRequest) => Promise<T | null>,
  request: AttachmentUploadRequest,
  createId?: () => string,
  onProgress?: (sentBytes: number, totalBytes: number) => void,
  inFlight?: number,
): Promise<T>;
