import { claimIdea, type SpokenIdea } from "./idea-mentions.ts";
import type { OrchestratorMessage } from "./orchestrator.mjs";

/** OpenAI Realtime takes and gives 16-bit mono PCM at this rate over a WebSocket. */
export const REALTIME_RATE = 24_000;

export type RealtimePhase = "listening" | "thinking" | "speaking";

/** What a call's host answers for a tool the model called: the output it reads back, and the message a handoff saved. */
export type RealtimeToolResult = { output: string; messageId?: string | null };

type ServerEvent = { type: string; [key: string]: unknown };

export type RealtimeHandlers = {
  /** Sends one client event to OpenAI, over the data channel or the WebSocket. */
  send: (event: Record<string, unknown>) => void;
  phase: (phase: RealtimePhase) => void;
  /** A piece of the reply's audio, base64 PCM at REALTIME_RATE (WebSocket only; WebRTC plays it itself). */
  audio?: (base64: string, itemId: string) => void;
  /**
   * The caller talked over the reply: stop playing it. A WebSocket transport returns how much of which item it
   * played, so OpenAI drops the rest from what the model thinks it said; WebRTC returns nothing.
   */
  interrupted: () => { itemId: string; playedMs: number } | null;
  /** Runs a tool on the host, which knows the board and Angelo's conversation. */
  tool: (name: string, args: Record<string, unknown>) => Promise<RealtimeToolResult>;
  /** A turn the model answered itself, for Angelo's conversation. */
  turn: (heard: string, said: string) => void;
  fail: (text: string) => void;
};

/** Errors OpenAI sends for a race the call already handles, such as cancelling a reply that just ended. */
const HARMLESS = new Set(["response_cancel_not_active", "conversation_already_has_active_response"]);

type Response = { userItem: string | null; said: string; calls: Promise<void>[]; handedOff: boolean };

/**
 * One realtime call's side of the conversation, the same on desktop (WebRTC) and phone (WebSocket): it reads OpenAI's
 * server events, moves the call between listening, thinking and speaking, runs the tools the model calls on the host
 * and answers them, and hands each finished turn to Angelo's conversation.
 */
export function createRealtimeCall(handlers: RealtimeHandlers) {
  const heard = new Map<string, string>();
  const unrecorded = new Map<string, string>();
  const done = new Set<string>();
  const announcements: string[] = [];
  let lastUserItem: string | null = null;
  /** Whom the next response answers when the call asked for it itself: null for an announcement, the turn after a tool. */
  let next: { userItem: string | null } | null = null;
  let response: Response | null = null;
  let tools = 0;
  let playing = false;
  let phase: RealtimePhase = "listening";
  let closed = false;
  let callerSpeaking = false;
  let answeredOnce = false;

  const move = (next: RealtimePhase) => {
    if (closed || next === phase) return;
    phase = next;
    handlers.phase(next);
  };

  const record = (itemId: string) => {
    const said = unrecorded.get(itemId);
    const words = heard.get(itemId);
    if (said === undefined || words === undefined || done.has(itemId)) return;
    unrecorded.delete(itemId);
    done.add(itemId);
    if (words.trim() && said.trim()) handlers.turn(words.trim(), said.trim());
  };

  const respond = (userItem: string | null) => {
    next = { userItem };
    handlers.send({ type: "response.create" });
  };

  const announceNext = () => {
    const text = announcements.shift();
    if (!text) return;
    handlers.send({
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "system",
        content: [{ type: "input_text", text }],
      },
    });
    respond(null);
  };

  const idle = () => {
    if (response || playing || tools) return;
    move("listening");
    announceNext();
  };

  function runTool(item: Record<string, unknown>, owner: Response) {
    const name = String(item.name ?? "");
    const callId = String(item.call_id ?? "");
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(String(item.arguments ?? "{}")) as Record<string, unknown>;
    } catch {}
    if (name === "handoff") owner.handedOff = true;
    const ran = handlers
      .tool(name, args)
      .catch((cause: unknown) => ({ output: `It failed: ${cause instanceof Error ? cause.message : String(cause)}`, messageId: null }))
      .then((result) => {
        if (closed) return;
        handlers.send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: callId, output: result.output } });
      });
    owner.calls.push(ran);
  }

  function finish(ended: Response) {
    response = null;
    if (ended.userItem && ended.handedOff) done.add(ended.userItem);
    if (ended.calls.length) {
      tools += 1;
      if (!playing) move("thinking");
      void Promise.all(ended.calls).then(() => {
        tools -= 1;
        if (!closed) respond(ended.userItem);
      });
      return;
    }
    if (ended.userItem) {
      answeredOnce = true;
      unrecorded.set(ended.userItem, `${unrecorded.get(ended.userItem) ?? ""} ${ended.said}`.trim());
      record(ended.userItem);
    }
    idle();
  }

  /** Stops the reply where the caller heard it; OpenAI already cancelled it when its own turn detection heard them. */
  function stopReply(cancel: boolean) {
    const played = handlers.interrupted();
    playing = false;
    if (cancel) handlers.send({ type: "response.cancel" });
    if (played) handlers.send({ type: "conversation.item.truncate", item_id: played.itemId, content_index: 0, audio_end_ms: Math.round(played.playedMs) });
    else if (cancel) handlers.send({ type: "output_audio_buffer.clear" });
  }

  function receive(event: ServerEvent) {
    if (closed) return;
    switch (event.type) {
      case "input_audio_buffer.speech_started":
        callerSpeaking = true;
        if (playing || phase === "speaking") stopReply(false);
        return move("listening");
      case "input_audio_buffer.speech_stopped":
        callerSpeaking = false;
        return move("thinking");
      case "input_audio_buffer.committed":
        lastUserItem = typeof event.item_id === "string" ? event.item_id : lastUserItem;
        return;
      case "conversation.item.input_audio_transcription.completed":
      case "conversation.item.input_audio_transcription.failed": {
        const itemId = String(event.item_id ?? "");
        heard.set(itemId, typeof event.transcript === "string" ? event.transcript : "");
        return record(itemId);
      }
      case "response.created":
        response = { userItem: next ? next.userItem : lastUserItem, said: "", calls: [], handedOff: false };
        next = null;
        return;
      case "response.output_audio.delta":
        playing = true;
        handlers.audio?.(String(event.delta ?? ""), String(event.item_id ?? ""));
        return move("speaking");
      case "output_audio_buffer.started":
        playing = true;
        return move("speaking");
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared":
        playing = false;
        return idle();
      case "response.output_audio_transcript.done":
        if (response) response.said = `${response.said} ${String(event.transcript ?? "")}`.trim();
        return;
      case "response.output_item.done": {
        const item = event.item as Record<string, unknown> | undefined;
        if (item?.type === "function_call" && response) runTool(item, response);
        return;
      }
      case "response.done":
        if (response) finish(response);
        return;
      case "error": {
        const error = (event.error ?? {}) as { code?: string; message?: string };
        if (!HARMLESS.has(error.code ?? "")) handlers.fail(error.message ?? "The realtime voice stopped.");
        return;
      }
    }
  }

  return {
    receive,
    /** The transport finished playing what it had (WebSocket only). */
    played() {
      playing = false;
      idle();
    },
    /** Cuts the reply or the thinking short and listens: a tap on the mascot, or Space on desktop. */
    interrupt() {
      if (phase === "listening" && !playing) return;
      stopReply(true);
      move("listening");
    },
    /** Says a late answer from Angelo once the call is quiet: right away while listening, else after the reply. */
    announce(text: string) {
      announcements.push(`Angelo's answer to their earlier request just arrived in the chat: """${text}""" Tell them in a sentence or two.`);
      if (!response && !playing && !tools && phase === "listening") announceNext();
    },
    /** Asks about an idea of Angelo's once the caller had an answer and the call is quiet. */
    mention(idea: SpokenIdea): "said" | "busy" | null {
      if (closed || !answeredOnce || phase !== "listening") return null;
      if (callerSpeaking || response || playing || tools) return "busy";
      if (!claimIdea(idea.id)) return null;
      announcements.push(`Bring up this idea of yours (id ${idea.id}) and wait for their answer, which answer_idea takes: """${idea.line}"""`);
      announceNext();
      return "said";
    },
    close() {
      closed = true;
    },
  };
}

