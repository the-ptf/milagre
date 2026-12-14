const AGENT_ACTIVITY = new Set(["step-started", "text-delta", "turn-completed", "turn-failed"]);
const HELD = 20;

const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

/**
 * When each step of a spoken message's answer happened on the host, logged once it is answered: how long Angelo spent
 * reading its context, how long the router model took to its first word, first sentence and route, and for a lookup how
 * long the hidden Chat's agent took to start and to answer. The app logs the rest (transcript, synthesis, playback).
 */
function createCallTimings({ now, log = (line) => console.info(line) }) {
  const turns = new Map();
  const stamp = (messageId, step) => {
    const turn = turns.get(messageId);
    if (turn && !turn.steps.has(step)) turn.steps.set(step, now() - turn.from);
  };
  return {
    /** `from` is when the message arrived, so a wait behind the previous message's routing counts too. */
    begin(messageId, from = now()) {
      if (turns.size >= HELD) turns.delete(turns.keys().next().value);
      turns.set(messageId, { from, steps: new Map(), chatKey: null, how: null });
    },
    stamp,
    routed(messageId, intent) {
      stamp(messageId, "routed");
      const turn = turns.get(messageId);
      if (turn) turn.how = intent;
    },
    /** The assistant's ports, noting which Chat answers a spoken message and when the message reached it. */
    sending: (ports) =>
      Object.assign(Object.create(ports), {
        async send(request) {
          const turn = turns.get(request.clientMessageId);
          if (turn) turn.chatKey = ports.chatKey(request.projectPath, request.sessionId);
          const sent = await ports.send(request);
          stamp(request.clientMessageId, "sent to Chat");
          return sent;
        },
      }),
    /** A Chat's events belong to the oldest message still waiting on it: one queued behind starts once that one is answered. */
    observe(chatKey, event) {
      if (!AGENT_ACTIVITY.has(event?.type)) return;
      const [messageId] = [...turns].find(([, turn]) => turn.chatKey === chatKey) ?? [];
      if (messageId) stamp(messageId, "agent started");
    },
    answered(messageId) {
      const turn = turns.get(messageId);
      if (!turn) return;
      turns.delete(messageId);
      const steps = [...turn.steps].map(([step, ms]) => `${step} ${seconds(ms)}`).join(", ");
      log(`[voice-turn host] ${turn.how ?? "reply"} answered ${seconds(now() - turn.from)} after the message (${steps})`);
    },
  };
}

module.exports = { createCallTimings };
