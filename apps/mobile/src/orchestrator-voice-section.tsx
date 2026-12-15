import { useState } from "react";
import type { OrchestratorSettings } from "@milagre/shared/orchestrator";
import { CALL_LANGUAGES, CALL_SPEEDS, CALL_VOICES, normalizeCallLanguage } from "@milagre/shared/orchestrator-voice";
import type { Client } from "./client";
import { createPhoneSpeaker } from "./orchestrator-call-audio";
import { realtimeVoiceRows } from "./orchestrator-realtime-section";
import { MenuRow } from "./orchestrator-section";
import { Group, Row } from "./settings-list";

const SAMPLES = {
  en: "Dark mode is asking whether to follow the phone's setting. Want me to answer it?",
  pt: "O modo escuro está perguntando se deve seguir o celular. Quer que eu responda?",
} as const;

/**
 * Settings › Orchestrator › Voice calls: the one language calls are held in, its voice with a sample, the pace, and
 * whether calls go through an OpenAI Realtime model instead.
 */
export function OrchestratorVoiceSection({
  settings,
  client,
  save,
}: {
  settings: OrchestratorSettings;
  client: Client;
  save: (patch: Partial<OrchestratorSettings>) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const language = settings.callLanguage;
  const voice = CALL_VOICES[language].find((entry) => entry.id === settings.callVoices[language]) ?? CALL_VOICES[language][0];
  const play = () => {
    setPlaying(true);
    const speaker = createPhoneSpeaker({
      synthesize: (line) =>
        client.call<{ audio: string; sampleRate: number }>("voice:synthesize", [line, { ...settings.callVoices, language, speed: settings.callSpeed }]),
      level: { current: 0 },
      onStart: () => {},
      onDone: () => setPlaying(false),
    });
    speaker.add(SAMPLES[language]);
    speaker.finish();
  };
  return (
    <Group title="Voice calls" inset={0}>
      <MenuRow
        title="Language"
        subtitle="What you speak and what it answers"
        value={CALL_LANGUAGES.find((entry) => entry.value === language)?.label ?? "English"}
        sections={[{ items: CALL_LANGUAGES.map((entry) => ({ id: entry.value, title: entry.label, checked: entry.value === language })) }]}
        onSelect={(id) => save({ callLanguage: normalizeCallLanguage(id) })}
      />
      <MenuRow
        title="Voice"
        subtitle="Made on your computer"
        value={voice?.name ?? ""}
        sections={[
          { items: CALL_VOICES[language].map((entry) => ({ id: entry.id, title: entry.name, subtitle: entry.description, checked: entry.id === voice?.id })) },
        ]}
        onSelect={(id) => save({ callVoices: { ...settings.callVoices, [language]: id } })}
      />
      <MenuRow
        title="Speed"
        value={settings.callSpeed === 1 ? "Normal" : `${settings.callSpeed}×`}
        sections={[
          { items: CALL_SPEEDS.map((speed) => ({ id: String(speed), title: speed === 1 ? "Normal" : `${speed}×`, checked: speed === settings.callSpeed })) },
        ]}
        onSelect={(id) => save({ callSpeed: Number(id) })}
      />
      <Row title="Play a sample" value={playing ? "Playing…" : undefined} chevron={false} disabled={playing} onPress={play} />
      {realtimeVoiceRows({ settings, save })}
    </Group>
  );
}
