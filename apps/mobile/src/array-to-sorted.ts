// Hermes in the shipped app has Array.prototype.toReversed and findLast but not toSorted; calling it aborted the app.
export function installToSorted(prototype: object = Array.prototype) {
  if (typeof (prototype as { toSorted?: unknown }).toSorted === "function") return;
  Object.defineProperty(prototype, "toSorted", {
    value: function toSorted<T>(this: ArrayLike<T>, compare?: (a: T, b: T) => number) {
      return Array.prototype.slice.call(this).sort(compare);
    },
    writable: true,
    configurable: true,
  });
}

installToSorted();
