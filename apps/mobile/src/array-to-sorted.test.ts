import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { installToSorted } from "./array-to-sorted.ts";

test("arrays sort into a copy on a runtime without toSorted", () => {
  const realm = vm.createContext({});
  const ArrayInRealm = vm.runInContext("delete Array.prototype.toSorted; Array", realm) as ArrayConstructor;
  installToSorted(ArrayInRealm.prototype);
  const numbers = vm.runInContext("[3, 1, 2]", realm) as number[];
  assert.deepEqual(Array.from(numbers.toSorted((a, b) => a - b)), [1, 2, 3]);
  assert.deepEqual(Array.from(numbers), [3, 1, 2]);
  assert.deepEqual(Array.from(vm.runInContext("['b', 'a'].toSorted()", realm) as string[]), ["a", "b"]);
  assert.equal(Object.keys(ArrayInRealm.prototype).includes("toSorted"), false);
});
