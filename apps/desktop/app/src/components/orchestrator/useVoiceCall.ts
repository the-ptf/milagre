import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import captureWorklet from "../../lib/dictation-worklet.js?url&no-inline";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import { snapCallTerms, speechModelFor, whisperLanguage, whisperPrompt } from "@milagre/shared/dictation";
import { CALL_LANGUAGES } from "@milagre/shared/orchestrator-voice";
import {
  FRAME,
  earlyTranscript,
  holdThinking,
  resumeAll,
  toggleMicrophone,
  createTurnTracker,
  pcm16,
  speakReply,
  reportsBefore,
  announceWhenQuiet,
  replyTimeout,
  callPlayback,
  type CallMessage,
  type CallSend,
  voiceTiming,
  CONTINUATION_MS,
  spokenRequest,
  waveLevel,
  type CallRefs,
  type CallWaiting,
  type TurnEvent,
} from "@milagre/shared/voice-turns";
import type { SpokenIdea } from "@milagre/shared/idea-mentions";
import { dropEarly, sendTurn } from "@milagre/shared/voice-speculation";
import { speakLine } from "../../lib/call-voice";
import { stopOrchestratorMessage } from "../../lib/orchestrator-store";
import { useSettings } from "../../lib/settings";
import { callChime, thinkingChime } from "./call-chime";
import { createSpeaker, type Speaker } from "./voice-speaker";

export type CallPhase = "off" | "setup" | "listening" | "thinking" | "speaking" | "muted";

const REPLY_WAIT_MS = 90_000;
const FINISHED = 0.6;

type Line = Awaited<ReturnType<typeof speakLine>>;

type Mic = { stream: MediaStream; audio: AudioContext; node: AudioWorkletNode };

/** The microphone at 16 kHz, cut into Silero-sized frames, each batch handed to `onFrames` with its loudness. */
async function openMicrophone(onFrames: (frames: Float32Array[], level: number) => void): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const options: AudioContextOptions & { sinkId: { type: "none" } } = { sampleRate: 16_000, sinkId: { type: "none" } };
  let audio: AudioContext | null = null;
  try {
    audio = new AudioContext(options);
    await audio.audioWorklet.addModule(captureWorklet);
    const node = new AudioWorkletNode(audio, "dictation-capture");
    audio.createMediaStreamSource(stream).connect(node);
    node.connect(audio.destination);
    listenTo(node, onFrames);
    await audio.resume();
    return { stream, audio, node };
  } catch (cause) {
    for (const track of stream.getTracks()) track.stop();
    void audio?.close().catch(() => {});
    throw cause;
  }
}

function listenTo(node: AudioWorkletNode, onFrames: (frames: Float32Array[], level: number) => void) {
  let rest = new Float32Array(0);
  node.port.addEventListener("message", ({ data }: MessageEvent<Float32Array | string>) => {
    if (!(data instanceof Float32Array)) return;
    const joined = new Float32Array(rest.length + data.length);
    joined.set(rest);
    joined.set(data, rest.length);
    const frames: Float32Array[] = [];
    let offset = 0;
    for (; offset + FRAME <= joined.length; offset += FRAME) frames.push(joined.slice(offset, offset + FRAME));
    rest = joined.slice(offset);
    onFrames(frames, waveLevel(Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length)));
  });
  node.port.start();
}

function closeMicrophone(mic: Mic | null) {
  if (!mic) return;
  mic.node.port.close();
  mic.node.disconnect();
  for (const track of mic.stream.getTracks()) track.stop();
  void mic.audio.close().catch(() => {});
}

/** While the call sets up, how much of the voice model has downloaded. */
function useSetupProgress(phase: CallPhase) {
  const [setup, setSetup] = useState<{ received: number; size: number } | null>(null);
  useEffect(() => {
    if (phase !== "setup") return;
    const timer = window.setInterval(() => {
      void window.milagre.voiceStatus().then((state) => {
        setSetup(state.received === null ? null : { received: state.received, size: state.size });
        return null;
      });
    }, 500);
    return () => window.clearInterval(timer);
  }, [phase]);
  return setup;
}

/** Space cuts the reply short while it plays, unless you are typing. */
function useSpaceInterrupt(active: boolean, speaking: () => boolean, interrupt: () => void) {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const field = target?.closest<HTMLInputElement | HTMLTextAreaElement>("textarea, input");
      if (event.code !== "Space" || event.repeat || (field && field.value) || target?.isContentEditable || !speaking()) return;
      event.preventDefault();
      interrupt();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, speaking, interrupt]);
}

