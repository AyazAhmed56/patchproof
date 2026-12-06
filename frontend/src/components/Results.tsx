import { Link } from "react-router-dom";
import { ArrowUpRight, ShieldAlert, ShieldCheck, ShieldX } from "lucide-react";
import { CopyButton, Panel } from "@/components/common";
import { CountChips, SeverityBadge } from "@/components/scan-ui";
import { TONE, VERDICT_META } from "@/lib/format";
import type { Category, Finding, ScanResult, ScopeStatus, Verdict } from "@/lib/types";
import { cn } from "@/lib/utils";

const GROUPS: { category: Category; label: string }[] = [
  { category: "scope", label: "Out of scope" },
  { category: "hallucination", label: "Hallucinations" },
  { category: "regression", label: "Regressions" },
  { category: "security", label: "Security" },
  { category: "dependency", label: "Dependencies" },
];

const SCOPE_META: Record<ScopeStatus, { label: string; tone: "safe" | "warn" | "low" }> = {
  in_scope: { label: "In scope", tone: "safe" },
  out_of_scope: { label: "Out of scope", tone: "warn" },
  unknown: { label: "Scope unknown", tone: "low" },
};

const VERDICT_ICON: Record<Verdict, typeof ShieldCheck> = {
  safe: ShieldCheck,
  needs_review: ShieldAlert,
  unsafe: ShieldX,
};

function FindingItem({ finding }: { finding: Finding }) {
  const where = finding.file ? `${finding.file}${finding.line ? `:${finding.line}` : ""}` : "";
  return (
    <li className="rounded-lg border border-border bg-background/50 p-4" data-testid={`finding-${finding.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={finding.severity} testId={`finding-${finding.id}-severity`} />
        <h4 className="text-sm font-medium text-foreground" data-testid={`finding-${finding.id}-title`}>
          {finding.title}
        </h4>
      </div>
      {where && (
        <p className="mt-1.5 font-mono text-xs break-all text-muted-foreground" data-testid={`finding-${finding.id}-location`}>
          {where}
        </p>
      )}
      {finding.explanation && (
        <p className="mt-2 text-sm leading-relaxed text-foreground/90" data-testid={`finding-${finding.id}-explanation`}>
          {finding.explanation}
        </p>
      )}
      {finding.suggested_fix && (
        <pre
          className="mt-3 overflow-x-auto rounded-md border border-border bg-background p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground/90"
          data-testid={`finding-${finding.id}-fix`}
        >
          {finding.suggested_fix}
        </pre>
      )}
      {finding.fix && (
        <div className="mt-3" data-testid={`finding-${finding.id}-code-fix`}>
          <p className="text-xs font-medium text-safe">
            Suggested change (lines {finding.fix.start_line}-{finding.fix.end_line})
            {finding.fix.file && finding.fix.file !== finding.file ? ` in ${finding.fix.file}` : ""}
          </p>
          <pre className="mt-1.5 overflow-x-auto rounded-md border border-safe/30 bg-background p-3 font-mono text-xs leading-relaxed whitespace-pre text-foreground">
            {finding.fix.replacement}
          </pre>
        </div>
      )}
    </li>
  );
}

/** Renders a /api/scan response. Used by the Playground and the Report page. */
export default function Results({ result, showReportLink = true }: { result: ScanResult; showReportLink?: boolean }) {
  const verdict = VERDICT_META[result.verdict];
  const tone = TONE[verdict.tone];
  const VerdictIcon = VERDICT_ICON[result.verdict];
  const scope = SCOPE_META[result.scope.status];
  const groups = GROUPS.map((g) => ({ ...g, items: result.findings.filter((f) => f.category === g.category) })).filter(
    (g) => g.items.length > 0,
  );

  return (
    <div className="space-y-4 animate-in duration-300 fade-in slide-in-from-bottom-2" data-testid="scan-results">
      {/* 1. Verdict */}
      <div className={cn("rounded-[12px] border p-5", tone.banner)} data-testid="verdict-banner">
        <div className="flex items-center gap-2.5">
          <VerdictIcon className={cn("size-6", tone.text)} aria-hidden />
          <span className={cn("font-mono text-sm font-bold tracking-[0.18em]", tone.text)} data-testid="verdict-label">
            {verdict.label}
          </span>
        </div>
        <p className="mt-2 text-[15px] leading-relaxed text-foreground" data-testid="verdict-summary">
          {result.summary}
        </p>
      </div>

      {/* 2. Scope */}
      <Panel className="p-5" data-testid="scope-card">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className={cn("size-2 rounded-full", TONE[scope.tone].dot)} aria-hidden />
          <h3 className="text-sm font-semibold text-foreground" data-testid="scope-status">
            {scope.label}
          </h3>
        </div>
        {result.scope.summary && (
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground" data-testid="scope-summary">
            {result.scope.summary}
          </p>
        )}
        {result.scope.out_of_scope_files.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5" data-testid="scope-out-of-scope-files">
            {result.scope.out_of_scope_files.map((path) => (
              <span key={path} className={cn("rounded-md border px-2 py-0.5 font-mono text-xs", TONE.warn.chip)}>
                {path}
              </span>
            ))}
          </div>
        )}
      </Panel>

      {/* 3. Counts */}
      <CountChips counts={result.counts} testIdPrefix="results" />

      {/* 4. Findings by group */}
      {groups.map((group) => (
        <Panel key={group.category} className="p-5" data-testid={`findings-group-${group.category}`}>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            {group.label}
            <span className="rounded-md bg-secondary px-1.5 font-mono text-[11px] text-muted-foreground">{group.items.length}</span>
          </h3>
          <ul className="mt-3 space-y-3">
            {group.items.map((finding) => (
              <FindingItem key={finding.id} finding={finding} />
            ))}
          </ul>
        </Panel>
      ))}

      {/* 5. Correction prompt */}
      <Panel className="p-5" data-testid="correction-prompt-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-foreground">Correction prompt</h3>
          <CopyButton text={result.correction_prompt} label="Copy correction prompt" testId="copy-correction-prompt-button" />
        </div>
        <pre
          className="mt-3 max-h-80 overflow-auto rounded-md border border-border bg-background p-4 font-mono text-[13px] leading-relaxed whitespace-pre-wrap text-foreground"
          data-testid="correction-prompt-text"
        >
          {result.correction_prompt}
        </pre>
        <p className="mt-3 text-xs text-muted-foreground">
          Paste this into Copilot, Cursor, Claude or Emergent to pull your AI back on track.
        </p>
      </Panel>

      {/* 6. Full report */}
      {showReportLink && (
        <Link
          to={`/report/${result.scan_id}`}
          className="group inline-flex items-center gap-1 text-sm font-medium text-safe transition-colors duration-150 hover:text-foreground"
          data-testid="open-full-report-link"
        >
          Open full report
          <ArrowUpRight className="size-4 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
        </Link>
      )}
    </div>
  );
}
