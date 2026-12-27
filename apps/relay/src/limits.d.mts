export function addressKey(ip: string | null | undefined): string;
export function networkKey(address: string): string;
export function crowdedOut<Key>(waiting: Iterable<[Key, { address: string }]>, address: string): Key | null;
export interface RateLimit {
  /** Spends one token for `key`; false when it has none left. */
  take(key: string): boolean;
}
export function createRateLimit(options: { burst: number; perSecond: number; now?: () => number; maxKeys?: number }): RateLimit;
