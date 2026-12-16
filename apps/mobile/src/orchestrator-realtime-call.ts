import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import {
  REALTIME_RATE,
  createRealtimeCall,
  lateAnswers,
  pcmBase64,
  resample,
  type RealtimeCall,
  type RealtimePhase,
  type RealtimeToolResult,
} from "@milagre/shared/realtime-voice";
import type { SpokenIdea } from "@milagre/shared/idea-mentions";
import { FRAME, createEchoGate, createLoudnessSpeech, micWatchdog, waveLevel } from "@milagre/shared/voice-turns";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import type { Client } from "./client";
import type { CallPhase } from "./orchestrator-call";
import { openCallMic, playCallChime, type CallMic } from "./orchestrator-call-audio";
import { createPcmPlayer, type PcmPlayer } from "./orchestrator-realtime-audio";
import { askForMicrophone } from "./voice-recorder";

const MIC_RATE = 16_000;
const CONNECT_MS = 12_000;
/** Microphone frames sent to OpenAI together, about 100 ms. */
const FRAMES_PER_SEND = 3;

type Started = { clientSecret: string; url: string };
type Sender = ReturnType<typeof micSender>;
type Line = { socket: WebSocket; call: RealtimeCall; player: PcmPlayer; sender: Sender; mic: CallMic | null };

/** React Native's WebSocket takes headers, which Node's typing (also loaded here) doesn't know. */
type HeaderSocket = new (url: string, protocols: null, options: { headers: Record<string, string> }) => WebSocket;

function connect(started: Started) {
  const socket = new (WebSocket as unknown as HeaderSocket)(started.url, null, { headers: { Authorization: `Bearer ${started.clientSecret}` } });
  return new Promise<WebSocket>((resolve, reject) => {
    const timer = setTimeout(() => (socket.close(), reject(new Error("The realtime call didn't connect."))), CONNECT_MS);
    socket.addEventListener("open", () => (clearTimeout(timer), resolve(socket)));
    socket.addEventListener("error", () => (clearTimeout(timer), reject(new Error("The realtime call didn't connect."))));
  });
}

/** Turns 16 kHz microphone frames into `input_audio_buffer.append` events: echo of Angelo's voice goes as silence. */
function micSender(send: (audio: string) => void) {
  const gate = createEchoGate();
  const loudness = createLoudnessSpeech();
  let frames: Float32Array[] = [];
  return {
    feed(frame: Float32Array, reference: number | null) {
      const { power } = loudness(frame);
      const echo = reference !== null && !gate(power, reference);
      frames.push(echo ? new Float32Array(frame.length) : frame);
      if (frames.length >= FRAMES_PER_SEND) {
        const joined = new Float32Array(frames.length * FRAME);
        frames.forEach((part, index) => joined.set(part, index * FRAME));
        frames = [];
        send(pcmBase64(resample(joined, MIC_RATE, REALTIME_RATE)));
      }
      return power;
    },
    clear() {
      frames = [];
    },
  };
}

/** `keepSession` leaves the audio session to a newer call that already owns it. */
function hangUp(line: Line | null, after: Promise<unknown> = Promise.resolve(), keepSession = false) {
  if (!line) return Promise.resolve();
  line.call.close();
  line.player.stop();
  line.socket.close();
  return after.then(() => line.mic?.close({ keepSession }));
}

/**
 * A spoken conversation with Angelo through an OpenAI Realtime model: the phone streams its microphone to OpenAI over a
 * WebSocket opened with a short-lived secret the computer mints, and plays the voice that comes back. The computer runs
 * the model's tools and keeps the API key. Same shape as `useOrchestratorCall`, which takes over when this can't start.
 */
