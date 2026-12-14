export function FleetCode({ code, big = false }: { code: string; big?: boolean }) {
  const digits = code.split("");
  return (
    <div data-fleet-code={code} role="img" aria-label={`Code ${digits.join(" ")}`} className={`flex items-center justify-center ${big ? "gap-1.5" : "gap-1"}`}>
      {digits.map((digit, index) => (
        <span key={index} className="contents">
          {index === 3 && <span aria-hidden className="w-2" />}
          <span
            aria-hidden
            className={`flex items-center justify-center bg-field font-mono font-semibold text-ink tabular-nums ${big ? "h-14 w-11 rounded-card text-26" : "h-11 w-9 rounded-control text-22"}`}
          >
            {digit}
          </span>
        </span>
      ))}
    </div>
  );
}
