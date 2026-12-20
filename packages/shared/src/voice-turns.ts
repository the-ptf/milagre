import { callAcks } from "./call-acks.ts";
import { claimIdea, releaseIdea, type SpokenIdea } from "./idea-mentions.ts";
import { speechSentences, spokenAnswer, unsaid } from "./orchestrator-voice.mjs";

export { speechSentences, unsaid };
/** Silero's 32 ms frames at 16 kHz. */
export const FRAME = 512;
const FRAME_MS = 32;

/**
 * Turn-taking thresholds, after ricky0123/vad and LiveKit Agents: speech starts above 0.5 and holds until it drops under
 * 0.35; a burst shorter than `minSpeechFrames` is a misfire (a cough, a "hmm"); the end of a turn is checked with Smart
 * Turn after ~220 ms of quiet and forced after 3 s. While the bot talks, echo
 * cancellation clips your voice into short spikes, so an interruption counts speech frames in a sliding window.
 */
export const TURN = {
  start: 0.5,
  hold: 0.35,
  firstFrames: 3,
  minSpeechFrames: 10,
  pauseFrames: 7,
  maxSilenceMs: 3000,
  prePadFrames: 10,
  interrupt: { start: 0.5, window: 10, frames: 4, loudWindow: 8, loudFrames: 5, louder: 4, floor: 0.012 },
} as const;

/** `voiced` counts the turn's speech frames so far: equal counts at a pause and at the turn's end mean nothing was said in between. */
export type TurnEvent =
  | { type: "start" }
  | { type: "pause"; audio: Float32Array; voiced: number }
  | { type: "timeout"; audio: Float32Array; voiced: number }
  | { type: "misfire" };

const join = (frames: readonly Float32Array[]) => {
  const audio = new Float32Array(frames.length * FRAME);
  frames.forEach((frame, index) => audio.set(frame, index * FRAME));
  return audio;
};

/** A turn longer than this ends on its own: a TV or music near the microphone would otherwise grow it forever. */
const MAX_TURN_FRAMES = Math.round(30_000 / FRAME_MS);
/** Smart Turn reads only the last 8 s of a turn, so a pause check sends no more than that. */
const PAUSE_FRAMES = Math.round(8_000 / FRAME_MS);
/** How often, in frames, the room's usual loudness is measured again while the bot talks. */
const USUAL_EVERY = 8;

/** The last `size` values pushed, with how many are true, without copying an array per frame. */
function window<T>(size: number) {
  const values: T[] = [];
  return {
    values,
    push(value: T) {
      values.push(value);
      if (values.length > size) values.shift();
    },
    count: (match: (value: T) => boolean) => values.reduce((total, value) => (match(value) ? total + 1 : total), 0),
    clear: () => values.splice(0),
  };
}

/** The value at fraction `at` of `values` sorted, without sorting them in place. */
const percentile = (values: readonly number[], at: number) => [...values].sort((a, b) => a - b)[Math.floor(values.length * at)] ?? 0;

const rms = (frame: Float32Array) => {
  let sum = 0;
  for (const value of frame) sum += value * value;
  return Math.sqrt(sum / frame.length);
};

/**
 * Follows one speaker frame by frame and says when they start, pause, give up the turn or only made a noise.
 * `maxSilenceMs` ends a turn after that much quiet; a phone without Smart Turn ends turns on silence alone.
 * `interruptFloor` is how loud a frame must be for loudness alone to interrupt the assistant; `Infinity` leaves it to
 * the speech chance, for a caller that already discounted the assistant's own echo from it.
 */
