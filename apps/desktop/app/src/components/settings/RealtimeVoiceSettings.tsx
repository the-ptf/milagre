import { useEffect, useState } from "react";
import { ipcErrorMessage } from "@milagre/shared/result";
import type { OrchestratorSettings } from "@milagre/shared/orchestrator";
import type { SecretSummary } from "@milagre/shared/secrets";
import { REALTIME_COPY, REALTIME_KEY_SECRET, REALTIME_MODELS, realtimeKeyInput, realtimeKeyStatus } from "@milagre/shared/orchestrator-voice";
import { Button } from "../primitives/Button";
import { SettingCheckbox } from "../primitives/Checkbox";
import { Input } from "../primitives/Field";
import { InlineError } from "../primitives/InlineError";
import { Select } from "../primitives/Select";
import { Row } from "./SettingsGroup";

/** One width for every dropdown on the Voice calls page, trigger and list, so their edges line up. */
export const VOICE_SELECT = { width: 220, triggerClassName: "w-55" };

/** This computer's secrets, kept current: the key row reads whether the realtime key is saved and what reach it has. */
function useSecrets() {
  const [secrets, setSecrets] = useState<{ list: SecretSummary[] | null; error: string }>({ list: null, error: "" });
  useEffect(() => {
    const read = () =>
      void window.milagre.secrets
        .list()
        .then((list) => setSecrets({ list, error: "" }))
        .catch((cause: unknown) => setSecrets({ list: null, error: ipcErrorMessage(cause) }));
    read();
    return window.milagre.secrets.onChanged(read);
  }, []);
  return secrets;
}

/** Settings › Angelo › Voice calls: the realtime switch, its model and the OpenAI key the host keeps. */
export function RealtimeVoiceSettings({ settings, save }: { settings: OrchestratorSettings; save: (patch: Partial<OrchestratorSettings>) => void }) {
  const { list: secrets, error: readError } = useSecrets();
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const saveKey = () => {
    setSaving(true);
    setError("");
    const existing = secrets?.find((secret) => secret.name === REALTIME_KEY_SECRET);
    void window.milagre.secrets
      .set(realtimeKeyInput(key, existing))
      .then(() => setKey(""))
      .catch((cause: unknown) => setError(ipcErrorMessage(cause)))
      .finally(() => setSaving(false));
  };
  return (
    <>
      <Row label="Realtime voice" description={REALTIME_COPY.description}>
        <SettingCheckbox label="Realtime voice" checked={settings.realtimeVoice} onChange={(realtimeVoice) => save({ realtimeVoice })} />
      </Row>
      {settings.realtimeVoice && (
        <div className="ml-4 border-l border-line pl-4">
          <Row label={REALTIME_COPY.model}>
            <Select<string>
              label={REALTIME_COPY.model}
              {...VOICE_SELECT}
              value={settings.realtimeModel}
              options={REALTIME_MODELS.map((model) => ({ value: model.id, label: model.name, description: model.description }))}
              onChange={(realtimeModel) => save({ realtimeModel })}
            />
          </Row>
          <Row label={REALTIME_COPY.key} description={`${realtimeKeyStatus(secrets)}. ${REALTIME_COPY.keyDescription}.`}>
            <form
              className="flex w-55 items-center gap-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                if (key.trim() && secrets && !saving) saveKey();
              }}
            >
              <Input
                size={32}
                type="password"
                aria-label={REALTIME_COPY.key}
                autoComplete="off"
                placeholder={REALTIME_COPY.keyPlaceholder}
                value={key}
                className="min-w-0 flex-1"
                onChange={(event) => setKey(event.target.value)}
              />
              <Button type="submit" variant="secondary" disabled={!key.trim() || saving || !secrets}>
                {REALTIME_COPY.save}
              </Button>
            </form>
          </Row>
          <InlineError size={12} className="px-4">
            {error || readError}
          </InlineError>
        </div>
      )}
    </>
  );
}
