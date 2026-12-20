import { useState } from "react";
import { PlayIcon } from "@hugeicons/core-free-icons";
import type { OrchestratorSettings } from "@milagre/shared/orchestrator";
import { CALL_LANGUAGES, CALL_SPEEDS, CALL_VOICES, type CallLanguage } from "@milagre/shared/orchestrator-voice";
import { IconButton } from "../primitives/Button";
import { speakLine } from "../../lib/call-voice";
import { Select } from "../primitives/Select";
import { Group, Row } from "./SettingsGroup";
import { RealtimeVoiceSettings, VOICE_SELECT } from "./RealtimeVoiceSettings";

const SAMPLES: Record<CallLanguage, string> = {
  en: "Dark mode is asking whether to follow the phone's setting. Want me to answer it?",
  pt: "O modo escuro está perguntando se deve seguir o celular. Quer que eu responda?",
};

async function playSample(language: CallLanguage, voice: string, speed: number) {
  const spoken = await speakLine(SAMPLES[language], { [language]: voice, language, speed });
  const audio = new AudioContext();
  const buffer = audio.createBuffer(1, spoken.audio.length, spoken.sampleRate);
  buffer.copyToChannel(new Float32Array(spoken.audio), 0);
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(audio.destination);
  source.addEventListener("ended", () => void audio.close());
  source.start();
}

/** The voices a call speaks in, one per language, each with a sample to hear first. */
export function OrchestratorVoiceSettings({ settings, save }: { settings: OrchestratorSettings; save: (patch: Partial<OrchestratorSettings>) => void }) {
  const [playing, setPlaying] = useState<CallLanguage | null>(null);
  const row = (language: CallLanguage, label: string, description: string) => (
    <Row label={label} description={description}>
      <span className="flex items-center gap-1.5">
        <IconButton
          icon={PlayIcon}
          label="Play a sample"
          disabled={playing !== null}
          onClick={() => {
            setPlaying(language);
            void playSample(language, settings.callVoices[language], settings.callSpeed).finally(() => setPlaying(null));
          }}
        />
        <Select<string>
          label={label}
          {...VOICE_SELECT}
          value={settings.callVoices[language]}
          options={CALL_VOICES[language].map((voice) => ({ value: voice.id, label: voice.name, description: voice.description }))}
          onChange={(voice) => save({ callVoices: { ...settings.callVoices, [language]: voice } })}
        />
      </span>
    </Row>
  );
  const language = settings.callLanguage;
  return (
    <Group>
      <Row label="Language" description="What you speak and what it answers">
        <Select<CallLanguage>
          label="Language"
          {...VOICE_SELECT}
          value={language}
          options={CALL_LANGUAGES.map((entry) => ({ value: entry.value, label: entry.label }))}
          onChange={(callLanguage) => save({ callLanguage })}
        />
      </Row>
      {row(language, "Voice", "Runs on this computer")}
      <Row label="Speed">
        <Select<string>
          label="Speed"
          {...VOICE_SELECT}
          value={String(settings.callSpeed)}
          options={CALL_SPEEDS.map((speed) => ({ value: String(speed), label: speed === 1 ? "Normal" : `${speed}×` }))}
          onChange={(speed) => save({ callSpeed: Number(speed) })}
        />
      </Row>
      <RealtimeVoiceSettings settings={settings} save={save} />
    </Group>
  );
}