export function createTurnTracker({ maxSilenceMs = TURN.maxSilenceMs, interruptFloor }: { maxSilenceMs?: number; interruptFloor?: number } = {}) {
  const { window: recentSize, frames: recentNeeded, loudWindow, loudFrames, louder } = TURN.interrupt;
  let strict = false;
  const before = window<Float32Array>(TURN.prePadFrames + 1);
  let turn: Float32Array[] = [];
  let positives = 0;
  const recent = window<boolean>(recentSize);
  const loud = window<boolean>(loudWindow);
  const quiet = window<number>(91);
  let usual = 0;
  let sinceUsual = 0;
  let speaking = false;
  let speechFrames = 0;
  let silence = 0;
  let turns = 0;
  let interrupting = false;
  let lastVoiceAt = 0;

  const reset = () => {
    before.clear();
    turn = [];
    positives = 0;
    recent.clear();
    loud.clear();
    speaking = false;
    speechFrames = 0;
    silence = 0;
  };

  const ended = () => {
    const audio = join(turn);
    const voiced = speechFrames;
    reset();
    return { type: "timeout", audio, voiced } as const;
  };

  function heardOverBot(frame: Float32Array, chance: number) {
    const floor = interruptFloor ?? TURN.interrupt.floor;
    const power = rms(frame);
    if ((sinceUsual += 1) >= USUAL_EVERY || quiet.values.length < 15) {
      sinceUsual = 0;
      usual = percentile(quiet.values, 0.5);
    }
    loud.push(quiet.values.length >= 15 && power > Math.max(floor, usual * louder));
    quiet.push(power);
    recent.push(chance > TURN.interrupt.start);
    positives = recent.count(Boolean);
    return positives >= recentNeeded || loud.count(Boolean) >= loudFrames;
  }

  function feed(frame: Float32Array, chance: number): TurnEvent | null {
    if (!speaking) {
      before.push(frame);
      if (strict ? !heardOverBot(frame, chance) : (positives = chance > TURN.start ? positives + 1 : 0) < TURN.firstFrames) return null;
      speaking = true;
      interrupting = strict;
      lastVoiceAt = performance.now();
      turns += 1;
      turn = [...before.values];
      speechFrames = positives;
      silence = 0;
      return { type: "start" };
    }
    turn.push(frame);
    if (turn.length >= MAX_TURN_FRAMES) return ended();
    if (chance > TURN.hold) {
      lastVoiceAt = performance.now();
      speechFrames += 1;
      silence = 0;
      return null;
    }
    silence += 1;
    if (silence * FRAME_MS >= (interrupting ? Math.min(1200, maxSilenceMs) : maxSilenceMs)) return ended();
    if (silence % TURN.pauseFrames !== 0) return null;
    if (speechFrames < TURN.minSpeechFrames) {
      reset();
      return { type: "misfire" };
    }
    return { type: "pause", audio: join(turn.slice(-PAUSE_FRAMES)), voiced: speechFrames };
  }

  return {
    feed,
    reset,
    /** Ends the turn now (Smart Turn heard the speaker finish) and hands over all of it, not just a pause's last 8 s. */
    finish: () => (speaking ? ended() : { type: "timeout", audio: new Float32Array(0), voiced: 0 }),
    /** All of the turn so far, to start writing it down at a pause before the turn has ended. */
    heard: () => join(turn),
    /** Interrupting the bot takes more than starting a turn: its own voice can leak into the microphone. */
    setStrict: (value: boolean) => {
      if (value && !strict) {
        quiet.clear();
        usual = 0;
      }
      strict = value;
    },
    get lastVoiceAt() {
      return lastVoiceAt;
    },
    get speaking() {
      return speaking;
    },
    /** Which turn is under way, so an answer about an earlier one (Smart Turn's) can be told apart. */
    get turn() {
      return turns;
    },
    /** Whether the speaker is quiet right now, in the middle of a turn. */
    get pausing() {
      return speaking && silence > 0;
    },
  };
}

/**
 * A transcript started at a pause, kept for the end of that turn when nothing was said in between, so writing the turn
 * down overlaps the silence that ends it.
 */
export function earlyTranscript() {
  let early: { turn: number; voiced: number; text: Promise<string> } | null = null;
  return {
    start(turn: number, voiced: number, transcribe: () => Promise<string>) {
      if (early?.turn === turn && early.voiced === voiced) return;
      early = { turn, voiced, text: transcribe() };
      early.text.catch(() => {});
    },
    take(turn: number, voiced: number) {
      const text = early?.turn === turn && early.voiced === voiced ? early.text : null;
      early = null;
      return text;
    },
  };
}

const FILLER = /^(?:h+m+|u+h+|u+m+|a+h+|e+h+|o+h+|m+|hum+|é+|ã+|ahn|aham|uhum)$/i;
const ECHOES = /^(?:thank you|thanks for watching|obrigad[oa]|legendas? pela comunidade.*|tchau|bye|you)$/i;
const SOUNDS = /\*[^*]*\*|\[[^\]]*\]|\([^)]*\)|[♪♫]/g;

