import { ASSISTANT_TASK_ID } from "./orchestrator.mjs";
import { providerCapabilities } from "./provider-capabilities.mjs";

/** `held` is set once Stop or a failure ended the turn the messages waited on; `running` is whether a turn runs now. */
export function queueStatus({ count, held, running }) {
  if (held) return "on hold since the last turn stopped";
  if (running) return count === 1 ? "sends when this turn ends" : "each sends in its own turn, in order, after this one";
  return "starting next";
}

export const FOLLOW_UP_OPTIONS = [
  {
    value: "now",
    label: "Send now",
    description: "Steers the running turn. Agents that can't steer get it when the turn ends.",
  },
  {
    value: "queue",
    label: "Queue",
    description: "Waits for the turn to end. Send now on a queued message sends it right away. Angelo's own Chats always steer.",
  },
];

/** Angelo's own Chats (its assistant and its Project runners) steer every message, whatever the Follow-ups setting says. */
export function alwaysSteers(session) {
  return session?.orchestrator?.taskId === ASSISTANT_TASK_ID;
}

/** The delivery a composer send asks for while a turn runs: only Queue overrides the host's steer default, and never in a Chat that always steers. */
export function followUpDelivery(followUps, steers = false) {
  return followUps === "queue" && !steers ? "queue" : undefined;
}

/** A composer's follow-up while a turn runs: the delivery it asks for, and whether the message waits for the turn instead of steering it. */
export function followUpSend(followUps, { steers = false, compacting = false, provider }) {
  const delivery = followUpDelivery(followUps, steers);
  return { delivery, queuesFollowUp: delivery === "queue" || compacting || !providerCapabilities(provider).steer };
}

export function attachmentNote(item) {
  const images = item.images?.length ?? 0;
  const files = item.files?.length ?? 0;
  return [images ? `${images} image${images === 1 ? "" : "s"}` : "", files ? `${files} file${files === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");
}
