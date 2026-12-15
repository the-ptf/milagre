import { FLEET_SETTING_DESCRIPTION } from "@milagre/shared/fleet";
import { useFleetSetting, saveFleetSetting } from "../../lib/fleet-setting";
import { REVIEW_AGENT_DESCRIPTION } from "@milagre/shared/pr-review";
import { useReviewAgent } from "../../lib/review-agent";
import { useEffect, useState } from "react";
import { onAngeloSettingsRequest, takeAngeloSettingsRequest, type ChurchPlace } from "../../lib/angelo-settings-request";
import type { ModelOption } from "../../model";
import { OrchestratorRow, OrchestratorSettingsPage } from "./OrchestratorSettings";
import { SettingCheckbox } from "../primitives/Checkbox";
import { updateSettings, useSettings } from "../../lib/settings";
import { Group, Row } from "./SettingsGroup";
import { SettingsTitle } from "./SettingsTitle";
import { WORKSPACE_TABS_DESCRIPTION, WORKSPACE_TABS_LABEL } from "@milagre/shared/workspace-tabs";
import { CANVAS_CHATS_HINT, CANVAS_CHATS_LABEL } from "@milagre/shared/canvas";

export function ExperimentalSettings({ title, models, onOpenKeybindings }: { title?: string; models: ModelOption[]; onOpenKeybindings?: () => void }) {
  const settings = useSettings();
  const fleetEnabled = useFleetSetting();
  const [fleetError, setFleetError] = useState("");
  const reviewAgent = useReviewAgent();
  const [page, setPage] = useState<ChurchPlace>(() => takeAngeloSettingsRequest() ?? "church");
  useEffect(
    () =>
      onAngeloSettingsRequest(() => {
        const place = takeAngeloSettingsRequest();
        if (place) setPage(place);
      }),
    [],
  );
  if (page !== "church")
    return <OrchestratorSettingsPage models={models} place={page} onPlace={setPage} onBack={() => setPage("church")} onOpenKeybindings={onOpenKeybindings} />;
  return (
    <>
      <SettingsTitle title={title} />
      <p className="mt-1 text-13 text-ink-2">Features still taking shape. They may change or go away.</p>
      <Group title="Beta">
        <Row label="Fleet" description={FLEET_SETTING_DESCRIPTION}>
          <SettingCheckbox
            label="Fleet"
            checked={fleetEnabled}
            onChange={(value) => {
              setFleetError("");
              void saveFleetSetting(value).catch((error: Error) => setFleetError(error.message));
            }}
          />
        </Row>
        {fleetError && (
          <p role="alert" className="px-4 text-12 text-red-ink">
            {fleetError}
          </p>
        )}
        <OrchestratorRow onOpen={() => setPage("main")} />
        <Row
          label="Floating inbox"
          description="A thin bar attached to the screen edge. Drag its grip to show docking targets over a dimmed desktop. Drop left, right, or bottom; release elsewhere to return. The bottom bar is horizontal. Hover a dot to preview its Chat."
        >
          <SettingCheckbox label="Floating inbox" checked={settings.floatingInbox} onChange={(floatingInbox) => updateSettings({ floatingInbox })} />
        </Row>
        {settings.floatingInbox && (
          <div className="ml-4 border-l border-line pl-4">
            <Row
              label="Show Chat activity"
              description="Include working chats with a progress summary and finished updates. Off: only questions and permission requests."
            >
              <SettingCheckbox
                label="Show Chat activity"
                checked={settings.floatingInboxActivity}
                onChange={(floatingInboxActivity) => updateSettings({ floatingInboxActivity })}
              />
            </Row>
          </div>
        )}
        <Row label={WORKSPACE_TABS_LABEL} description={WORKSPACE_TABS_DESCRIPTION}>
          <SettingCheckbox label={WORKSPACE_TABS_LABEL} checked={settings.workspaceTabs} onChange={(workspaceTabs) => updateSettings({ workspaceTabs })} />
        </Row>
        <Row label={CANVAS_CHATS_LABEL} description={CANVAS_CHATS_HINT}>
          <SettingCheckbox label={CANVAS_CHATS_LABEL} checked={settings.canvasChats} onChange={(canvasChats) => updateSettings({ canvasChats })} />
        </Row>
        <Row label="Review agent" description={REVIEW_AGENT_DESCRIPTION}>
          <SettingCheckbox label="Review agent" checked={reviewAgent.enabled} disabled={!reviewAgent.ready || reviewAgent.saving} onChange={reviewAgent.save} />
        </Row>
        {reviewAgent.error && (
          <p role="alert" className="px-4 text-12 text-red-ink">
            {reviewAgent.error}
          </p>
        )}
      </Group>
    </>
  );
}
