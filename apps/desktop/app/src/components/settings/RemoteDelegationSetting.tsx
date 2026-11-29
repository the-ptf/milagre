import { useRemoteDelegationEnabled } from "../../lib/remote-delegation";
import { SettingCheckbox } from "../primitives/Checkbox";
import { Row } from "./SettingsGroup";

/** Host-kept: whether this computer's Chats may hand work to a Project on another paired computer. */
export function RemoteDelegationSetting() {
  const setting = useRemoteDelegationEnabled();
  return (
    <div data-slot="remote-delegation-setting">
      <Row
        label="Delegate to other computers"
        description="A Chat's agent can hand work to a Project on another paired computer. That computer runs the turn, and this Chat shows it as it runs. Needs Drive other computers on."
      >
        <SettingCheckbox
          label="Delegate to other computers"
          checked={setting.enabled}
          disabled={!setting.ready || setting.saving}
          onChange={(enabled) => void setting.save(enabled)}
        />
      </Row>
      {setting.error && (
        <p role="alert" className="px-4 pb-3 text-12 text-red-ink">
          {setting.error}
        </p>
      )}
    </div>
  );
}
