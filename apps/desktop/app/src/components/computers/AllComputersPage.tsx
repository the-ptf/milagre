import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import { openComputersPage } from "../../lib/computers-page";
import { useComputerSettings } from "../../lib/use-computer";
import { SettingCheckbox } from "../primitives/Checkbox";
import { Group, Row } from "../settings/SettingsGroup";
import { AllComputers } from "./AllComputers";

/** Settings › All computers, listed while Computers is on in Church: every computer's memory and disk, and where new Angelo tasks start. */
export function AllComputersPage() {
  const { settings, ready, save } = useComputerSettings(window.milagre);
  return (
    <div data-all-computers-page>
      <AllComputers onOpenThisMac={() => openComputersPage(LOCAL_COMPUTER)} onOpenComputer={openComputersPage} />
      <Group title="Every computer">
        <Row
          label="Start new Chats where there is room"
          description="When this computer passes its warning, new Angelo tasks start on the computer with the most free memory. Chats you start yourself stay where you start them."
        >
          <SettingCheckbox
            label="Start new Chats where there is room"
            disabled={!ready}
            checked={settings.startWhereRoom}
            onChange={(startWhereRoom) => void save({ startWhereRoom })}
          />
        </Row>
      </Group>
    </div>
  );
}
