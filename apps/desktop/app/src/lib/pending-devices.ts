import { formatPairingCode } from "@milagre/shared/relay-crypto";
import type { PendingDevice } from "../electron";
import { thisComputer } from "./shortcut-hints.ts";

const isPhone = (request: Pick<PendingDevice, "kind">) => request.kind === "phone";

export const allowQuestion = (request: Pick<PendingDevice, "name" | "kind">) =>
  isPhone(request)
    ? `${request.name ?? "A phone"} wants to pair with ${thisComputer}`
    : `${request.name ?? "A computer"} wants to drive ${thisComputer}'s chats`;

export const allowDetail = (request: Pick<PendingDevice, "kind" | "code">) => {
  const check = request.code ? `Allow it only if it shows ${formatPairingCode(request.code)}. ` : "";
  return isPhone(request)
    ? `${check}It can read and reply to ${thisComputer}'s chats. You can remove it any time in Settings › Phone & sharing.`
    : `${check}It can do anything this window can, except pair and remove devices. You can remove it any time in Settings › Phone & sharing.`;
};
