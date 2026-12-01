import assert from "node:assert/strict";
import test from "node:test";
import { normalizeReplyCards, normalizeReplySources, replySources } from "./orchestrator-cards.mjs";

test("cards keep a known kind, a title and only web addresses, at most twelve", () => {
  assert.deepEqual(
    normalizeReplyCards([
      { kind: "issue", title: "  ENG-12 Passkey sign-in ", status: "In Progress", url: "https://linear.app/x/issue/ENG-12" },
      { kind: "weird", title: "A page", url: "javascript:alert(1)" },
      { kind: "event", title: "" },
      "nope",
    ]),
    [
      { kind: "issue", title: "ENG-12 Passkey sign-in", status: "In Progress", url: "https://linear.app/x/issue/ENG-12" },
      { kind: "link", title: "A page" },
    ],
  );
  assert.equal(normalizeReplyCards(Array.from({ length: 20 }, (_, index) => ({ title: `t${index}` }))).length, 12);
});

test("an answer's links become its sources, named by their text or their site", () => {
  assert.deepEqual(
    replySources("27°C. [The Weather Channel](https://weather.com/today) Alerts: https://avisos.inmet.gov.br/. Again https://weather.com/today"),
    [
      { title: "The Weather Channel", url: "https://weather.com/today" },
      { title: "avisos.inmet.gov.br", url: "https://avisos.inmet.gov.br/" },
    ],
  );
  assert.deepEqual(normalizeReplySources([{ url: "ftp://x" }, { title: "Docs", url: "https://docs.x.dev" }]), [{ title: "Docs", url: "https://docs.x.dev/" }]);
});