function speechWords(text: string) {
  return text
    .replace(SOUNDS, " ")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function fillerWords(words: string) {
  return !words || words.split(" ").every((word) => FILLER.test(word));
}

/** Whether the whole transcription is filler, a sound, or a phrase Whisper often invents from noise. */
export function onlyFiller(text: string): boolean {
  const words = speechWords(text);
  return fillerWords(words) || ECHOES.test(words);
}

/** The words of one spoken request said in pieces, without the pieces that were only filler or a sound. */
function joinSpeech(...parts: readonly string[]) {
  return parts
    .map((part) => part.trim())
    .filter((part) => !fillerWords(speechWords(part)))
    .join(" ");
}

/** Extra time after Smart Turn (desktop) or silence detection (phone) for a continuation to register as speech. */
export const CONTINUATION_MS = { desktop: 900, phone: 450 } as const;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * One spoken request, even when the speaker paused in the middle of it. A turn that ended is held for `holdMs` (and
 * until it is written down) before it is sent; when the speaker starts again in that time, `resume` keeps its words
 * and the next turn's words join them, so "Which PRs merged…" and "…in the last 24 hours" go out as one message
 * instead of the second half alone.
 */
export function spokenRequest({ holdMs, wait = pause }: { holdMs: number; wait?: (ms: number) => Promise<void> }) {
  let held: Promise<string> | null = null;
  let pending: { id: number; words: Promise<string> } | null = null;
  let ids = 0;
  return {
    /** A turn ended: its words, after any held ones, ready once written down and `hold` ms have passed. */
    end(text: Promise<string>, hold = holdMs, resumePlayback?: () => void) {
      const before = held ?? Promise.resolve("");
      held = null;
      const words = Promise.all([before, text]).then(([first, next]) => joinSpeech(first, next));
      pending = { id: (ids += 1), words };
      const { id } = pending;
      const ready = Promise.all([words, hold > 0 ? wait(hold) : null]).then(([said]) => said);
      if (!resumePlayback) return { id, words, text: ready, hold };
      const timer = setTimeout(() => {
        if (pending?.id === id) resumePlayback();
      }, 1000);
      return { id, words, text: ready.finally(() => clearTimeout(timer)), hold };
    },
    /** The speaker started again before the last turn went out: its words wait for the next turn. */
    resume() {
      if (!pending) return false;
      held = pending.words;
      pending = null;
      return true;
    },
    /** Whether the turn `id` is still waiting out its hold, nothing having resumed it. */
    pending: (id: number) => pending?.id === id,
    /** Whether the turn `id` is still the one to send, nothing having resumed it; the request is then empty again. */
    settle(id: number) {
      if (pending?.id !== id) return false;
      pending = null;
      return true;
    },
    /** Whether words from before are waiting for the turn under way, which must send them even if it was only a noise. */
    get holding() {
      return held !== null;
    },
    /** Whether a request is being said in pieces or waits out its hold: nothing else should talk over it yet. */
    get busy() {
      return held !== null || pending !== null;
    },
    clear() {
      held = null;
      pending = null;
    },
  };
}

export const THINKING_CUE = { delayMs: 2000, seconds: 1.5, rate: 24_000, fadeSeconds: 0.03 } as const;

/**
 * One period of the thinking cue: a soft pulse and a quieter echo of it on one pitch, then quiet, so the loop reads as
 * a working indicator rather than a tune. Each tap glides a little down, like a drop, and has decayed before the wrap.
 */
export function thinkingCueSamples(rate: number = THINKING_CUE.rate): Float32Array<ArrayBuffer> {
  const taps = [
    { at: 0, gain: 0.05 },
    { at: 0.24, gain: 0.028 },
  ];
  const out = new Float32Array(Math.round(rate * THINKING_CUE.seconds));
  const length = Math.round(rate * 0.5);
  for (const { at, gain } of taps) {
    const onset = Math.round(rate * at);
    let phase = 0;
    for (let index = 0; index < length && onset + index < out.length; index++) {
      const t = index / rate;
      phase += (2 * Math.PI * (520 + 70 * Math.exp(-t / 0.035))) / rate;
      const attack = 1 - Math.exp(-t / 0.008);
      const release = Math.min(1, (length - index) / (rate * 0.05));
      const body = Math.sin(phase) + 0.12 * Math.sin(2 * phase) * Math.exp(-t / 0.03);
      out[onset + index] = (out[onset + index] ?? 0) + gain * attack * release * Math.exp(-t / 0.075) * body;
    }
  }
  return out;
}

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

/**
 * Whether what the microphone heard while the assistant talked is its own voice coming back through the speaker: most
 * of the heard words are words it just said, or the start of one when Whisper cuts it off. Without echo cancellation (a simulator, an older phone) that would
 * interrupt it and send its own reply back as a question.
 */
export function heardOwnVoice(heard: string, said: string): boolean {
  const spoken = words(said);
  const caught = words(heard);
  if (!caught.length || !spoken.length) return false;
  const known = new Set(spoken);
  const echoed = (word: string) => known.has(word) || (word.length >= 2 && spoken.some((one) => one.startsWith(word)));
  return caught.filter(echoed).length / caught.length >= 0.6;
}

const ECHO = { floor: 0.015, margin: 1.6, initialGain: 0.4, quietReference: 0.004, minReference: 0.01, samples: 200, settled: 30 } as const;

/**
 * Tells the user's voice from the assistant's own voice leaking back from the speaker, by comparing the microphone
 * with what is playing: it learns how much of the playing line reaches the microphone (the loudest 10% of that
 * ratio) and counts a frame as the user only when it is well above that. `reference` is the playing audio's RMS.
 */
export function createEchoGate() {
  const ratios = window<number>(ECHO.samples);
  let learned = 0;
  let added = 0;
  return (power: number, reference: number) => {
    const gain = ratios.values.length < ECHO.settled ? Math.max(ECHO.initialGain, learned) : learned;
    const expected = reference < ECHO.quietReference ? 0 : reference * gain;
    const voice = power > Math.max(ECHO.floor, expected * ECHO.margin);
    if (voice || reference < ECHO.minReference) return voice;
    ratios.push(power / reference);
    if ((added += 1) % USUAL_EVERY === 0 || ratios.values.length < ECHO.settled) learned = percentile(ratios.values, 0.9);
    return voice;
  };
}

/** While the phone lowers the reply, require speech above the echo in five of the next twelve frames. */
export function checkInterruption() {
  let frames = 0;
  let voiced = 0;
  return (chance: number) => {
    if (chance > TURN.hold) voiced++;
    return ++frames < 12 ? null : voiced >= 5;
  };
}

/** 16-bit PCM for Whisper. */
export function pcm16(audio: Float32Array): ArrayBuffer {
  const out = new Int16Array(audio.length);
  for (let index = 0; index < audio.length; index += 1) out[index] = Math.max(-32768, Math.min(32767, Math.round((audio[index] ?? 0) * 32767)));
  return out.buffer;
}

/** How tall the waveform draws a frame's loudness, 0–1: a square-root curve, so speech fills the bars and room noise stays flat. */
export function waveLevel(power: number) {
  return Math.min(1, Math.max(0, (Math.sqrt(power) - 0.03) * 9));
}

/**
 * Speech or not from loudness alone, for a phone that can't run Silero live: how far a frame stands above the room's
 * quiet (the 20th percentile of the last few seconds). Returns a Silero-like chance so the same turn tracker works.
 */
export function createLoudnessSpeech() {
  const recent = window<number>(151);
  let floor = 0;
  let frames = 0;
  return (frame: Float32Array) => {
    const power = rms(frame);
    recent.push(power);
    if ((frames += 1) % USUAL_EVERY === 1 || recent.values.length < 30) floor = percentile(recent.values, 0.2);
    const above = power / Math.max(floor, 0.002);
    return { chance: power < 0.003 ? 0 : above > 3.5 ? 0.9 : above > 2.2 ? 0.45 : 0.1, power };
  };
}

type Ref<T> = { current: T };
export type ReplySpeaker = { add: (text: string) => void; finish: () => void };
export type CallMessage = {
  id: string;
  role: string;
  text: string;
  kind?: string | null;
  call?: string | null;
  replyDraft?: string | null;
  answers?: string | null;
  sentAs?: string | null;
  report?: boolean;
};

/**
 * What a call waits on after the user spoke: the messages there already were, and how much of the reply it has said.
 * `gated`: sent before the continuation hold ran out, so nothing of its answer plays until the hold says it stands.
 */
export type CallWaiting = { after: Set<string>; spoken: string; gated?: boolean };

/** Sends what the caller said: held back while they may go on, and the idea the call had just asked about. */
export type CallSend = (text: string, call: string, options: { holdMs?: number; idea?: string }) => Promise<unknown>;

/** The parts of a live call the reply and thinking helpers read and move on. */
export type CallRefs = {
  live: Ref<string>;
  waiting: Ref<CallWaiting | null>;
  /** The wait the caller talked over while the call thought: back to `waiting` if it was only a noise. */
  held: Ref<CallWaiting | null>;
  callRef: Ref<string>;
  spokenText: Ref<string>;
  playback: Ref<unknown>;
  cue: Ref<{ controller: AbortController; sounding: boolean } | null>;
  /** Messages the caller moved on from while they had only a temporary id, so the host couldn't stop them yet. */
  unstopped?: Ref<string[]>;
  /** The idea whose question just played to its end, until the caller says something. */
  askedIdea?: Ref<string | null>;
};

/** A message still on its way to the host shows under a temporary id the host doesn't know. */
const temporary = (id: string) => id.startsWith("sending-");

/** The caller's message a wait is for: the last thing said in this call since it began. */
function awaited(messages: readonly CallMessage[], refs: Pick<CallRefs, "callRef">, wait: CallWaiting) {
  return messages.findLast((message) => message.role === "user" && message.call === refs.callRef.current && !wait.after.has(message.id));
}

/**
 * Speaks the answer to the last thing said in this call as it is written: the finished sentences of its draft, then
 * the rest of the reply that answers that message (or the event saying it failed). It keeps going while the user has
 * paused the reply to talk, so a noise that resumes it still hears the whole answer.
 */
export function speakReply(messages: readonly CallMessage[], refs: CallRefs, speaker: () => ReplySpeaker) {
  const { waiting, live, spokenText } = refs;
  let wait = waiting.current;
  if (!wait || wait.gated || live.current === "off" || live.current === "setup") return;
  const said = awaited(messages, refs, wait);
  if (!said) return;
  const draft = said.replyDraft ?? "";
  if (draft.length > wait.spoken.length && draft.startsWith(wait.spoken)) {
    speaker().add(draft.slice(wait.spoken.length));
    spokenText.current = draft;
    wait = { ...wait, spoken: draft };
    waiting.current = wait;
  }
  const reply = messages.find((message) => message.answers === said.id && (message.role === "bot" || message.kind === "failed") && message.text.trim());
  if (!reply) return;
  waiting.current = null;
  const rest = unsaid(spokenAnswer(reply.text), wait.spoken);
  const current = speaker();
  if (rest.trim()) current.add(rest);
  spokenText.current = reply.text;
  current.finish();
}

/** While the call thinks: after `giveUpMs` with no answer it stops waiting and listens again. Returns the cleanup. */
export function replyTimeout(refs: CallRefs, options: { onTimeout: () => void; cue?: (signal: AbortSignal) => void; giveUpMs: number }) {
  const { waiting, live, cue } = refs;
  const armed = { controller: new AbortController(), sounding: false };
  cue.current = armed;
  const startCue = setTimeout(() => {
    if (cue.current !== armed || live.current !== "thinking" || !(waiting.current || refs.playback.current)) return;
    armed.sounding = true;
    options.cue?.(armed.controller.signal);
  }, THINKING_CUE.delayMs);
  const giveUp = setTimeout(() => {
    if (live.current !== "thinking") return;
    waiting.current = null;
    options.onTimeout();
  }, options.giveUpMs);
  return () => {
    clearTimeout(startCue);
    clearTimeout(giveUp);
    armed.controller.abort();
    if (cue.current === armed) cue.current = null;
  };
}

/**
 * Silences the thinking cue and keeps a pending one from starting. The speaker calls it right before the reply's
 * audio plays, so the cue never sounds under it while React catches up with the phase. True when a cue was sounding.
 */
export function hushThinking(refs: Pick<CallRefs, "cue">): boolean {
  const armed = refs.cue.current;
  if (!armed) return false;
  refs.cue.current = null;
  armed.controller.abort();
  return armed.sounding;
}

/**
 * The caller started talking while the call thinks: the music stops and the answer it waits for is put aside, so
 * nothing of it plays over them. True when there was one to put aside.
 */
export function holdThinking(refs: CallRefs): boolean {
  if (refs.live.current !== "thinking" || !(refs.waiting.current || refs.playback.current)) return false;
  hushThinking(refs);
  if (refs.waiting.current) refs.held.current = refs.waiting.current;
  refs.waiting.current = null;
  return true;
}

/** What the caller said over the thinking was only a noise: wait for the answer put aside again. */
export function resumeThinking(refs: Pick<CallRefs, "held" | "waiting">): boolean {
  const held = refs.held.current;
  if (!held) return false;
  refs.held.current = null;
  refs.waiting.current = held;
  return true;
}

/**
 * The caller moved on (a new question, or they cut the call's thinking short): the call stops waiting, and the message
 * it waited on, still being looked up, is returned for the host to stop so its answer never takes over.
 */
export function abandonWait(messages: readonly CallMessage[], refs: CallRefs): string | null {
  const wait = refs.held.current ?? refs.waiting.current;
  refs.held.current = null;
  refs.waiting.current = null;
  hushThinking(refs);
  if (!wait) return null;
  const said = awaited(messages, refs, wait);
  if (!said || answered(messages, said.id)) return null;
  if (!temporary(said.id)) return said.id;
  refs.unstopped?.current.push(said.id);
  return null;
}

/**
 * The results Angelo reported back after the call moved on (a lookup's answer after its handoff, a task that finished or
 * failed) that this call hasn't said yet, oldest first. `heard` holds the ones said, and the ones there when it began.
 */
function unheardReports(messages: readonly CallMessage[], heard: ReadonlySet<string>): CallMessage[] {
  return messages.filter((message) => message.role === "bot" && message.report === true && !heard.has(message.id) && message.text.trim());
}

/** The reports already in the conversation when a call begins: it only says the ones that land during it. */
export const reportsBefore = (messages: readonly CallMessage[]) => new Set(unheardReports(messages, new Set()).map((message) => message.id));

/** Runs `announce` now and again every `everyMs` while a report waits only for the caller to settle; returns the cancel. */
export function announceWhenQuiet(announce: () => "said" | "busy" | null, everyMs = 400): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const attempt = () => {
    timer = announce() === "busy" ? setTimeout(attempt, everyMs) : null;
  };
  attempt();
  return () => {
    if (timer) clearTimeout(timer);
  };
}