export type RealtimeCall = ReturnType<typeof createRealtimeCall>;

/**
 * Angelo's later answers to what a call handed off, for the call to say: bot text replies to a handoff's message after
 * the first one (the spoken promise itself), and a task that failed to start, leaving task briefs and task replies to
 * their cards.
 */
export function lateAnswers(messages: readonly OrchestratorMessage[], handoffs: ReadonlySet<string>, said: Set<string>) {
  const first = new Set<string>();
  const out: string[] = [];
  for (const message of messages) {
    if (!message.answers || !handoffs.has(message.answers)) continue;
    if (message.role === "event" && message.kind === "failed") {
      if (!said.has(message.id)) out.push(`The task couldn't start: ${message.text.trim() || "no reason given"}`);
      said.add(message.id);
      continue;
    }
    if (message.role !== "bot") continue;
    if (!first.has(message.answers)) {
      first.add(message.answers);
      said.add(message.id);
      continue;
    }
    if (said.has(message.id)) continue;
    said.add(message.id);
    if ((message.kind === "text" || message.kind === "answer") && !message.brief && !message.taskId && message.text.trim()) out.push(message.text.trim());
  }
  return out;
}

/** Linear resampling, enough for speech: the phone's microphone rate to Realtime's 24 kHz. */
export function resample(input: Float32Array, from: number, to: number) {
  if (from === to || !input.length) return input;
  const out = new Float32Array(Math.max(1, Math.round((input.length * to) / from)));
  const step = from / to;
  for (let index = 0; index < out.length; index += 1) {
    const at = index * step;
    const left = Math.floor(at);
    const right = Math.min(input.length - 1, left + 1);
    const mix = at - left;
    out[index] = (input[left] ?? 0) * (1 - mix) + (input[right] ?? 0) * mix;
  }
  return out;
}

/** Float samples as the base64 16-bit little-endian PCM `input_audio_buffer.append` takes. */
export function pcmBase64(samples: Float32Array) {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < samples.length; index += 1)
    view.setInt16(index * 2, Math.max(-32768, Math.min(32767, Math.round((samples[index] ?? 0) * 32767))), true);
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(binary);
}

/** A base64 PCM piece of the reply as bytes. */
export function pcmBytes(base64: string) {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}