/** The reply stops where it is, even before its first line plays, until `resumeReply`. */
function pauseReply(current: Speaker | null) {
  if (!current) return;
  current.paused = true;
  void current.audio.suspend();
}

function resumeReply(current: Speaker | null, move: (phase: CallPhase) => void) {
  if (!current?.paused) return false;
  current.paused = false;
  void current.audio.resume();
  move("speaking");
  return true;
}

/** Whether the caller muted themselves, at any point of the call, through the shared rule in `toggleMicrophone`. */
function useMute(live: { current: CallPhase }, move: (phase: CallPhase) => void) {
  const [muted, setMuted] = useState(false);
  const micOff = useRef(false);
  const toggle = useCallback(
    (carryOn: { speaking: () => boolean; waiting: () => boolean }) => {
      const off = toggleMicrophone({ live, micOff }, move, carryOn);
      if (off !== null) setMuted(off);
    },
    [live, move],
  );
  const reset = useCallback(() => {
    micOff.current = false;
    setMuted(false);
  }, []);
  return useMemo(() => ({ muted, micOff, toggle, reset }), [muted, toggle, reset]);
}

/**
 * What Angelo says first in a call: each report it posts, once the call only listens and the caller isn't mid-request,
 * and an idea when `mention` is asked to bring one up.
 */
function useSpeakingUp(
  phase: CallPhase,
  messages: readonly CallMessage[],
  call: {
    response: () => Pick<ReturnType<typeof callPlayback>, "announce" | "mention">;
    heard: { current: Set<string> };
    tracker: { current: { speaking: boolean } };
    request: { current: { busy: boolean } };
  },
) {
  const { response, heard, tracker, request } = call;
  const quiet = useCallback(() => !tracker.current.speaking && !request.current.busy, [tracker, request]);
  useEffect(() => {
    if (phase === "off" || phase === "setup") return;
    return announceWhenQuiet(() => response().announce(messages, heard.current, quiet));
  }, [messages, phase, response, heard, quiet]);
  return useCallback((idea: SpokenIdea) => response().mention(messages, idea, quiet), [response, messages, quiet]);
}

/**
 * A spoken conversation with the Orchestrator, all on this computer. The microphone stays open for the whole call:
 * Silero VAD hears when you start, Smart Turn decides when you have finished, Whisper writes it down and the reply is
 * read aloud with Kokoro. Talking over the reply pauses it; if that was only a noise, it carries on.
 */
