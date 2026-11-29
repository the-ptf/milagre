import assert from "node:assert/strict";
import { test } from "node:test";
import { messageActionProps } from "./message-action-props.ts";

test("the same handlers give the same props, so a memoized reply skips its chunks while streaming", () => {
  const open = () => {};
  const show = () => {};
  assert.equal(messageActionProps(open, undefined, show), messageActionProps(open, undefined, show));
  assert.notEqual(
    messageActionProps(open, undefined, show),
    messageActionProps(open, () => {}, show),
  );
  assert.deepEqual(
    messageActionProps(open, undefined, show).accessibilityActions?.map((action) => action.name),
    ["longpress", "activate"],
  );
  assert.deepEqual(messageActionProps(), {});
});

test("each action calls its handler", () => {
  const calls: string[] = [];
  const props = messageActionProps(
    () => calls.push("open"),
    () => calls.push("edit"),
    () => calls.push("show"),
  );
  for (const actionName of ["edit", "activate", "longpress"]) props.onAccessibilityAction?.({ nativeEvent: { actionName } } as never);
  assert.deepEqual(calls, ["edit", "show", "open"]);
});