const answered = (messages: readonly CallMessage[], id: string) =>
  messages.some((message) => message.answers === id && (message.role === "bot" || message.kind === "failed"));

/**
 * The messages the caller moved on from before the host had them, now that the host saved them under their own id (it
 * keeps the temporary one as `sentAs`): the host stops them. A send that failed on the phone may still have been
 * saved, so its stop waits for the saved message until the call ends.
 */
export function dueStops(messages: readonly CallMessage[], refs: Pick<CallRefs, "unstopped">): string[] {
  const pending = refs.unstopped?.current;
  if (!pending?.length) return [];
  const due: string[] = [];
  refs.unstopped!.current = pending.filter((id) => {
    const saved = messages.find((message) => message.sentAs === id && !temporary(message.id));
    if (saved && !answered(messages, saved.id)) due.push(saved.id);
    return !saved;
  });
  return due;
}

/** Carries on everything the caller talked over: the wait for the answer, then the reply that had started to play. */
export function resumeAll(carryOn: { speaking: () => boolean; waiting: () => boolean }): boolean {
  const waited = carryOn.waiting();
  return carryOn.speaking() || waited;
}

/**
 * The caller's microphone off or on, at any point of the call: a reply being thought or spoken carries on either way,
 * and only a call that was just listening shows as muted. `carryOn` resumes a paused reply or the wait the caller had
 * talked over. Returns whether the microphone is off now, or null before the call is up.
 */