export function useVoiceCall(
  messages: readonly OrchestratorMessage[],
  send: CallSend,
  voices: { en: string; pt: string; speed: number; language: "en" | "pt" },
  terms: readonly string[] = [],
  stopMessage: (messageId: string) => Promise<unknown> = stopOrchestratorMessage,
) {
  const { dictationModel } = useSettings();
  const whisper = speechModelFor("desktop", dictationModel);
  const [phase, setPhase] = useState<CallPhase>("off");
  const [error, setError] = useState<{ text: string; at: number; checkChat: boolean } | null>(null);
  const [callId, setCallId] = useState<string | null>(null);
  const setup = useSetupProgress(phase);
  const live = useRef<CallPhase>("off");
  const callRef = useRef("");
  const level = useRef(0);
  const waiting = useRef<CallWaiting | null>(null);
  const held = useRef<CallWaiting | null>(null);
  const playback = useRef<Speaker | null>(null);
  const mic = useRef<Mic | null>(null);
  const tracker = useRef(createTurnTracker());
  const checking = useRef(false);
  const early = useRef(earlyTranscript());
  const request = useRef(spokenRequest({ holdMs: CONTINUATION_MS.desktop }));
  const spokenText = useRef("");
  const known = useRef(messages);
  const heardReports = useRef<Set<string>>(new Set());
  const spokenLanguage = whisperLanguage(CALL_LANGUAGES.find((entry) => entry.value === voices.language)?.whisper ?? "en", whisper);
  const config = useRef({ voices, whisper, language: spokenLanguage, send, terms, stopMessage });
  const transcribe = useCallback((audio: Float32Array) => {
    const { whisper: model, language, terms: hints } = config.current;
    return window.milagre.dictation
      .transcribe({ audio: pcm16(audio), language, prompt: whisperPrompt(hints, language), model: model.id })
      .then((result) => snapCallTerms(result.text, hints));
  }, []);
  useLayoutEffect(() => {
    known.current = messages;
    config.current = { voices, whisper, language: spokenLanguage, send, terms, stopMessage };
  });
  const cue = useRef<CallRefs["cue"]["current"]>(null);
  const askedIdea = useRef<string | null>(null);
  const refs = useMemo<CallRefs>(() => ({ live, waiting, held, callRef, spokenText, playback, cue, askedIdea }), []);
  const fail = useCallback((text: string, checkChat = false) => setError({ text, at: Date.now(), checkChat }), [setError]);

  const move = useCallback(
    (next: CallPhase) => {
      if (next === "speaking" && live.current !== "speaking") tracker.current.reset();
      live.current = next;
      tracker.current.setStrict(next === "speaking" || next === "thinking");
      setPhase(next);
    },
    [setPhase],
  );
  const mute = useMute(live, move);

  const stopSpeaking = useCallback((cancel = true) => {
    const current = playback.current;
    playback.current = null;
    if (!current) return;
    current.stop();
    level.current = 0;
    if (cancel) void window.milagre.cancelSpeech().catch(() => {});
  }, []);

  const resumeSpeaking = useCallback(() => resumeReply(playback.current, move), [move]);

  const listen = useCallback(() => {
    if (live.current === "off" || live.current === "muted") return;
    tracker.current.reset();
    move(mute.micOff.current ? "muted" : "listening");
  }, [move, mute.micOff]);

  const timing = useRef<ReturnType<typeof voiceTiming> | null>(null);
  const notice = useRef<{ text: string; line?: Line } | null>(null);
  const response = useCallback(
    () =>
      callPlayback<Line, Speaker>({
        refs,
        playback,
        timing,
        notice,
        listen,
        move,
        stop: stopSpeaking,
        fail: (text) => fail(text, true),
        create: (options) => createSpeaker({ ...options, level }),
        synthesize: (line) => speakLine(line, config.current.voices),
        stopMessage: (messageId) => void config.current.stopMessage(messageId).catch(() => {}),
      }),
    [refs, listen, move, stopSpeaking, fail],
  );

  const resumeWaiting = useCallback(() => response().resume(known.current), [response]);
  const carryOn = useCallback(() => resumeAll({ speaking: resumeSpeaking, waiting: resumeWaiting }), [resumeSpeaking, resumeWaiting]);

  /** What you said, written down and sent; a noise or a filler word is dropped, and an interrupted reply carries on. */
  const endTurn = useCallback(
    async (audio: Float32Array, written: Promise<string> | null = null) => {
      tracker.current.reset();
      const interrupted = Boolean(playback.current?.paused);
      const turn = voiceTiming("desktop", tracker.current.lastVoiceAt);
      const ready = (written ?? transcribe(audio))
        .catch((cause: unknown) => (fail(`Couldn't hear that: ${cause instanceof Error ? cause.message : String(cause)}`), ""))
        .then((value) => (turn.transcribed(), value));
      const ended = request.current.end(ready, interrupted || !audio.length ? 0 : undefined, interrupted ? resumeSpeaking : undefined);
      await sendTurn({
        ended,
        request: request.current,
        interrupted,
        refs,
        messages: () => known.current,
        response,
        carryOn: () => carryOn() || (live.current === "listening" && listen()),
        send: (heard, holdMs) => (setError(null), response().send(heard, turn, known.current, config.current.send, holdMs)),
      });
    },
    [carryOn, fail, listen, refs, response, resumeSpeaking, setError, transcribe],
  );

  const onTurn = useCallback(
    (event: TurnEvent) => {
      const now = live.current;
      if (event.type === "start" && now === "listening" && request.current.resume()) return;
      if (event.type === "start" && now === "thinking" && holdThinking(refs)) {
        if (request.current.resume()) dropEarly(refs, () => response().abandon(known.current));
        pauseReply(playback.current);
        move("listening");
      } else if (now !== "listening" && now !== "speaking") return;
      if (event.type === "start") void window.milagre.warmOrchestratorCall({ voices: config.current.voices }).catch(() => {});
      if (event.type === "start" && now === "speaking" && playback.current) {
        request.current.clear();
        pauseReply(playback.current);
        move("listening");
        return;
      }
      if (event.type === "misfire" && request.current.holding) return void endTurn(new Float32Array(0), Promise.resolve(""));
      if (event.type === "misfire") return void carryOn();
      const turn = tracker.current.turn;
      if (event.type === "timeout") return void endTurn(event.audio, early.current.take(turn, event.voiced));
      if (event.type !== "pause") return;
      early.current.start(turn, event.voiced, () => transcribe(tracker.current.heard()));
      if (checking.current) return;
      checking.current = true;
      void window.milagre.voice
        .finished(event.audio)
        .then((chance) => {
          const same = tracker.current.turn === turn && tracker.current.pausing;
          if (chance < FINISHED || !same) return null;
          const ended = tracker.current.finish();
          void endTurn(ended.audio, early.current.take(turn, ended.voiced));
          return null;
        })
        .finally(() => {
          checking.current = false;
        });
    },
    [carryOn, endTurn, move, refs, response, transcribe],
  );

  const openMic = useCallback(async () => {
    let queue = Promise.resolve();
    let broken = false;
    return openMicrophone((frames, loudness) => {
      if (live.current === "muted" || live.current === "off" || mute.micOff.current) return;
      if (live.current === "listening") level.current = loudness;
      queue = queue.then(async () => {
        const chances = await window.milagre.voice.speech(frames).catch((cause: unknown) => {
          if (!broken) fail(`Speech detection stopped: ${cause instanceof Error ? cause.message : String(cause)}`);
          broken = true;
          return [];
        });
        if (chances.length) broken = false;
        if (mute.micOff.current) return;
        chances.forEach((chance, index) => {
          const event = tracker.current.feed(frames[index] ?? new Float32Array(FRAME), chance);
          if (event) onTurn(event);
        });
      });
    });
  }, [fail, mute.micOff, onTurn]);

  useEffect(() => speakReply(messages, refs, response().speaker), [messages, refs, response]);
  const mention = useSpeakingUp(phase, messages, { response, heard: heardReports, tracker, request });

  useEffect(() => {
    if (phase === "thinking") return replyTimeout(refs, { onTimeout: () => response().report("timeout"), cue: thinkingChime, giveUpMs: REPLY_WAIT_MS });
  }, [phase, refs, response]);

  const end = useCallback(() => {
    if (live.current !== "off" && live.current !== "setup") callChime("end");
    move("off");
    setCallId(null);
    waiting.current = null;
    held.current = null;
    askedIdea.current = null;
    mute.reset();
    request.current.clear();
    stopSpeaking();
    closeMicrophone(mic.current);
    mic.current = null;
    tracker.current.reset();
    level.current = 0;
  }, [move, mute, setCallId, stopSpeaking]);

  const start = useCallback(async () => {
    if (live.current !== "off") return;
    setError(null);
    const id = crypto.randomUUID();
    callRef.current = id;
    heardReports.current = reportsBefore(known.current);
    const stale = () => callRef.current !== id || live.current !== "setup";
    setCallId(id);
    move("setup");
    try {
      const { whisper: model } = config.current;
      const models = await window.milagre.dictation.status();
      if (!models.find((entry) => entry.id === model.id)?.ready) await window.milagre.dictation.download(model.id);
      await Promise.all([window.milagre.prepareVoice(), window.milagre.voice.prepareTurns(), window.milagre.dictation.prepare(model.id)]);
      await window.milagre.voice.resetSpeech();
      if (stale()) return;
      const opened = await openMic();
      if (stale()) return closeMicrophone(opened);
      mic.current = opened;
    } catch (cause) {
      if (stale()) return;
      fail(cause instanceof Error ? cause.message : String(cause));
      return end();
    }
    response().prepare(config.current.voices.language);
    callChime("start");
    listen();
  }, [end, fail, listen, move, openMic, response, setCallId, setError]);

  const toggleMute = useCallback(() => {
    tracker.current.reset();
    request.current.clear();
    level.current = 0;
    mute.toggle({ speaking: resumeSpeaking, waiting: resumeWaiting });
  }, [mute, resumeSpeaking, resumeWaiting]);

  /** Cuts the reply or the thinking short and listens: Space, or a click on the mascot. */
  const interrupt = useCallback(() => {
    if (live.current !== "speaking" && live.current !== "thinking" && !playback.current?.paused) return;
    response().abandon(known.current);
    request.current.clear();
    stopSpeaking();
    level.current = 0;
    listen();
  }, [listen, response, stopSpeaking]);

  const speaking = useCallback(() => live.current === "speaking" || live.current === "thinking", []);
  useSpaceInterrupt(phase !== "off", speaking, interrupt);

  useEffect(
    () => () => {
      live.current = "off";
      request.current.clear();
      stopSpeaking();
      closeMicrophone(mic.current);
      mic.current = null;
    },
    [stopSpeaking],
  );

  return { phase, muted: mute.muted, callId, setup, error, level, start, end, toggleMute, interrupt, mention };
}
