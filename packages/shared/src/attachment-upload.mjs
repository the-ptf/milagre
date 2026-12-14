import { MAX_ATTACHMENT_BYTES } from "./limits.mjs";
import { fromBase64 } from "./relay-rpc.mjs";
export const ATTACHMENT_CHUNK_CHARS = 512 * 1024;
export const RAW_PARTS = "raw-parts";
export const ATTACHMENT_PART_TYPE = "application/vnd.milagre.attachment-part";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function attachmentPartBody(request) {
  const { base64, ...meta } = request;
  const head = encoder.encode(JSON.stringify(meta));
  const bytes = fromBase64(base64);
  const body = new Uint8Array(4 + head.length + bytes.length);
  new DataView(body.buffer).setUint32(0, head.length);
  body.set(head, 4);
  body.set(bytes, 4 + head.length);
  return body;
}

export function readAttachmentPart(body) {
  if (body.length < 4) throw new Error("Invalid attachment part");
  const length = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(0);
  if (4 + length > body.length) throw new Error("Invalid attachment part");
  const meta = JSON.parse(decoder.decode(body.subarray(4, 4 + length)));
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) throw new Error("Invalid attachment part");
  return { meta, bytes: body.subarray(4 + length) };
}

export async function uploadAttachment(send, request, createId = () => globalThis.crypto.randomUUID(), onProgress, inFlight = 1) {
  const { base64 } = request;
  const totalBytes = (base64.length / 4) * 3 - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
  if (totalBytes > MAX_ATTACHMENT_BYTES) throw new Error("Each attachment must be 50 MiB or smaller.");
  if (base64.length <= ATTACHMENT_CHUNK_CHARS) {
    const file = await send(request);
    if (!file) throw new Error("Attachment upload did not finish. Try again.");
    onProgress?.(totalBytes, totalBytes);
    return file;
  }
  const transferId = createId();
  const partBytes = (ATTACHMENT_CHUNK_CHARS / 4) * 3;
  let result = null;
  let sent = 0;
  let next = 0;
  let failed = false;
  const sendPart = async (start) => {
    const offset = (start / 4) * 3;
    const answer = await send({ ...request, base64: base64.slice(start, start + ATTACHMENT_CHUNK_CHARS), transferId, offset, totalBytes });
    if (answer) result = answer;
    sent += Math.min(totalBytes, offset + partBytes) - offset;
    onProgress?.(sent, totalBytes);
  };
  const lane = async () => {
    while (!failed && next < base64.length) {
      const start = next;
      next += ATTACHMENT_CHUNK_CHARS;
      try {
        await sendPart(start);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  onProgress?.(0, totalBytes);
  next = ATTACHMENT_CHUNK_CHARS;
  await sendPart(0);
  await Promise.all(Array.from({ length: Math.max(1, inFlight) }, lane));
  if (!result) throw new Error("Attachment upload did not finish. Try again.");
  return result;
}
