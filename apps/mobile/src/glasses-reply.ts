type Message = { id: string; role: string; text: string; kind?: string | null; call?: string | null; answers?: string | null };

type Timers = { set: (run: () => void, ms: number) => unknown; clear: (timer: unknown) => void };

const temporary = (id: string) => id.startsWith("sending-");

export function glassesAnswer(messages: readonly Message[], call: string, before: ReadonlySet<string>): string | null {
  const said = messages.findLast((message) => message.role === "user" && message.call === call && !before.has(message.id) && !temporary(message.id));
  if (!said) return null;
  const reply = messages.find((message) => message.answers === said.id && (message.role === "bot" || message.kind === "failed") && message.text.trim());
  return reply?.text.trim() ?? null;
}

const realTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

export function createGlassesReplies(timers: Timers = realTimers) {
  let messages: readonly Message[] = [];
  const checks = new Set<() => void>();
  return {
    update(next: readonly Message[]) {
      messages = next;
      for (const check of checks) check();
    },
    known: () => new Set(messages.map((message) => message.id)),
    wait(call: string, before: ReadonlySet<string>, timeoutMs: number) {
      return new Promise<string | null>((resolve) => {
        const settle = (text: string | null) => {
          checks.delete(check);
          timers.clear(timer);
          resolve(text);
        };
        const check = () => {
          const text = glassesAnswer(messages, call, before);
          if (text) settle(text);
        };
        const timer = timers.set(() => settle(null), timeoutMs);
        checks.add(check);
        check();
      });
    },
  };
}

export type GlassesReplies = ReturnType<typeof createGlassesReplies>;
