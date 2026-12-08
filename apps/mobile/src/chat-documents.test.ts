import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChatDocument } from "@milagre/shared/chat-documents";
import { documentChangeText, documentCount, documentLabel, documentsBlockedReason, documentsWarning, pastedDocumentUrl } from "./chat-documents.ts";

const doc = (url: string, extra: Partial<ChatDocument> = {}): ChatDocument => ({ connectorId: "notion", url, title: "", ...extra });
const listing = (documents: ChatDocument[], inherited: ChatDocument[] = [], connectors = [{ id: "notion", name: "Notion", state: "connected" }]) => ({
  documents,
  inherited,
  connectors,
  limit: 20,
});

test("a Document without a title is named by its URL", () => {
  assert.equal(documentLabel(doc("https://notion.so/a")), "https://notion.so/a");
  assert.equal(documentLabel(doc("https://notion.so/a", { title: "Spec" })), "Spec");
  assert.equal(documentChangeText({ change: "detached", title: "", url: "https://notion.so/a" }), "Document detached: https://notion.so/a");
  assert.equal(documentChangeText({ change: "attached", title: "Spec", url: "u" }), "Document attached: Spec");
});

test("the count joins a Chat's Documents with the Named Link's, once per URL", () => {
  assert.equal(documentCount(null), 0);
  assert.equal(documentCount(listing([doc("a")], [doc("a"), doc("b")])), 2);
});

test("an archived or read-only Chat can't change its Documents", () => {
  assert.equal(documentsBlockedReason({ readOnlyReason: "Shared" }), "Shared");
  assert.match(documentsBlockedReason({ archived: true }) ?? "", /Restore/);
  assert.equal(documentsBlockedReason({}), null);
});

test("the warning names a missing connector first, then pages Notion can't open", () => {
  assert.match(documentsWarning(listing([], [], [])) ?? "", /Connect Notion/);
  assert.match(documentsWarning(listing([doc("a", { access: false })])) ?? "", /can't open/);
  assert.equal(documentsWarning(listing([doc("a", { access: true })])), null);
});

test("a pasted Notion URL is offered until attached or dismissed", () => {
  const url = "https://notion.so/Spec-1";
  assert.equal(pastedDocumentUrl(`see ${url} now`, [], []), url);
  assert.equal(pastedDocumentUrl(`see ${url}`, [doc(url)], []), null);
  assert.equal(pastedDocumentUrl(`see ${url}`, [], [url]), null);
  assert.equal(pastedDocumentUrl("nothing", [], []), null);
});
