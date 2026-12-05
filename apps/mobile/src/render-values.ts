import { useState } from "react";

export function sameRenderValues(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameRenderValues(a[key], b[key]));
}

export function useRenderValues<T>(next: T): T {
  const [previous, setPrevious] = useState(next);
  if (sameRenderValues(previous, next)) return previous;
  setPrevious(next);
  return next;
}
