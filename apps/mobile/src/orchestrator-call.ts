import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { OrchestratorMessage, OrchestratorSettings } from "@milagre/shared/orchestrator";
import { CALL_LANGUAGES } from "@milagre/shared/orchestrator-voice";
import { callTerms, speechModelFor } from "@milagre/shared/dictation";
import {
  createEchoGate,
  createLoudnessSpeech,
  createTurnTracker,
  earlyTranscript,
  heardOwnVoice,
  speakReply,
  replyTimeout,
  hushThinking,
  CONTINUATION_MS,
  spokenRequest,
  type CallRefs,
  type CallWaiting,
  onlyFiller,
  pcm16,
  waveLevel,
  type TurnEvent,
} from "@milagre/shared/voice-turns";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import type { Client } from "./client";
import { readDictationModel } from "./hosts-native";
import { createPhoneSpeaker, openCallMic, playCallChime, playThinkingCue, type CallMic, type PhoneSpeaker } from "./orchestrator-call-audio";
import { createPhoneSilero, type PhoneSilero } from "./orchestrator-call-vad";
import { askForMicrophone } from "./voice-recorder";
import { downloadWhisperModel, getTranscriber } from "./voice-transcription-whisper";

export type CallPhase = "off" | "setup" | "listening" | "thinking" | "speaking" | "muted";

/** A microphone that sends nothing for this long during a call is reopened once, then the call ends with an error. */
const SILENT_MIC_MS = 2500;

/** Reopens a microphone that sent nothing for SILENT_MIC_MS, once; a second silence calls `dead`. Returns the cleanup. */
function watchMic(lastFrame: { current: number }, reopen: () => void, dead: () => void) {
  let reopened = false;
  lastFrame.current = Date.now();
  const timer = setInterval(() => {
    if (Date.now() - lastFrame.current < SILENT_MIC_MS) return;
    lastFrame.current = Date.now();
    if (reopened) return dead();
    reopened = true;
    reopen();
  }, 500);
  return () => clearInterval(timer);
}

/** The call's microphone: opened once per call, closed for good on hang-up, reopened when it went quiet. */
function useCallMic(live: { current: CallPhase }, onFrame: { current: (frame: Float32Array) => void }) {
  const mic = useRef<CallMic | null>(null);
  const lastFrame = useRef(0);
  const closing = useRef<Promise<unknown>>(Promise.resolve());
  const open = useCallback(
    () =>
      openCallMic((frame) => {
        lastFrame.current = Date.now();
        onFrame.current(frame);
      }),
    [onFrame],
  );
  /** Keeps a mic that opened for the call still going; one that opened too late is closed without touching the session. */
  const adopt = useCallback(
    (opened: CallMic, wanted: boolean) => {
      if (!wanted || live.current === "off" || mic.current) return void opened.close({ keepSession: true });
      mic.current = opened;
    },
    [live],
  );
  const resume = useCallback(async () => {
    if (mic.current || live.current === "off") return;
    const opened = await open().catch(() => null);
    if (opened) adopt(opened, true);
  }, [adopt, live, open]);
  const reopen = useCallback(() => {
    const current = mic.current;
    mic.current = null;
    void (current?.close() ?? Promise.resolve()).then(resume);
  }, [resume]);
  /** Closes it once `after` settles (the hang-up chime), and remembers that so the next call waits for it. */
  const close = useCallback((after: Promise<unknown> = Promise.resolve()) => {
    const current = mic.current;
    mic.current = null;
    closing.current = after.then(() => current?.close());
  }, []);
  /** Whether iOS removes the speaker's sound from this microphone, so the user can talk over a reply. */
  const echoCancelled = useCallback(() => mic.current?.echoCancelled === true, []);
  return useMemo(() => ({ mic, lastFrame, closing, open, adopt, resume, reopen, close, echoCancelled }), [open, adopt, resume, reopen, close, echoCancelled]);
}

/**
 * What a call needs around it: the phone stays awake, the voice download shows its progress while the call sets up,
 * and a microphone that stopped sending (Siri, an alarm, a phone call) is reopened or reported.
 */
