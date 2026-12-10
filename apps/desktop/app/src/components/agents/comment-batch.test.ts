import assert from "node:assert/strict";
import test from "node:test";
import { draftBatch, nextBatch, SEND_AT_ONCE, sendCommentsLabel, settleDrafts } from "./comment-batch.ts";
import type { DesignPin } from "./comment-model.ts";

const design = { id: "home", title: "Home", version: 3, format: "design" as const };
const page = { id: "report", title: "Report", version: 2, format: "html" as const };
const image = (id: string) => ({ id, name: `${id}.png`, dataUrl: "data:image/png;base64,AAAA" });
const pin = (key: string, text: string, extra: Partial<DesignPin> = {}): DesignPin => ({ key, design, x: 0.1, y: 0.2, text, ...extra });

test("a batch is the written drafts, oldest first, at most SEND_AT_ONCE", () => {
  const pins = [pin("a1111111", "Bigger"), pin("b2222222", "  "), pin("c3333333", "", { images: [image("one")] })];
  assert.deepEqual(
    nextBatch(pins).map((item) => item.key),
    ["a1111111", "c3333333"],
  );
  const many = Array.from({ length: SEND_AT_ONCE + 3 }, (_item, index) => pin(`k${index}`, `Comment ${index}`));
  assert.equal(nextBatch(many).length, SEND_AT_ONCE);
  assert.equal(nextBatch(many).at(-1)?.key, `k${SEND_AT_ONCE - 1}`);
});

test("every draft in a batch goes in one message, numbering its images among the batch's", () => {
  const { comments, images, message } = draftBatch([
    pin("a1111111", "Tighter", { images: [image("one")] }),
    pin("b2222222", "Wrong color", { w: 0.25, h: 0.1 }),
    pin("c3333333", "", { design: page, quote: "Quarterly", images: [image("two"), image("three")] }),
  ]);
  assert.deepEqual(
    images.map((item) => item.id),
    ["one", "two", "three"],
  );
  assert.equal(comments.length, 3);
  assert.equal(
    comments.some((comment) => "images" in comment),
    false,
    "the host keeps only the text",
  );
  assert.deepEqual(comments[1], { id: "b2222222", design, x: 0.1, y: 0.2, text: "Wrong color", w: 0.25, h: 0.1 });
  assert.equal(comments[2]?.text, "See the attached image.");
  assert.match(message, /^Comments on the designs and artifact:/);
  assert.match(message, /1\. \(comment a1111111\) On the design "Home".*: Tighter \[Image #1\]/);
  assert.match(message, /2\. \(comment b2222222\) .*25% wide and 10% tall: Wrong color/);
  assert.match(message, /3\. \(comment c3333333\) On the artifact "Report".*\[Image #2\] \[Image #3\]/);
});

test("a sent batch retires its drafts, keeps one edited while sending under a new key and leaves the rest", () => {
  const batch = [pin("a1111111", "Sent as is"), pin("b2222222", "Before"), pin("c3333333", "Deleted meanwhile")];
  const now = [batch[0]!, { ...batch[1]!, text: "Typed while sending" }, pin("d4444444", "Added meanwhile")];
  const left = settleDrafts(now, batch, () => "e5555555");
  assert.deepEqual(
    left.map((item) => [item.key, item.text]),
    [
      ["e5555555", "Typed while sending"],
      ["d4444444", "Added meanwhile"],
    ],
  );
});

test("the Send control explains itself", () => {
  assert.equal(sendCommentsLabel({ canSend: false, failed: false, total: 2 }), "Open this Chat to send");
  assert.equal(sendCommentsLabel({ canSend: true, failed: true, total: 2 }), "Didn't send. Try again");
  assert.equal(sendCommentsLabel({ canSend: true, failed: false, total: 1 }), "Send your comment to the agent");
  assert.equal(sendCommentsLabel({ canSend: true, failed: false, total: 3 }), "Send 3 comments to the agent");
  assert.equal(
    sendCommentsLabel({ canSend: true, failed: false, total: SEND_AT_ONCE + 1 }),
    `Send the first ${SEND_AT_ONCE} of ${SEND_AT_ONCE + 1} comments to the agent. Send again for the rest.`,
  );
});
