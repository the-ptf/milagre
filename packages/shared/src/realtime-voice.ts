import { claimIdea, releaseIdea, type SpokenIdea } from "./idea-mentions.ts";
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

const NOTHING_TO_CANCEL = "response_cancel_not_active";
/** Errors OpenAI sends for a race the call already handles, such as cancelling a reply that just ended. */
const HARMLESS = new Set([NOTHING_TO_CANCEL, "conversation_already_has_active_response"]);

/** An idea the call is asking about, until the whole question played: `sounded` once any of it did, `done` once the model finished it. */
type Question = { id: string; sounded: boolean; done: boolean };

/** What a response the call asked for answers: null for an announcement, the turn after a tool; and the idea it asks about. */
type Request = { userItem: string | null; question: Question | null };

type Response = Request & { said: string; calls: Promise<void>[]; handedOff: boolean };

const NOT_AN_ANSWER =
  "That doesn't answer an idea: only their first words after you brought it up do. The idea stays open in the chat and nothing started. Don't hand it off; ask what they'd like.";

/**
 * One realtime call's side of the conversation, the same on desktop (WebRTC) and phone (WebSocket): it reads OpenAI's
 * server events, moves the call between listening, thinking and speaking, runs the tools the model calls on the host
 * and answers them, and hands each finished turn to Angelo's conversation.
 */
