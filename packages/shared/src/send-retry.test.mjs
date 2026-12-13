import { test } from "node:test";
import assert from "node:assert/strict";
import { retryDelivery, retryKind, retrySend } from "./send-retry.mjs";

// A clock the waits move forward, so a test runs the whole budget at once.
function clock() {
  let time = 0;
  const waits = [];
  return {
    now: () => time,
    wait: async (ms) => {
      waits.push(ms);
      time += ms;
    },
    waits,
  };
}

test("a busy or unreachable computer is told apart from one that answered", () => {
  assert.equal(retryKind(Object.assign(new Error("Your computer is busy right now. Try again in a moment."), { status: 429 })), "unsent");
  assert.equal(retryKind(Object.assign(new Error("Bridge is closing"), { status: 503 })), "unsent");
  assert.equal(retryKind(Object.assign(new Error("Service unavailable"), { status: 503 })), "unknown");
  assert.equal(retryKind(new Error("Milagre host is disconnected. Your command was not sent.")), "unsent");
  assert.equal(retryKind(new Error("Error invoking remote method 'computers:invoke': Error: studio is offline. Your command was not sent.")), "unsent");
  assert.equal(retryKind(Object.assign(new Error("Unreachable"), { name: "RelayTransportError", code: "host-offline", retry: "unsent" })), "unsent");
  assert.equal(retryKind(Object.assign(new Error("Connection lost."), { retry: "unknown" })), "unknown");
  assert.equal(retryKind(Object.assign(new Error("The computer took too long to answer"), { status: 504 })), "unknown");
  assert.equal(retryKind(Object.assign(new Error("Mac unreachable"), { name: "RelayTransportError", code: "host-offline" })), "unknown");
  assert.equal(retryKind(Object.assign(new Error("Lost"), { name: "RelayTransportError", code: "lost" })), "unknown");
  // The bridge's own daemon call timed out, forwarded with the host's refusal status.
  assert.equal(retryKind(Object.assign(new Error("Timed out: chat:send. It may still be running."), { status: 409 })), "unknown");
  assert.equal(retryKind(new Error("Error invoking remote method 'chat:send': Error: Daemon connection closed")), "unknown");
  // The host's answers: a retry would get them again.
  assert.equal(retryKind(Object.assign(new Error("That chat is no longer in the project."), { status: 409 })), null);
  assert.equal(retryKind(Object.assign(new Error("Re-pair"), { name: "RelayTransportError", code: "bad-token" })), null);
  assert.equal(retryKind(new Error("Choose a base branch before sending.")), null);
  assert.equal(retryKind(undefined), null);
});

test("a send the computer turned away is tried again until it goes", async () => {
  const time = clock();
  let tries = 0;
  const result = await retrySend(
    async () => {
      tries++;
      if (tries < 4) throw Object.assign(new Error("busy"), { status: 429 });
      return { sessionId: 7 };
    },
    { retryable: (error) => retryKind(error) !== null, ...time },
  );
  assert.deepEqual(result, { sessionId: 7 });
  assert.equal(tries, 4);
  assert.deepEqual(time.waits, [1000, 2000, 4000]);
});

test("the waits grow to 30 s and stop when the budget runs out", async () => {
  const time = clock();
  const busy = Object.assign(new Error("busy"), { status: 429 });
  await assert.rejects(
    retrySend(
      async () => {
        throw busy;
      },
      { retryable: () => true, budget: 100_000, ...time },
    ),
    busy,
  );
  assert.deepEqual(time.waits, [1000, 2000, 4000, 8000, 15000, 30000, 30000]);
  assert.ok(time.now() <= 100_000);
});

test("an answer from the computer is not tried again", async () => {
  const time = clock();
  let tries = 0;
  const refused = Object.assign(new Error("That chat is no longer in the project."), { status: 409 });
  await assert.rejects(
    retrySend(
      async () => {
        tries++;
        throw refused;
      },
      { retryable: (error) => retryKind(error) !== null, ...time },
    ),
    refused,
  );
  assert.equal(tries, 1);
  assert.deepEqual(time.waits, []);
});

test("a call that may have run is retried only when the caller allows it", async () => {
  const time = clock();
  let tries = 0;
  const lost = Object.assign(new Error("Connection lost."), { retry: "unknown" });
  await assert.rejects(
    retrySend(
      async () => {
        tries++;
        throw lost;
      },
      { retryable: (error) => retryKind(error) === "unsent", ...time },
    ),
    lost,
  );
  assert.equal(tries, 1);
});

test("a delivery retries a lost answer too, asking the computer before each resend whether it already has the message", async () => {
  const time = clock();
  const calls = [];
  const lost = Object.assign(new Error("Connection lost."), { retry: "unknown" });
  const busy = Object.assign(new Error("busy"), { status: 429 });
  const result = await retryDelivery(
    async () => {
      calls.push("send");
      if (calls.filter((call) => call === "send").length === 1) throw busy;
      throw lost;
    },
    {
      status: async () => {
        calls.push("status");
        return calls.filter((call) => call === "status").length === 2 ? { sessionId: 3 } : null;
      },
      ...time,
    },
  );
  assert.deepEqual(result, { sessionId: 3 });
  assert.deepEqual(calls, ["send", "send", "status", "send", "status"]);
});

test("a delivery whose status check fails resends, and one past its budget asks once more before failing", async () => {
  const time = clock();
  let sends = 0;
  let checks = 0;
  const lost = Object.assign(new Error("Connection lost."), { retry: "unknown" });
  await assert.rejects(
    retryDelivery(
      async () => {
        sends++;
        throw lost;
      },
      {
        status: async () => {
          checks++;
          throw lost;
        },
        budget: 10_000,
        ...time,
      },
    ),
    lost,
  );
  assert.equal(sends, 4);
  assert.equal(checks, 4);
  let found = 0;
  const late = await retryDelivery(
    async () => {
      throw lost;
    },
    { status: async () => (++found === 4 ? { sessionId: 9 } : null), budget: 10_000, ...clock() },
  );
  assert.deepEqual(late, { sessionId: 9 });
});

test("a delivery the computer never received is resent without asking, and an answer is not retried", async () => {
  let checks = 0;
  const unsent = Object.assign(new Error("busy"), { status: 429 });
  await assert.rejects(
    retryDelivery(
      async () => {
        throw unsent;
      },
      { status: async () => (checks++, null), budget: 5_000, ...clock() },
    ),
    unsent,
  );
  assert.equal(checks, 0);
  let tries = 0;
  const refused = Object.assign(new Error("That chat is no longer in the project."), { status: 409 });
  await assert.rejects(
    retryDelivery(
      async () => {
        tries++;
        throw refused;
      },
      { status: async () => null, ...clock() },
    ),
    refused,
  );
  assert.equal(tries, 1);
});

test("a delivery that gives up after a try that may have arrived fails as unknown, even when its last try never left", async () => {
  const lost = Object.assign(new Error("Connection lost."), { retry: "unknown" });
  const unsent = Object.assign(new Error("busy"), { status: 429 });
  let sends = 0;
  const failure = await retryDelivery(
    async () => {
      sends++;
      throw sends === 1 ? lost : unsent;
    },
    {
      status: async () => {
        throw lost;
      },
      budget: 10_000,
      ...clock(),
    },
  ).catch((error) => error);
  assert.ok(sends > 1);
  assert.equal(retryKind(failure), "unknown");
  assert.equal(failure.cause, unsent);
  assert.doesNotMatch(failure.message, /not sent/);
});
