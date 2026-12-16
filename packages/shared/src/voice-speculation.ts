import {
  heardOwnVoice,
  onlyFiller,
  speakReply,
  type CallMessage,
  type CallRefs,
  type CallWaiting,
  type ReplySpeaker,
  type spokenRequest,
} from "./voice-turns.ts";

type SpokenRequest = ReturnType<typeof spokenRequest>;
type EndedTurn = ReturnType<SpokenRequest["end"]>;

/**
 * Sends a finished turn as soon as it is written down, without waiting out the continuation hold: the router works
 * while the hold runs, the host holds back whatever the words set off for `holdMs`, and the answer stays gated until
 * the hold ends with nothing more said. A caller who goes on talking stops the early message (`dropEarly`), and the
 * next turn sends the joined words.
 */
export async function sendTurn(options: {
  ended: EndedTurn;
  request: SpokenRequest;
  interrupted: boolean;
  refs: CallRefs;
  messages: () => readonly CallMessage[];
  response: () => { speaker: () => ReplySpeaker; acknowledge: () => void };
  send: (heard: string, holdMs?: number) => void;
  carryOn: () => void;
}) {
  const { ended, request, refs } = options;
  const active = () => refs.live.current !== "off" && refs.live.current !== "muted";
  const heard = await ended.words;
  const real = !onlyFiller(heard) && !(options.interrupted && heardOwnVoice(heard, refs.spokenText.current));
  const early = real && !refs.askedIdea?.current && request.pending(ended.id) && active();
  if (early) options.send(heard, ended.hold);
  const wait = early ? refs.waiting.current : null;
  await ended.text;
  const settled = request.settle(ended.id);
  if (!early) {
    if (settled && active()) return real ? options.send(heard) : options.carryOn();
    return;
  }
  if (refs.live.current === "off" || (!settled && request.holding)) return;
  if (openGate(options.messages(), refs, options.response().speaker, wait) && settled && active()) options.response().acknowledge();
}

/**
 * The hold ran out with nothing more said, or the caller muted: the early message stands, and what of its answer came
 * starts playing. Only the wait it was sent with opens; false when the call has moved on from it.
 */
export function openGate(messages: readonly CallMessage[], refs: CallRefs, speaker: () => ReplySpeaker, wait: CallWaiting | null) {
  if (!wait?.gated || refs.waiting.current !== wait) return false;
  refs.waiting.current = { ...wait, gated: false };
  speakReply(messages, refs, speaker);
  return true;
}

/** The caller went on talking over an early message's hold: the host stops it before anything it set off starts. */
export function dropEarly(refs: Pick<CallRefs, "held">, abandon: () => void) {
  if (refs.held.current?.gated) abandon();
}
