import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { splitBody, splitBodyBytes, createAssembler, toBase64, fromBase64, encodeBinary, decodeFrame } from "./relay-rpc.mjs";

test("base64 matches Buffer for every remainder length", () => {
  for (let n = 0; n < 12; n++) {
    const bytes = new Uint8Array(randomBytes(n));
    assert.equal(toBase64(bytes), Buffer.from(bytes).toString("base64"));
    assert.deepEqual(fromBase64(Buffer.from(bytes).toString("base64")), bytes);
  }
});

test("fromBase64 rejects non-base64 text", () => {
  assert.throws(() => fromBase64("ab$d"), /Not base64/);
  assert.throws(() => fromBase64("abé="), /Not base64/);
  assert.throws(() => fromBase64("a=b="), /Not base64/);
});

test("chunked body round trip (10 MB)", () => {
  const body = new Uint8Array(randomBytes(10 * 1024 * 1024));
  const chunks = splitBody(body);
  assert.ok(chunks.length > 1);
  const assembler = createAssembler();
  let result;
  chunks.forEach((chunk, i) => {
    result = assembler.add({ t: "res", id: 7, status: 200, headers: { "content-type": "image/png" }, chunk, more: i < chunks.length - 1 });
  });
  assert.equal(result.done, true);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, body);
});

test("an empty body is one empty chunk", () => {
  assert.deepEqual(splitBody(new Uint8Array()), [""]);
  assert.deepEqual(splitBodyBytes(new Uint8Array()), [new Uint8Array()]);
  const result = createAssembler().add({ t: "res", id: 1, status: 204, headers: {}, bytes: new Uint8Array(), more: false, z: 1 });
  assert.equal(result.done, true);
  assert.deepEqual(result.body, new Uint8Array());
  assert.equal(result.z, 1);
});

test("splitBodyBytes returns binary subarrays of the requested size", () => {
  const body = randomBytes(17);
  const chunks = splitBodyBytes(body, 6);
  assert.deepEqual(
    chunks.map((chunk) => chunk.length),
    [6, 6, 5],
  );
  assert.deepEqual(Buffer.concat(chunks), body);
  assert.equal(chunks[0].buffer, body.buffer);
});

test("binary parts with mixed sizes assemble and keep the first part's compression marker", () => {
  const body = new Uint8Array(randomBytes(23));
  const chunks = [body.subarray(0, 1), body.subarray(1, 9), body.subarray(9)];
  const assembler = createAssembler();
  let result;
  chunks.forEach((bytes, index) => {
    result = assembler.add({ t: "res", id: 8, status: 200, headers: { etag: "v1" }, bytes, more: index < chunks.length - 1, ...(index === 0 ? { z: 1 } : {}) });
  });
  assert.equal(result.done, true);
  assert.equal(result.status, 200);
  assert.deepEqual(result.headers, { etag: "v1" });
  assert.deepEqual(result.body, body);
  assert.equal(result.z, 1);
});

test("drop mid-body forgets the partial response", () => {
  const assembler = createAssembler();
  assert.equal(assembler.add({ t: "res", id: 1, status: 200, headers: {}, chunk: toBase64(new Uint8Array([1])), more: true }).done, false);
  assembler.drop(1);
  const result = assembler.add({ t: "res", id: 1, status: 200, headers: {}, chunk: toBase64(new Uint8Array([2])), more: false });
  assert.deepEqual(result.body, new Uint8Array([2]));
});

test("more than 64 MiB for one response is refused", () => {
  const assembler = createAssembler();
  const big = toBase64(new Uint8Array(1024 * 1024));
  assert.throws(() => {
    for (let i = 0; i < 65; i++) assembler.add({ t: "res", id: 3, status: 200, headers: {}, chunk: big, more: true });
  }, /too large/);
});

test("interleaved responses assemble independently", () => {
  const assembler = createAssembler();
  const part = (id, byte, more) => ({ t: "res", id, status: 200 + id, headers: {}, chunk: toBase64(new Uint8Array([byte])), more });
  assembler.add(part(1, 1, true));
  assembler.add(part(2, 9, true));
  const two = assembler.add(part(2, 8, false));
  const one = assembler.add(part(1, 2, false));
  assert.deepEqual(two.body, new Uint8Array([9, 8]));
  assert.equal(two.status, 202);
  assert.deepEqual(one.body, new Uint8Array([1, 2]));
});

test("a binary frame carries its JSON header and raw bytes, and JSON frames still decode", () => {
  const bytes = new Uint8Array(randomBytes(300));
  const header = { t: "req", id: 3, method: "POST", path: "/attachments", headers: { "content-type": "application/octet-stream" }, more: false };
  const plain = encodeBinary(header, bytes);
  assert.equal(plain.length, 5 + JSON.stringify(header).length + bytes.length);
  assert.deepEqual(decodeFrame(plain), { ...header, bytes });
  assert.deepEqual(decodeFrame(new TextEncoder().encode('{"t":"ping"}')), { t: "ping" });
  assert.throws(() => decodeFrame(new Uint8Array([1, 0, 0, 1, 0, 123])), /binary frame/);
  assert.throws(() => decodeFrame(encodeBinary([], bytes)), /binary frame/);
});