export function toggleMicrophone(
  call: { live: Ref<string>; micOff: Ref<boolean> },
  move: (phase: "listening" | "muted") => void,
  carryOn: { speaking: () => boolean; waiting: () => boolean },
): boolean | null {
  const now = call.live.current;
  if (now === "off" || now === "setup") return null;
  call.micOff.current = !call.micOff.current;
  if (!call.micOff.current) {
    if (now === "muted" && !resumeAll(carryOn)) move("listening");
  } else if (now === "listening" && !resumeAll(carryOn)) move("muted");
  return call.micOff.current;
}

/** One attempt per microphone outage. Only a new frame proves that the microphone recovered. */
export function micWatchdog() {
  let last = 0;
  let reopening = false;
  const frame = () => {
    last = Date.now();
    reopening = false;
  };
  return {
    frame,
    watch(reopen: () => void, dead: () => void) {
      frame();
      const timer = setInterval(() => {
        if (Date.now() - last < 2500) return;
        if (reopening) {
          clearInterval(timer);
          return dead();
        }
        last = Date.now();
        reopening = true;
        reopen();
      }, 500);
      return () => clearInterval(timer);
    },
  };
}

/** Client-side stages from the last voiced frame to the first line. Router and synthesis include transport time. */
export function voiceTiming(platform: "phone" | "desktop", lastVoiceAt: number, now = () => performance.now()) {
  let transcript = 0;
  let sent = 0;
  let requested: number | undefined;
  let ready: number | undefined;
  let logged = false;
  return {
    transcribed() {
      transcript = now();
    },
    sent() {
      sent = now();
    },
    requested() {
      requested ??= now();
    },
    received() {
      ready ??= now();
    },
    playing(offsetMs = 0) {
      if (logged || ready === undefined || requested === undefined) return;
      logged = true;
      const started = Math.max(ready, now() + offsetMs);
      console.info("[voice-turn]", {
        platform,
        transcriptMs: Math.round(transcript - lastVoiceAt),
        holdMs: Math.round(sent - transcript),
        routerMs: Math.round(requested - sent),
        synthesisMs: Math.round(ready - requested),
        playbackMs: Math.round(started - ready),
        totalMs: Math.round(started - lastVoiceAt),
      });
    },
  };
}

