import { ApiIcon, Clock01Icon, Comment01Icon, Flag02Icon, MagicWand01Icon, Pulse01Icon, Tag01Icon, UserCheck01Icon } from "@hugeicons/core-free-icons";
import type { Routine } from "@milagre/shared/model";
import { isHeartbeat } from "../../lib/routines";

export function routineIcon(routine: Routine): typeof Pulse01Icon {
  if (isHeartbeat(routine)) return Pulse01Icon;
  const { trigger } = routine;
  if (trigger.kind === "webhook") return ApiIcon;
  if (trigger.kind === "schedule") return Clock01Icon;
  if (trigger.kind === "skill") return MagicWand01Icon;
  if (trigger.kind !== "linear") return Tag01Icon;
  switch (trigger.event) {
    case "assigned":
      return UserCheck01Icon;
    case "state":
      return Flag02Icon;
    case "comment":
      return Comment01Icon;
    default:
      return Tag01Icon;
  }
}
