import type { QueuedMessage } from "./model.ts";

/** The line above a chat's queued messages: when they go. */
export function queueStatus(options: { count: number; held: boolean; running: boolean }): string;
export type MessageDelivery = "queue" | "now";
export type FollowUps = "now" | "queue";
type FollowUpOption = { value: FollowUps; label: string; description: string };
export const FOLLOW_UP_OPTIONS: readonly [FollowUpOption, FollowUpOption];
type SteeringSession = { orchestrator?: { taskId: string } | null } | null | undefined;
/** Angelo's own Chats (its assistant and its Project runners) steer every message, whatever the Follow-ups setting says. */
export function alwaysSteers(session: SteeringSession): boolean;
export function followUpDelivery(followUps: FollowUps | undefined, steers?: boolean): MessageDelivery | undefined;
/** A composer's follow-up while a turn runs: the delivery it asks for, and whether the message waits for the turn instead of steering it. */
export function followUpSend(
  followUps: FollowUps | undefined,
  options: { steers?: boolean; compacting?: boolean; provider: string | undefined },
): { delivery: MessageDelivery | undefined; queuesFollowUp: boolean };
/** "1 image, 2 files" beside a queued message, or nothing. */
export function attachmentNote(item: Pick<QueuedMessage, "images" | "files">): string;
