/**
 * For each character of `next`, the index of the `prev` character it keeps, or -1 when it is new. Matches ignore case,
 * so "High" to "Extra high" keeps all four letters of "high" and only "Extra " comes in.
 */
export function morphMatches(prev: string, next: string): number[] {
  const a = [...prev.toLowerCase()];
  const b = [...next.toLowerCase()];
  const table = Array.from({ length: a.length + 1 }, () => Array.from({ length: b.length + 1 }, () => 0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const matches = Array.from({ length: b.length }, () => -1);
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) matches[j++] = i++;
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) i++;
    else j++;
  }
  return matches;
}

/** Stable keys for each character of `next`: a kept character keeps its key, a new one takes the next free number. */
export function morphKeys(prev: { text: string; keys: number[] }, next: string, seed: number): { keys: number[]; seed: number } {
  let free = seed;
  const keys = morphMatches(prev.text, next).map((at) => (at >= 0 ? (prev.keys[at] ?? free++) : free++));
  return { keys, seed: free };
}
