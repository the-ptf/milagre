import { DEVICE_NOTES_DESCRIPTION, DEVICE_NOTES_LABEL } from "@milagre/shared/device-notes";
import { useDeviceNotesEnabled } from "../../lib/device-notes";
import { SettingCheckbox } from "../primitives/Checkbox";
import { Group, Row } from "./SettingsGroup";

/** Host-kept: whether a message sent from a phone, an iPad or another computer tells the agent where it came from. */
export function DeviceNotesSetting() {
  const setting = useDeviceNotesEnabled();
  if (!setting.available) return null;
  return (
    <Group>
      <div data-slot="device-notes-setting">
        <Row label={DEVICE_NOTES_LABEL} description={DEVICE_NOTES_DESCRIPTION}>
          <SettingCheckbox
            label={DEVICE_NOTES_LABEL}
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
    </Group>
  );
}