function useCallUpkeep(
  phase: CallPhase,
  client: Client | null,
  microphone: { lastFrame: { current: number }; reopen: () => void },
  fail: (text: string) => void,
  end: () => void,
) {
  const [progress, setProgress] = useState<number | null>(null);
  const { lastFrame, reopen } = microphone;
  const dead = useCallback(() => {
    fail("The microphone stopped. Call again to keep talking.");
    end();
  }, [end, fail]);
  const awake = phase !== "off";
  useEffect(() => {
    if (!awake) return;
    void activateKeepAwakeAsync("orchestrator-call").catch(() => {});
    return () => void deactivateKeepAwake("orchestrator-call").catch(() => {});
  }, [awake]);
  useEffect(() => {
    if (phase !== "setup" || !client) return;
    const timer = setInterval(() => {
      void client
        .call<{ received: number | null; size: number }>("voice:status", [])
        .then((state) => {
          setProgress(state.received === null ? null : Math.min(99, Math.round((state.received / state.size) * 100)));
          return null;
        })
        .catch(() => {});
    }, 500);
    return () => {
      clearInterval(timer);
      setProgress(null);
    };
  }, [phase, client]);
  const running = phase !== "off" && phase !== "setup";
  useEffect(() => (running ? watchMic(lastFrame, reopen, dead) : undefined), [running, lastFrame, reopen, dead]);
  return progress;
}

/** One line of Bochecha's voice, made by the computer the call talks to. */
function synthesizeOn({ client, voices }: { client: Client | null; voices: Voices }, line: string) {
  if (!client) return Promise.reject(new Error("No computer"));
  return client.call<Line>("voice:synthesize", [line, voices]);
}

/** Counts one more frame of a suspected interruption; true once there are enough to judge it. */
function judged(check: { frames: number; voice: number }, own: boolean) {
  check.frames += 1;
  if (!own) check.voice += 1;
  return check.frames >= CONFIRM_FRAMES;
}

/** Without Smart Turn on the phone, a turn ends after this much quiet. */
const TURN_SILENCE_MS = 650;
const REPLY_WAIT_MS = 90_000;
/** Talking over a reply first lowers it; it stops only if a voice stays above the echo for this many frames (~0.4 s). */
const CONFIRM_FRAMES = 12;
const CONFIRM_VOICE = 5;

type Language = "en" | "pt";
type Voices = { en: string; pt: string; speed: number; language: Language };
type Line = { audio: string; sampleRate: number };

/** Everything a call needs before it listens: the microphone, Whisper, Silero and the computer's voice. */
async function prepareCall(client: Client, language: Language, silero: PhoneSilero | null) {
  if (!(await askForMicrophone()).granted) throw new Error("Allow the microphone to talk to Angelo.");
  const transcriber = getTranscriber();
  if (!transcriber) throw new Error("Speech recognition isn't available on this phone.");
  const whisper = CALL_LANGUAGES.find((entry) => entry.value === language)?.whisper ?? "en";
  const model = await readDictationModel();
  if (transcriber.missingModel(whisper, model)) await downloadWhisperModel(model);
  const voice = client.call("voice:prepare", []);
  await transcriber.prepare(whisper, model);
  const detector = silero ?? (await createPhoneSilero().catch(() => null));
  await voice;
  return { model, silero: detector };
}

/**
 * A spoken conversation with the Orchestrator from the phone: the microphone, speech detection and speech-to-text run
 * on the phone; Bochecha's voice is made by the computer (Kokoro in the host) and played here sentence by sentence.
 * Talking over a reply pauses it, and a noise lets it carry on.
 */
