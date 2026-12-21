// Dependency-free on purpose: runs in Node and in Hermes, which has no Buffer.
const CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const INDEX = new Int8Array(128).fill(-1);
for (let i = 0; i < CHARS.length; i++) INDEX[CHARS.charCodeAt(i)] = i;
export const CHUNK = 256 * 1024;
export const MAX_RESPONSE = 64 * 1024 * 1024;
export const BINARY = 0x01;
export const SEALED_PART = 0x06;
export const GCM_CAP = "gcm";
export const GCM_OVERHEAD = 28;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += CHARS[(n >> 18) & 63] + CHARS[(n >> 12) & 63] + (i + 1 < bytes.length ? CHARS[(n >> 6) & 63] : "=") + (i + 2 < bytes.length ? CHARS[n & 63] : "=");
  }
  return out;
}

export function fromBase64(text) {
  const clean = text.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0,
    value = 0,
    j = 0;
  for (let i = 0; i < clean.length; i++) {
    const index = INDEX[clean.charCodeAt(i)] ?? -1;
    if (index < 0) throw new Error("Not base64");
    value = ((value << 6) | index) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[j++] = (value >> bits) & 255;
    }
  }
  return out;
}

export function splitBody(bytes, size = CHUNK) {
  if (!bytes.length) return [""];
  const chunks = [];
  for (let i = 0; i < bytes.length; i += size) chunks.push(toBase64(bytes.subarray(i, i + size)));
  return chunks;
}

export function splitBodyBytes(bytes, size = CHUNK) {
  if (!bytes.length) return [new Uint8Array()];
  const chunks = [];
  for (let i = 0; i < bytes.length; i += size) chunks.push(bytes.subarray(i, i + size));
  return chunks;
}

export function encodeBinary(header, bytes) {
  const head = encoder.encode(JSON.stringify(header));
  const plain = new Uint8Array(5 + head.length + bytes.length);
  plain[0] = BINARY;
  new DataView(plain.buffer).setUint32(1, head.length);
  plain.set(head, 5);
  plain.set(bytes, 5 + head.length);
  return plain;
}

export function decodeFrame(plain) {
  if (plain[0] !== BINARY) return JSON.parse(decoder.decode(plain));
  if (plain.length < 5) throw new Error("Not a binary frame");
  const length = new DataView(plain.buffer, plain.byteOffset, plain.byteLength).getUint32(1);
  if (5 + length > plain.length) throw new Error("Not a binary frame");
  const header = JSON.parse(decoder.decode(plain.subarray(5, 5 + length)));
  if (!header || typeof header !== "object" || Array.isArray(header)) throw new Error("Not a binary frame");
  return { ...header, bytes: plain.subarray(5 + length) };
}

export function sealedPart(id, bytes) {
  const frame = new Uint8Array(5 + bytes.length);
  frame[0] = SEALED_PART;
  new DataView(frame.buffer).setUint32(1, id);
  frame.set(bytes, 5);
  return frame;
}

export function readSealedPart(frame) {
  if (frame[0] !== SEALED_PART || frame.length < 5) throw new Error("Not a sealed part");
  return { id: new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(1), bytes: frame.subarray(5) };
}

export function createAssembler() {
  const pending = new Map();
  return {
    add(part) {
      const entry = pending.get(part.id) ?? { parts: [], size: 0, status: part.status, headers: part.headers, z: part.z };
      const bytes = part.bytes ?? fromBase64(part.chunk);
      entry.size += bytes.length;
      if (entry.size > MAX_RESPONSE) {
        pending.delete(part.id);
        throw new Error("Response too large");
      }
      entry.parts.push(bytes);
      if (part.more) {
        pending.set(part.id, entry);
        return { done: false };
      }
      pending.delete(part.id);
      const body = new Uint8Array(entry.size);
      let offset = 0;
      for (const piece of entry.parts) {
        body.set(piece, offset);
        offset += piece.length;
      }
      return { done: true, status: entry.status, headers: entry.headers, body, ...(entry.z ? { z: 1 } : {}) };
    },
    drop(id) {
      pending.delete(id);
    },
  };
}
