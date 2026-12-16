import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { OrchestratorMessage, OrchestratorSettings } from "@milagre/shared/orchestrator";
import { CALL_LANGUAGES } from "@milagre/shared/orchestrator-voice";
import { callTerms, snapCallTerms, speechModelFor } from "@milagre/shared/dictation";
import {
  dueStops,
  holdThinking,
  resumeAll,
  toggleMicrophone,
  micWatchdog,
  checkInterruption,
  createEchoGate,
  createLoudnessSpeech,
  createTurnTracker,
  earlyTranscript,
  speakReply,
  reportsBefore,
  announceWhenQuiet,
  type CallMessage,
  replyTimeout,
  callPlayback,
  type CallSend,
  voiceTiming,
  CONTINUATION_MS,
  spokenRequest,
  type CallRefs,
  type CallWaiting,
  pcm16,
  waveLevel,
  type TurnEvent,
} from "@milagre/shared/voice-turns";
import { ideaToBringUp, mentionWhenQuiet, type SpokenIdea } from "@milagre/shared/idea-mentions";
import { dropEarly, sendTurn } from "@milagre/shared/voice-speculation";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import type { Client } from "./client";
import { readDictationModel } from "./hosts-native";
import { createPhoneSpeaker, openCallMic, playCallChime, playThinkingCue, type CallMic, type PhoneSpeaker } from "./orchestrator-call-audio";
import { createPhoneSilero, type PhoneSilero } from "./orchestrator-call-vad";
import { useRealtimeCall } from "./orchestrator-realtime-call";
import { askForMicrophone } from "./voice-recorder";
import { fetchSpeechModel, getTranscriber } from "./voice-models";

export type CallPhase = "off" | "setup" | "listening" | "thinking" | "speaking" | "muted";