type VoiceTiming = ReturnType<typeof voiceTiming>;
type VoiceLine = { audio: { length: number }; sampleRate: number };
export type SpeakerOptions<T> = {
  synthesize: (line: string) => Promise<T>;
  onStart: () => number;
  onPlaying: (offsetMs: number) => void;
  onSkipped: () => void;
  onDone: () => void;
  onIdle: () => void;
  /** It was stopped before or after its last sentence; nothing more plays. */
  onStopped?: () => void;
};
type CallIssue = "timeout" | "send" | "audio";
const callIssues = {
  timeout: "The reply is taking longer than expected. Check the chat.",
  send: "I couldn't confirm your message. Check the chat.",
  audio: "Part of the reply couldn't play. Check the chat.",
};

const saidByCall = new WeakMap<CallRefs, { acks: ReturnType<typeof callAcks>; lines: Map<string, unknown> }>();

/** The short words a call says while its answer comes, made once at setup and kept with the call, not one playback. */
function callSaid<T>(refs: CallRefs) {
  const kept = saidByCall.get(refs) ?? { acks: callAcks("en"), lines: new Map<string, unknown>() };
  saidByCall.set(refs, kept);
  return kept as { acks: ReturnType<typeof callAcks>; lines: Map<string, T> };
}

/** A locally held line can still be played when the host that makes speech has stopped answering. */
export function callPlayback<T extends VoiceLine, S extends ReplySpeaker & { stopped: boolean }>(options: {
  refs: CallRefs;
  playback: Ref<S | null>;
  timing: Ref<VoiceTiming | null>;
  notice: Ref<{ text: string; line?: T } | null>;
  create: (options: SpeakerOptions<T>) => S;
  synthesize: (line: string) => Promise<T>;
  move: (phase: "speaking" | "thinking") => void;
  listen: () => void;
  stop: (cancel: boolean) => void;
  fail: (text: string) => void;
  /** Stops the host's work on a message the caller moved on from. */
  stopMessage: (messageId: string) => void;
}) {
  const { refs, playback, timing, create, synthesize, move, listen, stop, fail } = options;
  const said = callSaid<T>(refs);

  function report(issue: CallIssue) {
    if (refs.live.current === "off") return;
    refs.waiting.current = null;
    stop(true);
    fail(callIssues[issue]);
    const notice = options.notice.current;
    const line = notice?.line;
    if (refs.live.current === "muted") return;
    if (!notice || !line?.audio.length) return listen();
    refs.spokenText.current = notice.text;
    const fallback = make(line);
    fallback.add(notice.text);
    fallback.finish();
  }

  function make(fallback?: T, timed = !fallback, over?: (played: boolean) => void) {
    const turn = timed ? timing.current : null;
    let skipped = false;
    let end = over;
    const ended = (played: boolean) => {
      end?.(played);
      end = undefined;
    };
    const made = create({
      async synthesize(line) {
        if (fallback) return fallback;
        const ack = said.lines.get(line);
        if (ack) return ack;
        turn?.requested();
        const result = await synthesize(line);
        if (result.audio.length) turn?.received();
        return result;
      },
      onSkipped: () => {
        skipped = true;
      },
      onStart: () => {
        const hushed = hushThinking(refs);
        if (refs.live.current === "thinking") move("speaking");
        return hushed ? THINKING_CUE.fadeSeconds : 0;
      },
      onPlaying: (offset) => turn?.playing(offset),
      onIdle: () => {
        if (playback.current === made && refs.live.current === "speaking" && refs.waiting.current) move("thinking");
      },
      onStopped: () => ended(false),
      onDone: () => {
        if (playback.current !== made) return;
        ended(!skipped);
        if (skipped && !fallback) return report("audio");
        stop(false);
        if (refs.live.current === "speaking" || refs.live.current === "thinking") listen();
      },
    });
    playback.current = made;
    return made;
  }

  const speaker = () => (playback.current && !playback.current.stopped ? playback.current : make());

  /** The caller moved on: the call stops waiting, and the host stops the lookup it waited on. */
  function abandon(messages: readonly CallMessage[]) {
    const before = abandonWait(messages, refs);
    if (before) options.stopMessage(before);
    for (const id of dueStops(messages, refs)) options.stopMessage(id);
  }

  /** Says a short word while the answer is still coming, when nothing of it has been heard yet. */
  function acknowledge() {
    const wait = refs.waiting.current;
    if (!wait || wait.gated || wait.spoken || (playback.current && !playback.current.stopped)) return;
    const word = said.acks.take();
    if (said.lines.has(word)) speaker().add(word);
  }

  /**
   * Says the next result Angelo reported back while the call only listens: nothing waits on an answer, nothing plays and
   * the caller isn't saying or finishing a request (`quiet`), since speaking resets the capture. `"busy"` means a report
   * waits only for the caller, so the client asks again once they settle; the rest wait for the call's next phase.
   */
  function announce(messages: readonly CallMessage[], heard: Set<string>, quiet: () => boolean = () => true): "said" | "busy" | null {
    const now = refs.live.current;
    if ((now !== "listening" && now !== "muted") || refs.waiting.current || refs.held.current || (playback.current && !playback.current.stopped)) return null;
    const next = unheardReports(messages, heard)[0];
    if (!next) return null;
    if (!quiet()) return "busy";
    heard.add(next.id);
    if (refs.askedIdea) refs.askedIdea.current = null;
    sayNow(next.text, spokenAnswer(next.text));
    return "said";
  }

  function sayNow(text: string, line: string, over?: (played: boolean) => void) {
    move("speaking");
    refs.spokenText.current = text;
    const current = make(undefined, false, over);
    current.add(line);
    current.finish();
  }

  /** Asks about an idea once the caller got an answer in this call and says nothing more; once it played, what they say next may decide it. */
  function mention(messages: readonly CallMessage[], idea: SpokenIdea, quiet: () => boolean): "said" | "busy" | null {
    const asked = refs.askedIdea;
    if (!asked || refs.live.current !== "listening" || refs.waiting.current || refs.held.current) return null;
    if (playback.current && !playback.current.stopped) return null;
    if (!messages.some((message) => message.role === "user" && message.call === refs.callRef.current && answered(messages, message.id))) return null;
    if (!quiet()) return "busy";
    if (!claimIdea(idea.id)) return null;
    sayNow(idea.line, idea.line, (played) => {
      if (played) asked.current = idea.id;
      else releaseIdea(idea.id);
    });
    return "said";
  }

  return {
    acknowledge,
    announce,
    mention,
    prepare(language: "en" | "pt") {
      said.acks = callAcks(language);
      for (const word of said.acks.words)
        void synthesize(word).then(
          (line) => void said.lines.set(word, line),
          () => {},
        );
      const text = language === "pt" ? "Confira a conversa." : "Please check the chat.";
      const prepared: { text: string; line?: T } = { text };
      options.notice.current = prepared;
      void synthesize(text).then(
        (line) => {
          prepared.line = line;
          return null;
        },
        () => {},
      );
    },
    send(heard: string, turn: VoiceTiming, messages: readonly CallMessage[], send: CallSend, holdMs?: number) {
      const idea = refs.askedIdea?.current ?? undefined;
      if (refs.askedIdea) refs.askedIdea.current = null;
      const gated = holdMs !== undefined;
      stop(true);
      abandon(messages);
      move("thinking");
      refs.waiting.current = { after: new Set(messages.map((message) => message.id)), spoken: "", ...(gated && { gated }) };
      refs.spokenText.current = "";
      timing.current = turn;
      turn.sent();
      if (!gated) acknowledge();
      void send(heard, refs.callRef.current, { holdMs, idea }).catch(() => {
        if (timing.current === turn && refs.waiting.current && !refs.waiting.current.spoken) report("send");
      });
    },
    speaker,
    report,
    abandon,
    /** What the caller said over the thinking was only a noise: the call waits again and says what of the answer came. */
    resume(messages: readonly CallMessage[]) {
      if (!resumeThinking(refs)) return false;
      move("thinking");
      speakReply(messages, refs, speaker);
      return true;
    },
  };
}
