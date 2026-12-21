export function ComposerStatus({ phase, fixing }: { phase: string; fixing: string | null }) {
  if (phase === "preparing" || phase === "transcribing") {
    return (
      <p role="status" data-dictation-status className="sr-only">
        {phase === "preparing" ? "Preparing the microphone…" : "Finishing the last words…"}
      </p>
    );
  }
  if (fixing === null) return null;
  return (
    <span role="status" className="sr-only">
      {fixing ? `Correcting names · ${fixing}` : "Correcting names…"}
    </span>
  );
}