/** The call's microphone: opened once per call, closed for good on hang-up, reopened when it went quiet. */
function useCallMic(live: { current: CallPhase }, onFrame: { current: (frame: Float32Array) => void }) {
  const mic = useRef<CallMic | null>(null);
  const watchdog = useMemo(() => micWatchdog(), []);
  const closing = useRef<Promise<unknown>>(Promise.resolve());
  const open = useCallback(
    () =>
      openCallMic((frame) => {
        watchdog.frame();
        onFrame.current(frame);
      }),
    [onFrame, watchdog],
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
  return useMemo(() => ({ mic, watchdog, closing, open, adopt, resume, reopen, close }), [watchdog, open, adopt, resume, reopen, close]);
}

/**
 * What a call needs around it: the phone stays awake, the voice download shows its progress while the call sets up,
 * and a microphone that stopped sending (Siri, an alarm, a phone call) is reopened or reported.
 */
function useCallUpkeep(
  phase: CallPhase,
  client: Client | null,
  microphone: { watchdog: ReturnType<typeof micWatchdog>; reopen: () => void },
  fail: (text: string) => void,
  end: () => void,
) {
  const [progress, setProgress] = useState<number | null>(null);
  const { watchdog, reopen } = microphone;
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
  useEffect(() => (running ? watchdog.watch(reopen, dead) : undefined), [running, watchdog, reopen, dead]);
  return progress;
}

/** One line of Bochecha's voice, made by the computer the call talks to. */
function synthesizeOn({ client, voices }: { client: Client | null; voices: Voices }, line: string) {
  if (!client) return Promise.reject(new Error("No computer"));
  return client.call<Line>("voice:synthesize", [line, voices]);
}

/** Without Smart Turn on the phone, a turn ends after this much quiet. */
const TURN_SILENCE_MS = 500;
const REPLY_WAIT_MS = 90_000;

type Language = "en" | "pt";
type Voices = { en: string; pt: string; speed: number; language: Language };
type Line = { audio: string; sampleRate: number };

function transcribeCall(audio: Float32Array, config: { voices: Voices; terms: readonly string[] }, model: string) {
  const language = CALL_LANGUAGES.find((entry) => entry.value === config.voices.language)?.whisper ?? "en";
  const heard = getTranscriber()?.transcribe(pcm16(audio), { language, terms: [...config.terms], model }) ?? Promise.resolve("");
  return heard.then((text) => snapCallTerms(text, config.terms));
}

/** Everything a call needs before it listens: the microphone, Whisper, Silero and the computer's voice. */
async function prepareCall(client: Client, language: Language, silero: PhoneSilero | null) {
  if (!(await askForMicrophone()).granted) throw new Error("Allow the microphone to talk to Angelo.");
  const transcriber = getTranscriber();
  if (!transcriber) throw new Error("Speech recognition isn't available on this phone.");
  const whisper = CALL_LANGUAGES.find((entry) => entry.value === language)?.whisper ?? "en";
  const model = await readDictationModel();
  if (transcriber.missingModel(whisper, model)) await fetchSpeechModel(model);
  const voice = client.call("voice:prepare", []);
  await transcriber.prepare(whisper, model);
  const detector = silero ?? (await createPhoneSilero().catch(() => null));
  await voice;
  return { model, silero: detector };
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

/** The check whether a voice over the reply was a real interruption ends, and the reply is back at full volume. */
function endConfirm(confirming: { current: unknown }, speaker: PhoneSpeaker | null) {
  if (!confirming.current) return false;
  confirming.current = null;
  speaker?.duck(false);
  return true;
}

function resumeReply(current: PhoneSpeaker | null, move: (phase: CallPhase) => void) {
  if (!current?.paused) return false;
  current.resume();
  move("speaking");
  return true;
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
 * A spoken conversation with the Orchestrator from the phone: the microphone, speech detection and speech-to-text run
 * on the phone; Bochecha's voice is made by the computer (Kokoro in the host) and played here sentence by sentence.
 * Talking over a reply pauses it, and a noise lets it carry on.
 */
export function useOrchestratorCall(
  client: Client | null,
  messages: readonly OrchestratorMessage[],
  send: CallSend,
  voices: Voices,
  terms: readonly string[] = [],
  stopMessage: (messageId: string) => Promise<unknown> = () => Promise.resolve(),
) {
  const [phase, setPhase] = useState<CallPhase>("off");
  const [error, setError] = useState<{ text: string; at: number; checkChat: boolean } | null>(null);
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
  const held = useRef<CallWaiting | null>(null);
  const unstopped = useRef<NonNullable<CallRefs["unstopped"]>["current"]>([]);
  const model = useRef<string>(speechModelFor("phone", undefined).id);
  const echoGate = useRef(createEchoGate());
  const confirming = useRef<ReturnType<typeof checkInterruption> | null>(null);
  const spokenText = useRef("");
  const request = useRef(spokenRequest({ holdMs: CONTINUATION_MS.phone }));
  const fail = useCallback((text: string, checkChat = false) => setError({ text, at: Date.now(), checkChat }), []);
  const known = useRef(messages);
  const heardReports = useRef<Set<string>>(new Set());
  const config = useRef({ voices, client, send, terms, stopMessage });
  useLayoutEffect(() => {
    known.current = messages;
    config.current = { voices, client, send, terms, stopMessage };
  });
  const cue = useRef<CallRefs["cue"]["current"]>(null);
  const askedIdea = useRef<string | null>(null);
  const refs = useMemo<CallRefs>(() => ({ live, waiting, held, callRef, spokenText, playback, cue, unstopped, askedIdea }), []);

  const move = useCallback((next: CallPhase) => {
    if (next === "speaking" && live.current !== "speaking") tracker.current.reset();
    if (next !== "speaking") endConfirm(confirming, playback.current);
    live.current = next;
    tracker.current.setStrict(next === "speaking" || next === "thinking");
    setPhase(next);
  }, []);
  const mute = useMute(live, move);

  const stopSpeaking = useCallback((cancel = true) => {
    const current = playback.current;
    playback.current = null;
    if (!current) return;
    current.stop();
    if (cancel) void config.current.client?.call("voice:cancel", []).catch(() => {});
  }, []);

  const onFrameRef = useRef<(frame: Float32Array) => void>(() => {});
  const microphone = useCallMic(live, onFrameRef);
  const { mic, resume: resumeMic } = microphone;

  const listen = useCallback(() => {
    if (live.current === "off") return;
    tracker.current.reset();
    move(mute.micOff.current ? "muted" : "listening");
    void resumeMic();
  }, [move, mute.micOff, resumeMic]);

  const resumeSpeaking = useCallback(() => resumeReply(playback.current, move), [move]);

  const timing = useRef<ReturnType<typeof voiceTiming> | null>(null);
  const notice = useRef<{ text: string; line?: Line } | null>(null);
  const response = useCallback(
    () =>
      callPlayback<Line, PhoneSpeaker>({
        refs,
        playback,
        timing,
        notice,
        listen,
        move,
        stop: stopSpeaking,
        fail: (text) => fail(text, true),
        create: (options) => createPhoneSpeaker({ ...options, level }),
        synthesize: (line) => synthesizeOn(config.current, line),
        stopMessage: (messageId) => void config.current.stopMessage(messageId).catch(() => {}),
      }),
    [refs, listen, move, stopSpeaking, fail],
  );

  const transcribe = useCallback((audio: Float32Array) => transcribeCall(audio, config.current, model.current), []);

  const resumeWaiting = useCallback(() => response().resume(known.current), [response]);
  const carryOn = useCallback(() => resumeAll({ speaking: resumeSpeaking, waiting: resumeWaiting }), [resumeSpeaking, resumeWaiting]);

  const endTurn = useCallback(
    async (audio: Float32Array, written: Promise<string> | null = null) => {
      tracker.current.reset();
      const interrupted = Boolean(playback.current?.paused);
      const turn = voiceTiming("phone", tracker.current.lastVoiceAt);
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
        playback.current?.pause();
        move("listening");
      } else if (now !== "listening" && now !== "speaking") return;
      if (event.type === "start") void config.current.client?.call("orchestrator:call:warm", [{ voices: config.current.voices }]).catch(() => {});
      if (event.type === "start" && now === "speaking" && playback.current) {
        request.current.clear();
        playback.current.duck(true);
        confirming.current = checkInterruption();
        return;
      }
      if ((event.type === "misfire" || event.type === "timeout") && endConfirm(confirming, playback.current)) {
        tracker.current.reset();
        return;
      }
      if (event.type === "misfire" && request.current.holding) return void endTurn(new Float32Array(0), Promise.resolve(""));
      if (event.type === "misfire") return void carryOn();
      const turn = tracker.current.turn;
      if (event.type === "pause" && !confirming.current) early.current.start(turn, event.voiced, () => transcribe(tracker.current.heard()));
      if (event.type === "timeout") void endTurn(event.audio, early.current.take(turn, event.voiced));
    },
    [carryOn, endTurn, move, refs, response, transcribe],
  );

  /** Whether a voice over the reply lasted long enough to stop it, or was only a bump: lowered, then judged. */
  const confirmInterrupt = useCallback(
    (chance: number) => {
      const confirmed = confirming.current?.(chance);
      if (confirmed == null) return;
      endConfirm(confirming, playback.current);
      if (confirmed && playback.current) {
        playback.current.pause();
        move("listening");
      } else tracker.current.reset();
    },
    [move],
  );

  const onFrame = useCallback(
    (frame: Float32Array) => {
      if (live.current === "off" || live.current === "muted" || live.current === "setup" || mute.micOff.current) return;
      const loud = loudness.current(frame);
      const chance = silero.current ? silero.current.feed(frame) : loud.chance;
      if (live.current === "listening") level.current = waveLevel(loud.power) * (chance > 0.5 ? 1 : 0.3);
      const own = live.current === "speaking" && !echoGate.current(loud.power, playback.current?.reference() ?? 0);
      const speech = own ? 0 : chance;
      const event = tracker.current.feed(frame, speech);
      confirmInterrupt(speech);
      if (event) onTurn(event);
    },
    [confirmInterrupt, mute.micOff, onTurn],
  );
  useLayoutEffect(() => {
    onFrameRef.current = onFrame;
  }, [onFrame]);

  useEffect(() => speakReply(messages, refs, response().speaker), [messages, refs, response]);
  const mention = useSpeakingUp(phase, messages, { response, heard: heardReports, tracker, request });
  useEffect(() => {
    for (const id of dueStops(messages, refs)) void config.current.stopMessage(id).catch(() => {});
  }, [messages, refs]);
  useEffect(() => {
    if (phase === "thinking")
      return replyTimeout(refs, {
        onTimeout: () => response().report("timeout"),
        cue: (signal) => void playThinkingCue(signal).catch(() => {}),
        giveUpMs: REPLY_WAIT_MS,
      });
  }, [phase, refs, response]);

  const end = useCallback(() => {
    const chime = live.current !== "off" && live.current !== "setup" ? playCallChime("end").catch(() => {}) : Promise.resolve();
    move("off");
    setCallId(null);
    waiting.current = null;
    held.current = null;
    unstopped.current = [];
    askedIdea.current = null;
    mute.reset();
    request.current.clear();
    stopSpeaking();
    tracker.current.reset();
    level.current = 0;
    microphone.close(chime);
  }, [microphone, move, mute, stopSpeaking]);

  const start = useCallback(async () => {
    const host = config.current.client;
    if (live.current !== "off" || !host) return;
    setError(null);
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    callRef.current = id;
    heardReports.current = reportsBefore(known.current);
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
    echoGate.current = createEchoGate();
    response().prepare(config.current.voices.language);
    void playCallChime("start");
    listen();
  }, [end, fail, listen, microphone, move, response]);

  const toggleMute = useCallback(() => {
    tracker.current.reset();
    request.current.clear();
    level.current = 0;
    endConfirm(confirming, playback.current);
    mute.toggle({ speaking: resumeSpeaking, waiting: resumeWaiting });
  }, [mute, resumeSpeaking, resumeWaiting]);

  /** Cuts the reply or the thinking short and listens: a tap on the mascot. */
  const interrupt = useCallback(() => {
    if (live.current !== "speaking" && live.current !== "thinking" && !playback.current?.paused) return;
    response().abandon(known.current);
    request.current.clear();
    stopSpeaking();
    level.current = 0;
    listen();
  }, [listen, response, stopSpeaking]);

  useEffect(
    () => () => {
      live.current = "off";
      request.current.clear();
      playback.current?.stop();
      void mic.current?.close();
      void silero.current?.release();
    },
    [mic],
  );

  const setup = useCallUpkeep(phase, client, microphone, fail, end);

  return { phase, muted: mute.muted, callId, error, level, setup, start, end, toggleMute, interrupt, mention };
}

/** Brings `idea` up once the call is quiet, and no more than one idea in a call. */
function useIdeaMention({ phase, callId, mention }: Pick<ReturnType<typeof useOrchestratorCall>, "phase" | "callId" | "mention">, idea: SpokenIdea | null) {
  const mentionedIn = useRef<string | null>(null);
  const ideaId = idea?.id;
  const line = idea?.line;
  useEffect(() => {
    if (phase !== "listening" || !callId || !line || !ideaId || mentionedIn.current === callId) return;
    return mentionWhenQuiet(() => {
      const outcome = mention({ id: ideaId, line });
      if (outcome === "said") mentionedIn.current = callId;
      return outcome;
    });
  }, [phase, callId, ideaId, line, mention]);
}

/**
 * The call for the Orchestrator conversation, with the voice, speed and language from its settings: through an OpenAI
 * Realtime model when Realtime voice is on, else (and whenever that can't start) the phone's own call.
 */
export function useConversationCall(
  client: Client | null,
  messages: readonly OrchestratorMessage[],
  store: {
    send: (text: string, options: { call: string; holdMs?: number; idea?: string }) => Promise<unknown>;
    act: (method: string, args: unknown[]) => Promise<unknown>;
  },
  settings: OrchestratorSettings,
  hints: { projects: readonly string[]; tasks: readonly string[] },
  waiting: number,
) {
  const { callVoices, callSpeed, callLanguage, name } = settings;
  const voices = useMemo(() => ({ ...callVoices, speed: callSpeed, language: callLanguage }), [callVoices, callSpeed, callLanguage]);
  const { projects, tasks } = hints;
  const terms = useMemo(() => callTerms({ name, projects, tasks }), [name, projects, tasks]);
  const stop = useCallback((messageId: string) => store.act("orchestrator:message:stop", [messageId]), [store]);
  const local = useOrchestratorCall(
    client,
    messages,
    (text, id, { holdMs, idea }) => store.send(text, { call: id, ...(holdMs && { holdMs }), ...(idea && { idea }) }),
    voices,
    terms,
    stop,
  );
  const remote = useRealtimeCall(client, messages);
  const realtime = settings.realtimeVoice;
  const request = useRef(0);
  const { start: startLocal, phase: localPhase } = local;
  const { start: startRemote, phase: remotePhase } = remote;
  const idle = localPhase === "off" && remotePhase === "off";
  const start = useCallback(async () => {
    if (!idle) return;
    const mine = ++request.current;
    if (realtime && (await startRemote())) return;
    if (request.current === mine) await startLocal();
  }, [idle, realtime, startLocal, startRemote]);
  const error = [local.error, remote.error].filter((entry) => entry !== null).sort((a, b) => b.at - a.at)[0] ?? null;
  const current = remotePhase !== "off" ? remote : local;
  useIdeaMention(current, ideaToBringUp(messages, settings, waiting));
  const { end: endCurrent } = current;
  const end = useCallback(() => {
    request.current += 1;
    endCurrent();
  }, [endCurrent]);
  useEffect(
    () => () => {
      request.current += 1;
    },
    [],
  );
  return useMemo(() => ({ ...current, start, end, error }), [current, start, end, error]);
}
