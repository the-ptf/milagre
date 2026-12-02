export function MiniBar({ percent, hot }: { percent: number; hot: boolean }) {
  return (
    <span aria-hidden className="block h-1 w-full overflow-hidden rounded-full bg-line-strong">
      <span className={`block h-full ${hot ? "bg-orange" : "bg-ink-3"}`} style={{ width: `${percent}%` }} />
    </span>
  );
}