export function createRealtimeCall(handlers: RealtimeHandlers) {
  const heard = new Map<string, string>();
  const unrecorded = new Map<string, string>();
  const done = new Set<string>();
  const announcements: { text: string; idea?: string }[] = [];
  let lastUserItem: string | null = null;
  /** The response the call asked OpenAI for and that hasn't started yet. */
  let next: Request | null = null;
  let question: Question | null = null;
  /** The idea whose question played to its end, and the caller's first turn after it: the only one that may answer it. */
  let asked: { id: string; turn: string | null } | null = null;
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

  /** The question was cut short or never came: no answer counts, and the idea can be brought up another time. */
  const dropQuestion = () => {
    if (question) releaseIdea(question.id);
    question = null;
  };

  const heardQuestion = () => {
    if (!question?.done || !question.sounded || playing) return;
    asked = { id: question.id, turn: null };
    question = null;
  };

  const respond = (userItem: string | null, about: Question | null = null) => {
    next = { userItem, question: about };
    handlers.send({ type: "response.create" });
  };

  const announceNext = () => {
    const announcement = announcements.shift();
    if (!announcement) return;
    asked = null;
    dropQuestion();
    question = announcement.idea ? { id: announcement.idea, sounded: false, done: false } : null;
    handlers.send({
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "system",
        content: [{ type: "input_text", text: announcement.text }],
      },
    });
    respond(null, question);
  };

  const idle = () => {
    if (response || next || playing || tools) return;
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
    const answers = asked !== null && asked.turn !== null && asked.turn === owner.userItem && asked.id === args.idea;
    const ran = (name === "answer_idea" && !answers ? Promise.resolve<RealtimeToolResult>({ output: NOT_AN_ANSWER }) : handlers.tool(name, args))
      .catch((cause: unknown) => ({ output: `It failed: ${cause instanceof Error ? cause.message : String(cause)}`, messageId: null }))
      .then((result) => {
        if (closed) return;
        handlers.send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: callId, output: result.output } });
      });
    owner.calls.push(ran);
  }

  function finish(ended: Response, status: unknown) {
    response = null;
    const about = ended.question === question ? question : null;
    if (about && status !== undefined && status !== "completed") dropQuestion();
    if (ended.userItem && ended.handedOff) done.add(ended.userItem);
    if (ended.calls.length) {
      tools += 1;
      if (!playing) move("thinking");
      void Promise.all(ended.calls).then(() => {
        tools -= 1;
        if (!closed) respond(ended.userItem, question && about === question ? question : null);
      });
      return;
    }
    if (about) about.done = true;
    heardQuestion();
    if (ended.userItem) {
      answeredOnce = true;
      unrecorded.set(ended.userItem, `${unrecorded.get(ended.userItem) ?? ""} ${ended.said}`.trim());
      record(ended.userItem);
    }
    idle();
  }

  /** Stops the reply where the caller heard it; OpenAI already cancelled it when its own turn detection heard them. */
  function stopReply(cancel: boolean) {
    dropQuestion();
    const played = handlers.interrupted();
    playing = false;
    if (cancel) handlers.send({ type: "response.cancel" });
    if (played) handlers.send({ type: "conversation.item.truncate", item_id: played.itemId, content_index: 0, audio_end_ms: Math.round(played.playedMs) });
    else if (cancel) handlers.send({ type: "output_audio_buffer.clear" });
  }

  const sounding = () => {
    playing = true;
    if (question && (question.done || response?.question === question)) question.sounded = true;
  };

  const quiet = () => {
    playing = false;
    heardQuestion();
    idle();
  };

  function receive(event: ServerEvent) {
    if (closed) return;
    switch (event.type) {
      case "input_audio_buffer.speech_started":
        callerSpeaking = true;
        dropQuestion();
        if (playing || phase === "speaking") stopReply(false);
        return move("listening");
      case "input_audio_buffer.speech_stopped":
        callerSpeaking = false;
        return move("thinking");
      case "input_audio_buffer.committed":
        lastUserItem = typeof event.item_id === "string" ? event.item_id : lastUserItem;
        if (asked) asked = asked.turn === null ? { ...asked, turn: lastUserItem } : null;
        return;
      case "conversation.item.input_audio_transcription.completed":
      case "conversation.item.input_audio_transcription.failed": {
        const itemId = String(event.item_id ?? "");
        heard.set(itemId, typeof event.transcript === "string" ? event.transcript : "");
        return record(itemId);
      }
      case "response.created":
        response = { ...(next ?? { userItem: lastUserItem, question: null }), said: "", calls: [], handedOff: false };
        next = null;
        return;
      case "response.output_audio.delta":
        sounding();
        handlers.audio?.(String(event.delta ?? ""), String(event.item_id ?? ""));
        return move("speaking");
      case "output_audio_buffer.started":
        sounding();
        return move("speaking");
      case "output_audio_buffer.cleared":
        dropQuestion();
        return quiet();
      case "output_audio_buffer.stopped":
        return quiet();
      case "response.output_audio_transcript.done":
        if (response) response.said = `${response.said} ${String(event.transcript ?? "")}`.trim();
        return;
      case "response.output_item.done": {
        const item = event.item as Record<string, unknown> | undefined;
        if (item?.type === "function_call" && response) runTool(item, response);
        return;
      }
      case "response.done":
        if (response) finish(response, (event.response as { status?: unknown } | undefined)?.status);
        return;
      case "error": {
        const error = (event.error ?? {}) as { code?: string; message?: string };
        if (next && error.code !== NOTHING_TO_CANCEL) {
          next = null;
          dropQuestion();
        }
        if (!HARMLESS.has(error.code ?? "")) handlers.fail(error.message ?? "The realtime voice stopped.");
        return;
      }
    }
  }

  return {
    receive,
    /** The transport finished playing what it had (WebSocket only). */
    played: quiet,
    /** The transport couldn't play part of the reply (WebSocket only): a question in it was not heard whole. */
    lost: dropQuestion,
    /** Cuts the reply or the thinking short and listens: a tap on the mascot, or Space on desktop. */
    interrupt() {
      if (phase === "listening" && !playing) return;
      stopReply(true);
      move("listening");
    },
    /** Says a late answer from Angelo once the call is quiet: right away while listening, else after the reply. */
    announce(text: string) {
      announcements.push({
        text: `Angelo's answer to their earlier request just arrived in the chat: """${text}""" Tell them in a sentence or two.`,
      });
      if (!response && !next && !playing && !tools && phase === "listening") announceNext();
    },
    /** Asks about an idea of Angelo's once the caller had an answer and the call is quiet. */
    mention(idea: SpokenIdea): "said" | "busy" | null {
      if (closed || !answeredOnce || phase !== "listening") return null;
      if (callerSpeaking || response || next || announcements.length || playing || tools) return "busy";
      if (!claimIdea(idea.id)) return null;
      announcements.push({
        idea: idea.id,
        text: `Bring up this idea of yours (id ${idea.id}) and wait for their answer, which answer_idea takes: """${idea.line}"""`,
      });
      announceNext();
      return "said";
    },
    close() {
      dropQuestion();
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