export function useOrchestratorCall(
  client: Client | null,
  messages: readonly OrchestratorMessage[],
  send: (text: string, call: string) => Promise<unknown>,
  voices: Voices,
  terms: readonly string[] = [],
) {
  const [phase, setPhase] = useState<CallPhase>("off");
  const [error, setError] = useState<{ text: string; at: number } | null>(null);
  const [callId, setCallId] = useState<string | null>(null);
  const live = useRef<CallPhase>("off");
  const callRef = useRef("");
  const level = useRef(0);
  const tracker = useRef(createTurnTracker({ maxSilenceMs: TURN_SILENCE_MS, interruptFloor: Infinity }));
  const early = useRef(earlyTranscript());
  const loudness = useRef(createLoudnessSpeech());
  const silero = useRef<PhoneSilero | null>(null);
  const playback = useRef<PhoneSpeaker | null>(null);
  const waiting = useRef<CallWaiting | null>(null);
  const model = useRef<string>(speechModelFor("phone", undefined).id);
  const echoGate = useRef(createEchoGate());
  const confirming = useRef<{ frames: number; voice: number } | null>(null);
  const spokenText = useRef("");
  const request = useRef(spokenRequest({ holdMs: CONTINUATION_MS.phone }));
  const fail = useCallback((text: string) => setError({ text, at: Date.now() }), []);
  const known = useRef(messages);
  const config = useRef({ voices, client, send, terms });
  useLayoutEffect(() => {
    known.current = messages;
    config.current = { voices, client, send, terms };
  });
  const cue = useRef<CallRefs["cue"]["current"]>(null);
  const refs = useMemo<CallRefs>(() => ({ live, waiting, callRef, spokenText, playback, cue }), []);

  const move = useCallback((next: CallPhase) => {
    if (next === "speaking" && live.current !== "speaking") tracker.current.reset();
    live.current = next;
    tracker.current.setStrict(next === "speaking");
    setPhase(next);
  }, []);

  const stopSpeaking = useCallback((cancel = true) => {
    const current = playback.current;
    playback.current = null;
    if (!current) return;
    current.stop();
    if (cancel) void config.current.client?.call("voice:cancel", []).catch(() => {});
  }, []);

  const onFrameRef = useRef<(frame: Float32Array) => void>(() => {});
  const microphone = useCallMic(live, onFrameRef);
  const { mic, resume: resumeMic, echoCancelled } = microphone;

  const listen = useCallback(() => {
    if (live.current === "off") return;
    confirming.current = null;
    tracker.current.reset();
    move("listening");
    void resumeMic();
  }, [move, resumeMic]);

  const resumeSpeaking = useCallback(() => {
    const current = playback.current;
    if (!current?.paused) return false;
    current.resume();
    move("speaking");
    return true;
  }, [move]);

  const synthesizeLine = useCallback((line: string) => synthesizeOn(config.current, line), []);

  const speaker = useCallback(() => {
    if (playback.current && !playback.current.stopped) return playback.current;
    const made = createPhoneSpeaker({
      synthesize: (line) =>
        synthesizeLine(line).catch((cause: unknown) => {
          fail(`Couldn't play the reply: ${cause instanceof Error ? cause.message : String(cause)}`);
          throw cause;
        }),
      level,
      onStart: () => {
        hushThinking(refs);
        if (live.current === "thinking") move("speaking");
      },
      onIdle: () => {
        if (playback.current === made && live.current === "speaking" && waiting.current) move("thinking");
      },
      onDone: () => {
        if (playback.current !== made) return;
        stopSpeaking(false);
        if (live.current === "speaking" || live.current === "thinking") listen();
      },
    });
    playback.current = made;
    return made;
  }, [fail, listen, move, refs, stopSpeaking, synthesizeLine]);

  const transcribe = useCallback((audio: Float32Array) => {
    const language = CALL_LANGUAGES.find((entry) => entry.value === config.current.voices.language)?.whisper ?? "en";
    return getTranscriber()?.transcribe(pcm16(audio), { language, terms: [...config.current.terms], model: model.current }) ?? Promise.resolve("");
  }, []);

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
      const echo = Boolean(playback.current?.paused) && heardOwnVoice(heard, spokenText.current);
      if (echo || onlyFiller(heard)) {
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
    [fail, listen, move, resumeSpeaking, stopSpeaking, transcribe],
  );

  const onTurn = useCallback(
    (event: TurnEvent) => {
      const now = live.current;
      if (event.type === "start" && now === "listening" && request.current.resume()) return;
      if (now !== "listening" && now !== "speaking") return;
      if (event.type === "start") void config.current.client?.call("orchestrator:call:warm", [{ voices: config.current.voices }]).catch(() => {});
      if (event.type === "start" && now === "speaking" && playback.current) {
        playback.current.duck(true);
        confirming.current = { frames: 0, voice: 0 };
        return;
      }
      if (confirming.current && (event.type === "misfire" || event.type === "timeout")) {
        confirming.current = null;
        playback.current?.duck(false);
        tracker.current.reset();
        return;
      }
      if (event.type === "misfire" && request.current.holding) return void endTurn(new Float32Array(0), Promise.resolve(""));
      if (event.type === "misfire") return void resumeSpeaking();
      const turn = tracker.current.turn;
      if (event.type === "pause" && !confirming.current) early.current.start(turn, event.voiced, () => transcribe(tracker.current.heard()));
      if (event.type === "timeout") void endTurn(event.audio, early.current.take(turn, event.voiced));
    },
    [endTurn, resumeSpeaking, transcribe],
  );

  /** Whether a voice over the reply lasted long enough to stop it, or was only a bump: lowered, then judged. */
  const confirmInterrupt = useCallback(
    (own: boolean) => {
      const check = confirming.current;
      if (!check || live.current !== "speaking" || !judged(check, own)) return;
      confirming.current = null;
      playback.current?.duck(false);
      if (check.voice >= CONFIRM_VOICE && playback.current) {
        playback.current.pause();
        move("listening");
      } else tracker.current.reset();
    },
    [move],
  );

  const onFrame = useCallback(
    (frame: Float32Array) => {
      if (live.current === "off" || live.current === "muted" || live.current === "setup") return;
      const loud = loudness.current(frame);
      const chance = silero.current ? silero.current.feed(frame) : loud.chance;
      if (live.current === "listening") level.current = waveLevel(loud.power) * (chance > 0.5 ? 1 : 0.3);
      if (live.current === "speaking" && !echoCancelled()) return;
      const own = live.current === "speaking" && !echoGate.current(loud.power, playback.current?.reference() ?? 0);
      const event = tracker.current.feed(frame, own ? Math.min(chance, 0.05) : chance);
      confirmInterrupt(own);
      if (event) onTurn(event);
    },
    [confirmInterrupt, echoCancelled, onTurn],
  );
  useLayoutEffect(() => {
    onFrameRef.current = onFrame;
  }, [onFrame]);

  useEffect(() => speakReply(messages, refs, speaker), [messages, refs, speaker]);
  useEffect(() => {
    if (phase === "thinking") return replyTimeout(refs, { listen, cue: (signal) => void playThinkingCue(signal).catch(() => {}), giveUpMs: REPLY_WAIT_MS });
  }, [phase, refs, listen]);

  const end = useCallback(() => {
    const chime = live.current !== "off" && live.current !== "setup" ? playCallChime("end").catch(() => {}) : Promise.resolve();
    move("off");
    setCallId(null);
    waiting.current = null;
    request.current.clear();
    stopSpeaking();
    tracker.current.reset();
    level.current = 0;
    microphone.close(chime);
  }, [microphone, move, stopSpeaking]);

  const start = useCallback(async () => {
    const host = config.current.client;
    if (live.current !== "off" || !host) return;
    setError(null);
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    callRef.current = id;
    const stale = () => callRef.current !== id || live.current !== "setup";
    setCallId(id);
    move("setup");
    try {
      await microphone.closing.current;
      const { language: spoken } = config.current.voices;
      const ready = await prepareCall(host, spoken, silero.current);
      model.current = ready.model;
      silero.current = ready.silero;
      if (stale()) return;
      const opened = await microphone.open();
      microphone.adopt(opened, !stale());
      if (stale()) return;
    } catch (cause) {
      if (stale()) return;
      fail(cause instanceof Error ? cause.message : String(cause));
      return end();
    }
    void playCallChime("start");
    listen();
  }, [end, fail, listen, microphone, move]);

  const toggleMute = useCallback(() => {
    if (live.current !== "muted" && live.current !== "listening") return;
    tracker.current.reset();
    request.current.clear();
    if (live.current === "muted") return move("listening");
    level.current = 0;
    move("muted");
  }, [move]);

  const interrupt = useCallback(() => {
    if (live.current !== "speaking" && !playback.current?.paused) return;
    stopSpeaking();
    level.current = 0;
    listen();
  }, [listen, stopSpeaking]);

  useEffect(
    () => () => {
      live.current = "off";
      playback.current?.stop();
      void mic.current?.close();
      void silero.current?.release();
    },
    [mic],
  );

  const setup = useCallUpkeep(phase, client, microphone, fail, end);

  return { phase, callId, error, level, setup, start, end, toggleMute, interrupt };
}

/** The call for the Orchestrator conversation, with the voice, speed and language from its settings. */
export function useConversationCall(
  client: Client | null,
  messages: readonly OrchestratorMessage[],
  store: { send: (text: string, options: { call: string }) => Promise<unknown> },
  settings: OrchestratorSettings,
  hints: { projects: readonly string[]; tasks: readonly string[] },
) {
  const { callVoices, callSpeed, callLanguage, name } = settings;
  const voices = useMemo(() => ({ ...callVoices, speed: callSpeed, language: callLanguage }), [callVoices, callSpeed, callLanguage]);
  const { projects, tasks } = hints;
  const terms = useMemo(() => callTerms({ name, projects, tasks }), [name, projects, tasks]);
  return useOrchestratorCall(client, messages, (text, id) => store.send(text, { call: id }), voices, terms);
}
