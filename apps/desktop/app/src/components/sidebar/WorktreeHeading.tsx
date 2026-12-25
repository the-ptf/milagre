export function WorktreeHeading({ name, running }: { name: string; running: boolean }) {
  return (
    <div className="relative mx-2 flex items-center">
      <div className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-control pr-8 pl-[30px] text-left text-[length:calc(12px+var(--sidebar-delta))]">
        <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${running ? "bg-green" : "bg-ink-4"}`} />
        <span className="min-w-0 truncate text-ink-2">{name}</span>
      </div>
    </div>
  );
}
