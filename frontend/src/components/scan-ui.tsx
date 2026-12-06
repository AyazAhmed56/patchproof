import type { Counts, Severity, Verdict } from "@/lib/types";
import { SEVERITIES, SEVERITY_TONE, TONE, VERDICT_META } from "@/lib/format";
import { cn } from "@/lib/utils";

export function VerdictBadge({ verdict, testId }: { verdict: Verdict; testId?: string }) {
  const meta = VERDICT_META[verdict];
  return (
    <span
      data-testid={testId}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider whitespace-nowrap",
        TONE[meta.tone].chip,
      )}
    >
      <span className={cn("size-1.5 rounded-full", TONE[meta.tone].dot)} aria-hidden />
      {meta.label}
    </span>
  );
}

export function SeverityBadge({ severity, testId }: { severity: Severity; testId?: string }) {
  return (
    <span
      data-testid={testId}
      className={cn(
        "inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider uppercase",
        TONE[SEVERITY_TONE[severity]].chip,
      )}
    >
      {severity}
    </span>
  );
}

export function CountChips({ counts, testIdPrefix, compact = false }: { counts: Counts; testIdPrefix: string; compact?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5" data-testid={`${testIdPrefix}-counts`}>
      {SEVERITIES.map((sev) => (
        <span
          key={sev}
          data-testid={`${testIdPrefix}-count-${sev}`}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md border font-mono whitespace-nowrap transition-opacity",
            compact ? "px-1.5 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs",
            TONE[SEVERITY_TONE[sev]].chip,
            counts[sev] === 0 && "opacity-40",
          )}
        >
          <span className="font-semibold">{counts[sev]}</span>
          {compact ? sev.slice(0, 4) : sev}
        </span>
      ))}
    </div>
  );
}
