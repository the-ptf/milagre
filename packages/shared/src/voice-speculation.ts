import { heardOwnVoice, onlyFiller, speakReply, type CallMessage, type CallRefs, type ReplySpeaker, type spokenRequest } from "./voice-turns.ts";

type SpokenRequest = ReturnType<typeof spokenRequest>;
type EndedTurn = ReturnType<SpokenRequest["end"]>;

/**
 * Sends a finished turn as soon as it is written down, without waiting out the continuation hold: the router works
 * while the hold runs, and its answer stays gated until the hold ends with nothing more said. A caller who goes on
 * talking resumes the request, so the next turn sends the joined words and abandons the early message.
 */
export async function sendTurn(options: {
  ended: EndedTurn;
  request: SpokenRequest;
  interrupted: boolean;
  refs: CallRefs;
  messages: () => readonly CallMessage[];
  response: () => { speaker: () => ReplySpeaker; acknowledge: () => void };
  send: (heard: string, gated: boolean) => void;
  carryOn: () => void;
}) {
  const { ended, request, refs } = options;
  const active = () => refs.live.current !== "off" && refs.live.current !== "muted";
  const heard = await ended.words;
  const real = !onlyFiller(heard) && !(options.interrupted && heardOwnVoice(heard, refs.spokenText.current));
  const early = real && request.pending(ended.id) && active();
  if (early) options.send(heard, true);
  await ended.text;
  if (!request.settle(ended.id) || !active()) return;
  if (!early) return real ? options.send(heard, false) : options.carryOn();
  openGate(options.messages(), refs, options.response().speaker);
  options.response().acknowledge();
}

/** The hold ran out with nothing more said: the early message stands, and what of its answer came starts playing. */
export function openGate(messages: readonly CallMessage[], refs: CallRefs, speaker: () => ReplySpeaker) {
  const wait = refs.waiting.current;
  if (!wait?.gated) return;
  refs.waiting.current = { ...wait, gated: false };
  speakReply(messages, refs, speaker);
}

/**
 * What the caller said over an early message's hold was only a noise: that message still stands, so the call waits on
 * it again instead of sending the same words twice. False when no early message was put aside.
 */
export function keepEarly(refs: Pick<CallRefs, "held">, request: SpokenRequest): boolean {
  const held = refs.held.current;
  if (!held?.gated || !request.holding) return false;
  request.clear();
  refs.held.current = { ...held, gated: false };
  return true;
}