export function useRealtimeCall(client: Client | null, messages: readonly OrchestratorMessage[]) {
  const [corePhase, setCorePhase] = useState<CallPhase>("off");
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<{ text: string; at: number; checkChat: boolean } | null>(null);
  const [callId, setCallId] = useState<string | null>(null);
  const level = useRef(0);
  const line = useRef<Line | null>(null);
  const live = useRef<CallPhase>("off");
  const attempt = useRef(0);
  const micOff = useRef(false);
  const handoffs = useRef(new Set<string>());
  const said = useRef(new Set<string>());
  const closing = useRef<Promise<unknown>>(Promise.resolve());
  const watchdog = useMemo(() => micWatchdog(), []);
  const fail = useCallback((text: string) => setError({ text, at: Date.now(), checkChat: false }), []);

  const move = useCallback((next: CallPhase) => {
    live.current = next;
    setCorePhase(next);
  }, []);

  const end = useCallback(() => {
    attempt.current += 1;
    const current = line.current;
    line.current = null;
    const chime = current && live.current !== "setup" ? playCallChime("end").catch(() => {}) : Promise.resolve();
    closing.current = hangUp(current, chime);
    move("off");
    setCallId(null);
    micOff.current = false;
    setMuted(false);
    level.current = 0;
  }, [move]);

  const openMic = useCallback(
    ({ sender, player }: Pick<Line, "sender" | "player">) =>
      openCallMic((frame) => {
        watchdog.frame();
        if (live.current === "off" || live.current === "setup" || micOff.current) return;
        const power = sender.feed(frame, player.playing() ? player.reference() : null);
        if (live.current === "listening") level.current = waveLevel(power);
      }),
    [watchdog],
  );

  /** Starts the call; false when it couldn't, so the caller can fall back to today's voice. */
  const start = useCallback(async () => {
    if (live.current !== "off") return true;
    if (!client) return false;
    const mine = ++attempt.current;
    const settingUp = () => attempt.current === mine;
    setError(null);
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    handoffs.current = new Set();
    said.current = new Set();
    setCallId(id);
    move("setup");
    let opened: WebSocket | null = null;
    let current: Line | null = null;
    try {
      await closing.current;
      if (!(await askForMicrophone()).granted) throw new Error("Allow the microphone to talk to Angelo.");
      const started = await client.call<Started>("orchestrator:realtime:start", [{}]);
      if (!settingUp()) throw new Error("hung up");
      const socket = await connect(started);
      opened = socket;
      if (!settingUp()) throw new Error("hung up");
      const send = (event: Record<string, unknown>) => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify(event));
      const player = createPcmPlayer({ level, onIdle: () => current?.call.played(), onLost: () => current?.call.lost() });
      const call = createRealtimeCall({
        send,
        phase: (next: RealtimePhase) => move(next),
        audio: (base64, itemId) => player.add(base64, itemId),
        interrupted: () => player.stop(),
        tool: async (name, args) => {
          const result = await client.call<RealtimeToolResult>("orchestrator:realtime:tool", [id, name, args]);
          if (result.messageId && attempt.current === mine) handoffs.current.add(result.messageId);
          return result;
        },
        turn: (heard, spoken) => void client.call("orchestrator:realtime:turn", [id, heard, spoken]).catch(() => {}),
        fail,
      });
      const sender = micSender((audio) => send({ type: "input_audio_buffer.append", audio }));
      current = { socket, call, player, sender, mic: null };
      socket.addEventListener("message", (event: MessageEvent<string>) => {
        try {
          call.receive(JSON.parse(event.data) as { type: string });
        } catch {}
      });
      current.mic = await openMic(current);
      if (!settingUp()) throw new Error("hung up");
      if (socket.readyState !== WebSocket.OPEN) throw new Error("The realtime call dropped.");
      socket.addEventListener("close", () => {
        if (line.current?.socket !== socket) return;
        fail("The realtime call dropped.");
        end();
      });
      line.current = current;
      void client.call("orchestrator:call:warm", [{ routerOnly: true }]).catch(() => {});
      void playCallChime("start");
      move("listening");
      return true;
    } catch (cause) {
      if (!current) opened?.close();
      const replaced = !settingUp() && live.current !== "off";
      closing.current = hangUp(current, Promise.resolve(), replaced);
      if (settingUp()) {
        fail(`Realtime voice couldn't start: ${cause instanceof Error ? cause.message : String(cause)}`);
        move("off");
        setCallId(null);
      }
      return false;
    }
  }, [client, end, fail, move, openMic]);

  const toggleMute = useCallback(() => {
    const current = line.current;
    if (!current) return;
    micOff.current = !micOff.current;
    if (micOff.current) current.socket.send(JSON.stringify({ type: "input_audio_buffer.clear" }));
    level.current = 0;
    setMuted(micOff.current);
  }, []);

  /** Cuts Angelo short and listens: a tap on the mascot. */
  const interrupt = useCallback(() => line.current?.call.interrupt(), []);
  const mention = useCallback((idea: SpokenIdea) => line.current?.call.mention(idea) ?? null, []);

  const running = corePhase !== "off" && corePhase !== "setup";
  useEffect(() => {
    if (!running) return;
    void activateKeepAwakeAsync("orchestrator-realtime-call").catch(() => {});
    return () => void deactivateKeepAwake("orchestrator-realtime-call").catch(() => {});
  }, [running]);
  useEffect(() => {
    if (!running) return;
    const reopen = () => {
      const current = line.current;
      if (!current) return;
      const stale = current.mic;
      current.mic = null;
      current.sender.clear();
      void (stale?.close({ keepSession: true }) ?? Promise.resolve())
        .then(() => openMic(current))
        .then((opened) => (line.current === current ? (current.mic = opened) : void opened.close({ keepSession: true })))
        .catch(() => {});
    };
    const dead = () => {
      fail("The microphone stopped. Call again to keep talking.");
      end();
    };
    return watchdog.watch(reopen, dead);
  }, [running, watchdog, openMic, fail, end]);

  useEffect(() => {
    const current = line.current;
    if (!current) return;
    for (const text of lateAnswers(messages, handoffs.current, said.current)) current.call.announce(text);
  }, [messages]);

  useEffect(
    () => () => {
      attempt.current += 1;
      void hangUp(line.current);
      line.current = null;
    },
    [],
  );

  const phase: CallPhase = muted && corePhase === "listening" ? "muted" : corePhase;
  return useMemo(
    () => ({ phase, muted, callId, setup: null as number | null, error, level, start, end, toggleMute, interrupt, mention }),
    [phase, muted, callId, error, start, end, toggleMute, interrupt, mention],
  );
}
