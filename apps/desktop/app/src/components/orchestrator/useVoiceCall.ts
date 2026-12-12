import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import captureWorklet from "../../lib/dictation-worklet.js?url&no-inline";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import { speechModelFor, whisperLanguage, whisperPrompt } from "@milagre/shared/dictation";
import { CALL_LANGUAGES } from "@milagre/shared/orchestrator-voice";
import {
  FRAME,
  earlyTranscript,
  createTurnTracker,
  heardOwnVoice,
  onlyFiller,
  pcm16,
  speakReply,
  replyTimeout,
  hushThinking,
  CONTINUATION_MS,
  THINKING_CUE,
  spokenRequest,
  waveLevel,
  type CallRefs,
  type CallWaiting,
  type TurnEvent,
} from "@milagre/shared/voice-turns";
import { speakLine } from "../../lib/call-voice";
import { useSettings } from "../../lib/settings";
import { callChime, thinkingChime } from "./call-chime";
import { createSpeaker, type Speaker } from "./voice-speaker";

export type CallPhase = "off" | "setup" | "listening" | "thinking" | "speaking" | "muted";

const REPLY_WAIT_MS = 90_000;
const FINISHED = 0.6;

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

/**
 * A spoken conversation with the Orchestrator, all on this computer. The microphone stays open for the whole call:
 * Silero VAD hears when you start, Smart Turn decides when you have finished, Whisper writes it down and the reply is
 * read aloud with Kokoro. Talking over the reply pauses it; if that was only a noise, it carries on.
 */
