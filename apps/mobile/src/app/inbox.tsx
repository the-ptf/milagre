import { router } from "expo-router";
import { InboxSheet } from "../inbox";
import { PopoverFrame } from "../popover-frame";

export default function InboxScreen() {
  return (
    <PopoverFrame onDismiss={() => router.back()}>
      <InboxSheet />
    </PopoverFrame>
  );
}
