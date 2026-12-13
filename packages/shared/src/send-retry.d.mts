export const SEND_RETRY_DELAYS: readonly number[];
export const SEND_RETRY_BUDGET: number;
export const READ_RETRY_BUDGET: number;
/** Ends an error's message when the computer never received the call, so the words survive any hop that keeps only the message. */
export const NOT_SENT: string;
export const TASK_CHAT_CHANGED: string;
export type RetryKind = "unsent" | "unknown";
export function retryKind(error: unknown): RetryKind | null;
export function retrySend<T>(
  attempt: () => Promise<T>,
  options: {
    retryable: (error: unknown) => boolean;
    delays?: readonly number[];
    budget?: number;
    now?: () => number;
    wait?: (ms: number) => Promise<void>;
  },
): Promise<T>;
export function retryDelivery<T>(
  attempt: () => Promise<T>,
  options: {
    status: () => Promise<T | null>;
    delays?: readonly number[];
    budget?: number;
    now?: () => number;
    wait?: (ms: number) => Promise<void>;
  },
): Promise<T>;
