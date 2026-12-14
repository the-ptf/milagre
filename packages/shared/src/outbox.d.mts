import type { AgentSession, ChatSendRequest, WorktreeRequest } from "./model.ts";
export type OutboxAttachment = { name: string; base64?: string; path?: string; imageId?: string };
export type OutboxInput = {
  id: string;
  computerId: string;
  computerName: string;
  owner: string;
  conversation: string;
  taskId?: string;
  request: ChatSendRequest;
  link?: { linkId: string; operationId: string };
  createWorktree?: WorktreeRequest;
  attachments: OutboxAttachment[];
};
export type OutboxItem = OutboxInput & {
  redirected?: boolean;
  status: "queued" | "sending" | "sent" | "failed";
  phase: "ready" | "creating" | "dispatching" | "done";
  createdAt: number;
  sentAt?: number;
  sessionId?: number;
  error: string;
};
export type OutboxData = { version: 1; revision: number; items: OutboxItem[] };
export type OutboxSnapshot = { loaded: boolean; items: OutboxItem[]; error: string };
export type OutboxStorage = { read(): Promise<OutboxData | null>; write(data: OutboxData, previousRevision: number): Promise<void> };
export type RecoveryTarget = { sessionId: number; worktreeId: number };
export function queuedChat(
  computerId: string,
  owner: string,
  chat: AgentSession | null | undefined,
  id: string,
  sessionId?: number | null,
): Pick<OutboxInput, "owner" | "computerId" | "conversation" | "taskId">;
export function taskRecoveryTarget(item: OutboxItem, computerId: string, owner: string, chat: AgentSession | null | undefined): RecoveryTarget | undefined;
export function canCancelOutbox(item: OutboxItem): boolean;
export function unsentOutboxItem(send: {
  computerId: string;
  computerName?: string | null;
  chat?: AgentSession | null;
  request: ChatSendRequest & { clientMessageId: string };
  link?: OutboxInput["link"];
}): OutboxInput;
export function createOutbox(options: {
  storage: OutboxStorage;
  isTaskChat?(item: OutboxItem, sessionId: number, taskId: string): Promise<boolean>;
  available(item: OutboxItem): boolean;
  deliver(
    item: OutboxItem,
    update: (patch: Partial<OutboxItem>) => Promise<OutboxItem>,
    checkTask: () => Promise<void>,
  ): Promise<{ sessionId: number; worktreeId?: number }>;
  now?: () => number;
}): {
  ready: Promise<void>;
  getSnapshot(): OutboxSnapshot;
  subscribe(listener: () => void): () => void;
  enqueue(item: OutboxInput): Promise<OutboxItem>;
  /** Queues a live send the computer never received, once its retries are spent; false leaves it to the caller. */
  queueUnsent(error: unknown, item: OutboxInput | null): Promise<boolean>;
  remove(id: string): Promise<void>;
  retry(id: string): Promise<void>;
  recover(id: string, target: RecoveryTarget): Promise<void>;
  retryStorage(): Promise<void>;
  flush(): Promise<void>;
};
