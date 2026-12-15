export interface RealtimeCallBridge {
  /** Starts a realtime voice call: the host answers this WebRTC offer with the OpenAI key it keeps. */
  startRealtimeCall: (options: { sdp: string }) => Promise<{ model: string; sdp: string }>;
  /** Runs a tool a realtime call's model called (read_board, handoff) on the host. */
  runRealtimeTool: (call: string, name: string, args: Record<string, unknown>) => Promise<{ output: string; messageId?: string | null }>;
  /** Keeps a turn a realtime call answered itself in Angelo's conversation. */
  recordRealtimeTurn: (call: string, heard: string, said: string) => Promise<void>;
}
