import type { AccessibilityActionEvent } from "react-native";

type ActionProps = ReturnType<typeof buildActionProps>;
const NO_ACTION = () => {};
const actionProps = new WeakMap<() => void, WeakMap<() => void, WeakMap<() => void, ActionProps>>>();

/** The same object for the same handlers, so a memoized Markdown given it skips a reply's every chunk on each render. */
export function messageActionProps(open?: () => void, onEdit?: () => void, showActions?: () => void): ActionProps {
  const byOpen = actionProps.get(open ?? NO_ACTION) ?? new WeakMap<() => void, WeakMap<() => void, ActionProps>>();
  actionProps.set(open ?? NO_ACTION, byOpen);
  const byEdit = byOpen.get(onEdit ?? NO_ACTION) ?? new WeakMap<() => void, ActionProps>();
  byOpen.set(onEdit ?? NO_ACTION, byEdit);
  let props = byEdit.get(showActions ?? NO_ACTION);
  if (!props) byEdit.set(showActions ?? NO_ACTION, (props = buildActionProps(open, onEdit, showActions)));
  return props;
}

function buildActionProps(open?: () => void, onEdit?: () => void, showActions?: () => void) {
  const actions = [
    ...(open ? [{ name: "longpress", label: "Select text" }] : []),
    ...(onEdit ? [{ name: "edit", label: "Edit message" }] : []),
    ...(showActions ? [{ name: "activate", label: "Show message actions" }] : []),
  ];
  if (!actions.length) return {};
  return {
    accessibilityActions: actions,
    onAccessibilityAction: (event?: AccessibilityActionEvent) => {
      const action = event?.nativeEvent.actionName;
      if (action === "edit") onEdit?.();
      else if (action === "activate") showActions?.();
      else open?.();
    },
  };
}
