import { savedHosts } from "./hosts-native";
import type { SavedHost } from "./hosts-store";
import { useSession } from "./session";
import { RowCheckbox } from "./ui";

/** Whether a computer's Chats show on this phone; `onSaved` gets what went wrong, or nothing. */
export function ShowChatsCheckbox({ host, onSaved }: { host: SavedHost; onSaved: (error: string) => void }) {
  const session = useSession();
  const shown = !host.hidden;
  return (
    <RowCheckbox
      label={`Show ${host.name} Chats`}
      selected={shown}
      onPress={() =>
        void savedHosts
          .setHidden(host.id, shown)
          .then(() => session.loadHosts())
          .then(
            () => onSaved(""),
            (e: Error) => onSaved(e.message),
          )
      }
    />
  );
}
