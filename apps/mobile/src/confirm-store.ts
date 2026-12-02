type AlertButton = { text: string; style?: "default" | "cancel" | "destructive"; onPress?: () => void };
/** React Native's Alert.alert, passed in so the dialog can be tested. */
export type ShowAlert = (
  title: string,
  message: string | undefined,
  buttons: AlertButton[],
  options?: { cancelable?: boolean; onDismiss?: () => void },
) => void;

type Confirmation = { title: string; message?: string; buttons: AlertButton[]; choose: (index: number | null) => void };

let current: Confirmation | null = null;
let present: (() => void) | null = null;

export function setConfirmPresenter(open: () => void) {
  present = open;
}
export function currentConfirmation() {
  return current;
}

export const confirmSheet: ShowAlert = (title, message, buttons, options) => {
  current?.choose(null);
  let done = false;
  const entry: Confirmation = {
    title,
    message,
    buttons,
    choose(index) {
      if (done) return;
      done = true;
      if (current === entry) current = null;
      const button = index === null ? buttons.find((item) => item.style === "cancel") : buttons[index];
      if (button) button.onPress?.();
      else if (index === null) options?.onDismiss?.();
    },
  };
  current = entry;
  present?.();
};

export function confirm(title: string, message: string | undefined, action: string, keep = "Cancel") {
  return new Promise<boolean>((resolve) =>
    confirmSheet(title, message, [
      { text: action, style: "destructive", onPress: () => resolve(true) },
      { text: keep, style: "cancel", onPress: () => resolve(false) },
    ]),
  );
}