export function useVoiceCall(
  messages: readonly OrchestratorMessage[],
  send: (text: string, call: string) => Promise<unknown>,
  voices: { en: string; pt: string; speed: number; language: "en" | "pt" },
  terms: readonly string[] = [],
) {
  const { dictationModel } = useSettings();
  const whisper = speechModelFor("desktop", dictationModel);
  const [phase, setPhase] = useState<CallPhase>("off");
  const [error, setError] = useState<{ text: string; at: number } | null>(null);
  const [callId, setCallId] = useState<string | null>(null);
  const setup = useSetupProgress(phase);
  const live = useRef<CallPhase>("off");
  const callRef = useRef("");
  const level = useRef(0);
  const waiting = useRef<CallWaiting | null>(null);
  const playback = useRef<Speaker | null>(null);
  const mic = useRef<Mic | null>(null);
  const tracker = useRef(createTurnTracker());
  const checking = useRef(false);
  const early = useRef(earlyTranscript());
  const request = useRef(spokenRequest({ holdMs: CONTINUATION_MS.desktop }));
  const spokenText = useRef("");
  const known = useRef(messages);
  const spokenLanguage = whisperLanguage(CALL_LANGUAGES.find((entry) => entry.value === voices.language)?.whisper ?? "en", whisper);
  const config = useRef({ voices, whisper, language: spokenLanguage, send, terms });
  const transcribe = useCallback((audio: Float32Array) => {
    const { whisper: model, language, terms: hints } = config.current;
    return window.milagre.dictation
      .transcribe({ audio: pcm16(audio), language, prompt: whisperPrompt(hints, language), model: model.id })
      .then((result) => result.text);
  }, []);
  useLayoutEffect(() => {
    known.current = messages;
    config.current = { voices, whisper, language: spokenLanguage, send, terms };
  });
  const cue = useRef<CallRefs["cue"]["current"]>(null);
  const refs = useMemo<CallRefs>(() => ({ live, waiting, callRef, spokenText, playback, cue }), []);
  const fail = useCallback((text: string) => setError({ text, at: Date.now() }), [setError]);

  const move = useCallback(
    (next: CallPhase) => {
      if (next === "speaking" && live.current !== "speaking") tracker.current.reset();
      live.current = next;
      tracker.current.setStrict(next === "speaking");
      setPhase(next);
    },
    [setPhase],
  );

  const stopSpeaking = useCallback((cancel = true) => {
    const current = playback.current;
    playback.current = null;
    if (!current) return;
    current.stop();
    if (cancel) void window.milagre.cancelSpeech().catch(() => {});
  }, []);

  const resumeSpeaking = useCallback(() => {
    const current = playback.current;
    if (!current?.paused) return false;
    current.paused = false;
    void current.audio.resume();
    move("speaking");
    return true;
  }, [move]);

  const listen = useCallback(() => {
    if (live.current === "off" || live.current === "muted") return;
    tracker.current.reset();
    move("listening");
  }, [move]);

  /** The speaker for the reply on its way, made on its first words: it calls the turn spoken once it has played. */
  const speaker = useCallback(() => {
    if (playback.current && !playback.current.stopped) return playback.current;
    const made = createSpeaker({
      synthesize: (line) =>
        speakLine(line, config.current.voices).catch((cause: unknown) => {
          fail(`Couldn't play the reply: ${cause instanceof Error ? cause.message : String(cause)}`);
          throw cause;
        }),
      level,
      onStart: () => {
        const hushed = hushThinking(refs);
        if (live.current === "thinking") move("speaking");
        return hushed ? THINKING_CUE.fadeSeconds : 0;
      },
      onIdle: () => {
        if (playback.current === made && live.current === "speaking" && waiting.current) move("thinking");
      },
      onDone: () => {
        if (playback.current !== made) return;
        stopSpeaking(false);
        level.current = 0;
        if (live.current === "speaking" || live.current === "thinking") listen();
      },
    });
    playback.current = made;
    return made;
  }, [fail, listen, move, refs, stopSpeaking]);

  /** What you said, written down and sent; a noise or a filler word is dropped, and an interrupted reply carries on. */
  const endTurn = useCallback(
    async (audio: Float32Array, written: Promise<string> | null = null) => {
      tracker.current.reset();
      const interrupted = Boolean(playback.current?.paused);
      const text = (written ?? transcribe(audio)).catch((cause: unknown) => {
        fail(`Couldn't hear that: ${cause instanceof Error ? cause.message : String(cause)}`);
        return "";
      });
      const ended = request.current.end(text, interrupted || !audio.length ? 0 : undefined);
      const heard = await ended.text;
      if (!request.current.settle(ended.id) || live.current === "off" || live.current === "muted") return;
      if (onlyFiller(heard) || (interrupted && heardOwnVoice(heard, spokenText.current))) {
        if (!resumeSpeaking()) listen();
        return;
      }
      stopSpeaking();
      move("thinking");
      waiting.current = { after: new Set(known.current.map((message) => message.id)), spoken: "" };
      spokenText.current = "";
      config.current.send(heard, callRef.current).then(
        () => setError(null),
        (cause: unknown) => {
          fail(cause instanceof Error ? cause.message : String(cause));
          waiting.current = null;
          listen();
        },
      );
    },
    [fail, listen, move, resumeSpeaking, setError, stopSpeaking, transcribe],
  );

  const onTurn = useCallback(
    (event: TurnEvent) => {
      const now = live.current;
      if (event.type === "start" && now === "listening" && request.current.resume()) return;
      if (now !== "listening" && now !== "speaking") return;
      if (event.type === "start") void window.milagre.warmOrchestratorCall({ voices: config.current.voices }).catch(() => {});
      if (event.type === "start" && now === "speaking" && playback.current) {
        playback.current.paused = true;
        void playback.current.audio.suspend();
        move("listening");
        return;
      }
      if (event.type === "misfire" && request.current.holding) return void endTurn(new Float32Array(0), Promise.resolve(""));
      if (event.type === "misfire") return void resumeSpeaking();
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
    [endTurn, move, resumeSpeaking, transcribe],
  );

  const openMic = useCallback(async () => {
    let queue = Promise.resolve();
    let broken = false;
    return openMicrophone((frames, loudness) => {
      if (live.current === "muted" || live.current === "off") return;
      if (live.current === "listening") level.current = loudness;
      queue = queue.then(async () => {
        const chances = await window.milagre.voice.speech(frames).catch((cause: unknown) => {
          if (!broken) fail(`Speech detection stopped: ${cause instanceof Error ? cause.message : String(cause)}`);
          broken = true;
          return [];
        });
        if (chances.length) broken = false;
        chances.forEach((chance, index) => {
          const event = tracker.current.feed(frames[index] ?? new Float32Array(FRAME), chance);
          if (event) onTurn(event);
        });
      });
    });
  }, [fail, onTurn]);

  useEffect(() => speakReply(messages, refs, speaker), [messages, refs, speaker]);

  useEffect(() => {
    if (phase === "thinking") return replyTimeout(refs, { listen, cue: thinkingChime, giveUpMs: REPLY_WAIT_MS });
  }, [phase, refs, listen]);

  const end = useCallback(() => {
    if (live.current !== "off" && live.current !== "setup") callChime("end");
    move("off");
    setCallId(null);
    waiting.current = null;
    request.current.clear();
    stopSpeaking();
    closeMicrophone(mic.current);
    mic.current = null;
    tracker.current.reset();
    level.current = 0;
  }, [move, setCallId, stopSpeaking]);

  const start = useCallback(async () => {
    if (live.current !== "off") return;
    setError(null);
    const id = crypto.randomUUID();
    callRef.current = id;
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
    callChime("start");
    listen();
  }, [end, fail, listen, move, openMic, setCallId, setError]);

  const toggleMute = useCallback(() => {
    if (live.current !== "muted" && live.current !== "listening") return;
    tracker.current.reset();
    request.current.clear();
    if (live.current === "muted") return move("listening");
    level.current = 0;
    move("muted");
  }, [move]);

  /** Cuts the reply short and listens: Space, or a click on the mascot. */
  const interrupt = useCallback(() => {
    if (live.current !== "speaking" && !playback.current?.paused) return;
    stopSpeaking();
    level.current = 0;
    listen();
  }, [listen, stopSpeaking]);

  const speaking = useCallback(() => live.current === "speaking", []);
  useSpaceInterrupt(phase !== "off", speaking, interrupt);

  useEffect(
    () => () => {
      live.current = "off";
      stopSpeaking();
      closeMicrophone(mic.current);
      mic.current = null;
    },
    [stopSpeaking],
  );

  return { phase, callId, setup, error, level, start, end, toggleMute, interrupt };
}
