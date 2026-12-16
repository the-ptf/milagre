import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import { ipcErrorMessage } from "@milagre/shared/result";
import { createRealtimeCall, lateAnswers, type RealtimeCall, type RealtimePhase } from "@milagre/shared/realtime-voice";
import type { SpokenIdea } from "@milagre/shared/idea-mentions";
import { waveLevel } from "@milagre/shared/voice-turns";
import { callChime } from "./call-chime";
import type { CallPhase } from "./useVoiceCall";

const CONNECT_MS = 12_000;

type Line = { pc: RTCPeerConnection; channel: RTCDataChannel; mic: MediaStream; out: HTMLAudioElement; audio: AudioContext; call: RealtimeCall };

/** The loudness of whoever talks, for the waveform: the microphone while listening, Angelo's voice while it speaks. */
function meter(audio: AudioContext, stream: MediaStream) {
  const analyser = audio.createAnalyser();
  analyser.fftSize = 512;
  audio.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  return () => {
    analyser.getFloatTimeDomainData(samples);
    return waveLevel(Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length));
  };
}

function hangUp(line: Line | null) {
  if (!line) return;
  line.call.close();
  line.channel.close();
  line.pc.close();
  for (const track of line.mic.getTracks()) track.stop();
  line.out.srcObject = null;
  void line.audio.close().catch(() => {});
}

/** Resolves once the data channel opens, or fails after `CONNECT_MS`. */
function opened(channel: RTCDataChannel) {
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("The realtime call didn't connect.")), CONNECT_MS);
    channel.addEventListener("open", () => (window.clearTimeout(timer), resolve()), { once: true });
  });
}

/**
 * A spoken conversation with Angelo through an OpenAI Realtime model over WebRTC: the browser carries the microphone and
 * the voice, the host answers the offer with the key it keeps and runs the model's tools. Same shape as `useVoiceCall`,
 * which takes over when this one can't start.
 */
export function useRealtimeCall(messages: readonly OrchestratorMessage[]) {
  const [corePhase, setCorePhase] = useState<CallPhase>("off");
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<{ text: string; at: number; checkChat: boolean } | null>(null);
  const [callId, setCallId] = useState<string | null>(null);
  const level = useRef(0);
  const line = useRef<Line | null>(null);
  const live = useRef<CallPhase>("off");
  const attempt = useRef(0);
  const handoffs = useRef(new Set<string>());
  const said = useRef(new Set<string>());
  const fail = useCallback((text: string) => setError({ text, at: Date.now(), checkChat: false }), []);

  const move = useCallback((next: CallPhase) => {
    live.current = next;
    setCorePhase(next);
  }, []);

  const end = useCallback(() => {
    attempt.current += 1;
    const current = line.current;
    line.current = null;
    if (current && live.current !== "setup") callChime("end");
    hangUp(current);
    move("off");
    setCallId(null);
    setMuted(false);
    level.current = 0;
  }, [move]);

  /** Starts the call; false when it couldn't, so the caller can fall back to today's voice. */
  const start = useCallback(async () => {
    if (live.current !== "off") return true;
    const mine = ++attempt.current;
    const settingUp = () => attempt.current === mine;
    setError(null);
    const id = crypto.randomUUID();
    handoffs.current = new Set();
    said.current = new Set();
    setCallId(id);
    move("setup");
    let mic: MediaStream | null = null;
    let pc: RTCPeerConnection | null = null;
    let audio: AudioContext | null = null;
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      pc = new RTCPeerConnection();
      for (const track of mic.getAudioTracks()) pc.addTrack(track, mic);
      const out = new Audio();
      out.autoplay = true;
      audio = new AudioContext();
      const hearing = meter(audio, mic);
      let speaking: (() => number) | null = null;
      const context = audio;
      pc.addEventListener("track", (event) => {
        out.srcObject = event.streams[0] ?? new MediaStream([event.track]);
        speaking = meter(context, out.srcObject);
      });
      const channel = pc.createDataChannel("oai-events");
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const answer = await window.milagre.startRealtimeCall({ sdp: offer.sdp ?? "" });
      if (!settingUp()) throw new Error("hung up");
      await pc.setRemoteDescription({ type: "answer", sdp: answer.sdp });
      await opened(channel);
      if (!settingUp() || channel.readyState !== "open") throw new Error("hung up");
      const call = createRealtimeCall({
        send: (event) => channel.readyState === "open" && channel.send(JSON.stringify(event)),
        phase: (next: RealtimePhase) => move(next),
        interrupted: () => null,
        tool: async (name, args) => {
          const result = await window.milagre.runRealtimeTool(id, name, args);
          if (result.messageId && attempt.current === mine) handoffs.current.add(result.messageId);
          return result;
        },
        turn: (heard, spoken) => void window.milagre.recordRealtimeTurn(id, heard, spoken).catch(() => {}),
        fail,
      });
      channel.addEventListener("message", (event: MessageEvent<string>) => {
        try {
          call.receive(JSON.parse(event.data) as { type: string });
        } catch {}
      });
      const connection = pc;
      connection.addEventListener("connectionstatechange", () => {
        if (line.current?.pc !== connection || !["failed", "closed"].includes(connection.connectionState)) return;
        fail("The realtime call dropped.");
        end();
      });
      line.current = { pc, channel, mic, out, audio, call };
      const meterTimer = window.setInterval(() => {
        if (line.current?.call !== call) return window.clearInterval(meterTimer);
        const now = live.current;
        level.current = now === "speaking" ? (speaking?.() ?? 0) : now === "listening" ? hearing() : 0;
      }, 60);
      void window.milagre.warmOrchestratorCall({ routerOnly: true }).catch(() => {});
      callChime("start");
      move("listening");
      return true;
    } catch (cause) {
      for (const track of mic?.getTracks() ?? []) track.stop();
      pc?.close();
      void audio?.close().catch(() => {});
      if (settingUp()) {
        fail(`Realtime voice couldn't start: ${ipcErrorMessage(cause)}`);
        move("off");
        setCallId(null);
      }
      return false;
    }
  }, [end, fail, move]);

  const toggleMute = useCallback(() => {
    const current = line.current;
    if (!current) return;
    const off = current.mic.getAudioTracks().some((track) => track.enabled);
    for (const track of current.mic.getAudioTracks()) track.enabled = !off;
    level.current = 0;
    setMuted(off);
  }, []);

  /** Cuts Angelo short and listens: Space or a click on the mascot. */
  const interrupt = useCallback(() => line.current?.call.interrupt(), []);
  const mention = useCallback((idea: SpokenIdea) => line.current?.call.mention(idea) ?? null, []);

  useEffect(() => {
    const current = line.current;
    if (!current) return;
    for (const text of lateAnswers(messages, handoffs.current, said.current)) current.call.announce(text);
  }, [messages]);

  useEffect(
    () => () => {
      attempt.current += 1;
      hangUp(line.current);
      line.current = null;
    },
    [],
  );

  const phase: CallPhase = muted && corePhase === "listening" ? "muted" : corePhase;
  return useMemo(
    () => ({ phase, muted, callId, setup: null, error, level, start, end, toggleMute, interrupt, mention }),
    [phase, muted, callId, error, start, end, toggleMute, interrupt, mention],
  );
}
