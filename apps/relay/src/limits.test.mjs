import { test } from "node:test";
import assert from "node:assert/strict";
import { addressKey, createRateLimit, crowdedOut, networkKey } from "./limits.mjs";

test("addresses are counted per IPv4 address and per IPv6 /64", () => {
  assert.equal(addressKey("203.0.113.9"), "203.0.113.9");
  assert.equal(addressKey("::ffff:203.0.113.9"), "203.0.113.9");
  assert.equal(addressKey("2001:db8:0:1:aaaa::1"), "2001:db8:0:1::/64");
  assert.equal(addressKey("2001:DB8:0000:0001:ffff:ffff:ffff:ffff"), "2001:db8:0:1::/64");
  assert.equal(addressKey("2001:db8::1"), "2001:db8:0:0::/64");
  assert.notEqual(addressKey("2001:db8:0:2::1"), addressKey("2001:db8:0:1::1"));
  assert.equal(addressKey(null), "");
  assert.equal(addressKey("not:an::ip::at all"), "not:an::ip::at all");
});

test("a rate limit allows a burst, refills over time and keeps keys apart", () => {
  const clock = { at: 0 };
  const limit = createRateLimit({ burst: 3, perSecond: 0.5, now: () => clock.at });
  assert.deepEqual(
    [1, 2, 3, 4].map(() => limit.take("a")),
    [true, true, true, false],
  );
  assert.equal(limit.take("b"), true);
  clock.at = 1999;
  assert.equal(limit.take("a"), false);
  clock.at = 2000;
  assert.equal(limit.take("a"), true);
  assert.equal(limit.take("a"), false);
  clock.at = 60_000;
  assert.deepEqual(
    [1, 2, 3, 4].map(() => limit.take("a")),
    [true, true, true, false],
  );
});

test("a rate limit forgets the least recently seen key once it holds too many", () => {
  const limit = createRateLimit({ burst: 1, perSecond: 0, now: () => 0, maxKeys: 2 });
  assert.equal(limit.take("a"), true);
  assert.equal(limit.take("b"), true);
  assert.equal(limit.take("a"), false);
  assert.equal(limit.take("c"), true);
  assert.equal(limit.take("a"), false, "a was seen more recently than b");
  assert.equal(limit.take("b"), true, "b was forgotten");
});

test("a full waiting list gives up the oldest place of the network that holds the most, never one held fairly", () => {
  assert.equal(networkKey("203.0.113.9"), networkKey("203.0.113.200"));
  assert.notEqual(networkKey("203.0.113.9"), networkKey("203.0.114.9"));
  assert.equal(networkKey(addressKey("2001:db8:1:2::1")), networkKey(addressKey("2001:db8:1:ff::1")));
  assert.notEqual(networkKey(addressKey("2001:db8:1::1")), networkKey(addressKey("2001:db8:2::1")));
  const waiting = (...addresses) => addresses.map((address, at) => [at + 1, { address }]);
  assert.equal(crowdedOut(waiting("198.51.100.1", "203.0.113.1", "203.0.113.2"), "192.0.2.1"), 2);
  assert.equal(crowdedOut(waiting("198.51.100.1", "203.0.113.1"), "192.0.2.1"), null, "everyone holds one");
  assert.equal(crowdedOut(waiting("203.0.113.1", "203.0.113.2"), "203.0.113.3"), null, "a network can't push itself out");
});
