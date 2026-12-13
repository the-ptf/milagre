import { ipcErrorMessage } from "./result.mjs";

export const SEND_RETRY_DELAYS = Object.freeze([1000, 2000, 4000, 8000, 15000, 30000]);
export const SEND_RETRY_BUDGET = 10 * 60 * 1000;
export const READ_RETRY_BUDGET = 60 * 1000;
/** Ends an error's message when the computer never received the call, so the words survive any hop that keeps only the message. */
export const NOT_SENT = "Your command was not sent.";

const RELAY_LOST = new Set(["lost", "host-offline"]);

/**
 * Why a failed call may be retried: "unsent" if it never reached the host (busy, closing, disconnected), "unknown" if
 * it may have run and only its answer was lost, null for the host's own answer, which a retry would only get again.
 */
export function retryKind(error) {
  if (!error) return null;
  if (error.retry === "unsent" || error.retry === "unknown") return error.retry;
  if (error.name === "RelayTransportError") return RELAY_LOST.has(error.code) ? "unknown" : null;
  const message = ipcErrorMessage(error);
  if (error.status === 429 || (error.status === 503 && message === "Bridge is closing")) return "unsent";
  // A proxy's unavailable response doesn't prove the Mac skipped the request.
  if (error.status === 502 || error.status === 503 || error.status === 504) return "unknown";
  if (message.endsWith(NOT_SENT)) return "unsent";
  if (message.startsWith("Timed out: ") || message === "Daemon connection closed") return "unknown";
  return null;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs `attempt` until the computer answers. A failure `retryable` accepts is retried while the budget lasts; any other
 * failure, or one past the budget, is thrown.
 */
export async function retrySend(attempt, { retryable, delays = SEND_RETRY_DELAYS, budget = SEND_RETRY_BUDGET, now = Date.now, wait = sleep }) {
  const started = now();
  for (let tries = 0; ; tries++) {
    try {
      return await attempt();
    } catch (error) {
      const delay = delays[Math.min(tries, delays.length - 1)];
      if (!retryable(error) || now() + delay - started > budget) throw error;
      await wait(delay);
    }
  }
}

const MAY_HAVE_SENT = "The computer may have received this message but never confirmed it. Check the Chat before sending again.";

/**
 * Delivers a message the computer dedupes by its id: retries both kinds of failure while the budget lasts. Once a try may
 * have reached the computer, `status` is asked before every resend and before giving up; a receipt it returns is the answer.
 * Giving up after such a try fails as "unknown", even when the last try never left.
 */
export async function retryDelivery(attempt, { status, ...options }) {
  let uncertain = false;
  const receipt = () => (uncertain ? status().catch(() => null) : null);
  try {
    return await retrySend(
      async () => {
        const known = await receipt();
        if (known) return known;
        try {
          return await attempt();
        } catch (error) {
          if (retryKind(error) === "unknown") uncertain = true;
          throw error;
        }
      },
      { ...options, retryable: (error) => retryKind(error) !== null },
    );
  } catch (error) {
    const known = await receipt();
    if (known) return known;
    if (uncertain && retryKind(error) === "unsent") throw Object.assign(new Error(MAY_HAVE_SENT, { cause: error }), { retry: "unknown" });
    throw error;
  }
}
