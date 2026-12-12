export function addressKey(ip: string | null | undefined): string;
export interface RateLimit {
  /** Spends one token for `key`; false when it has none left. */
  take(key: string): boolean;
}
export function createRateLimit(options: { burst: number; perSecond: number; now?: () => number; maxKeys?: number }): RateLimit;
