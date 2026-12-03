import { useState } from "react";
import { useLocalSearchParams } from "expo-router";
import { TerminalSheet, type TerminalPlace } from "../terminal";
import { useSession } from "../session";
import { takeSheetRun } from "../terminal-run";
import { useNotePhoneTab } from "../workspace-tabs-store";

function parsePlaces(value: string | undefined): TerminalPlace[] | undefined {
  if (!value) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return undefined;
    return parsed.filter((place): place is TerminalPlace => typeof place?.path === "string" && typeof place?.label === "string");
  } catch {
    return undefined;
  }
}

export default function TerminalScreen() {
  const params = useLocalSearchParams<{ hostId?: string; chatId?: string; places?: string; run?: string }>();
  const { hostId, chatId, places } = params;
  const [run] = useState(() => takeSheetRun(params.run));
  useNotePhoneTab(useSession(), hostId, chatId, "terminal");
  return <TerminalSheet key={`${hostId}:${chatId}`} hostId={hostId} chatId={chatId} places={parsePlaces(places)} run={run} />;
}
