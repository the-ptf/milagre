import assert from "node:assert/strict";
import test from "node:test";
import type { ChatDocument, ChatDocumentsListing } from "@milagre/shared/chat-documents";
import { attachBlocker, documentLabel, documentsCount, documentWarning } from "./documents.ts";

const doc = (url: string, extra: Partial<ChatDocument> = {}): ChatDocument => ({ connectorId: "notion", url, title: "", ...extra });
const listing = (extra: Partial<ChatDocumentsListing> = {}): ChatDocumentsListing => ({
  documents: [],
  inherited: [],
  connectors: [{ id: "notion", name: "Notion", state: "connected" }],
  limit: 20,
  ...extra,
});

test("a Document without a title is named by its URL", () => {
  assert.equal(documentLabel(doc("https://notion.so/a")), "https://notion.so/a");
  assert.equal(documentLabel(doc("https://notion.so/a", { title: "Spec" })), "Spec");
});

test("a missing connector outranks a page the connector can't open", () => {
  assert.equal(documentWarning(doc("https://notion.so/a", { access: false }), listing({ connectors: [] })), "no-connector");
  assert.equal(documentWarning(doc("https://notion.so/a", { access: false }), listing()), "no-access");
  assert.equal(documentWarning(doc("https://notion.so/a", { access: true }), listing()), null);
  assert.equal(documentWarning(doc("https://notion.so/a"), listing()), null);
});

test("the count joins the Chat's and the Named Link's Documents once per URL", () => {
  assert.equal(documentsCount(listing({ documents: [doc("https://notion.so/a")], inherited: [doc("https://notion.so/a"), doc("https://notion.so/b")] })), 2);
});

test("attaching is refused for other services, a missing connector and the 21st Document, but not for an update", () => {
  assert.match(attachBlocker(listing(), "https://example.com/x") ?? "", /notion\.so/);
  assert.match(attachBlocker(listing({ connectors: [] }), "https://notion.so/a") ?? "", /Connect Notion/);
  const full = listing({ documents: Array.from({ length: 20 }, (_, index) => doc(`https://notion.so/p-${index}`)) });
  assert.match(attachBlocker(full, "https://notion.so/new") ?? "", /limit/);
  assert.equal(attachBlocker(full, "https://notion.so/p-3"), null);
  assert.equal(attachBlocker(listing(), "https://www.notion.so/Spec-1?pvs=4"), null);
});
