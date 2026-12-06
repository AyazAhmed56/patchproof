import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { FileCode2, SearchX } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { CopyButton, Panel } from "@/components/common";
import Results from "@/components/Results";
import { ApiError, apiGet } from "@/lib/api";
import { relativeTime, sourceLabel } from "@/lib/format";
import type { ScanDetail } from "@/lib/types";
import { cn } from "@/lib/utils";

const isNotFound = (err: unknown) => err instanceof ApiError && err.status === 404;

export default function Report() {
  const { scanId = "" } = useParams<{ scanId: string }>();
  const report = useQuery({
    queryKey: ["scan", scanId],
    queryFn: () => apiGet<ScanDetail>(`/scans/${encodeURIComponent(scanId)}`),
    retry: (count, err) => !isNotFound(err) && count < 2,
  });
  const data = report.isError ? undefined : report.data;

  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6" data-testid="report-page">
      {report.isPending && (
        <div className="space-y-4" data-testid="report-loading">
          <div className="h-8 w-1/2 animate-pulse rounded-md bg-card" />
          <div className="h-24 animate-pulse rounded-[12px] bg-card" />
          <div className="h-48 animate-pulse rounded-[12px] bg-card" />
        </div>
      )}

      {report.isError && (
        <Panel className="flex flex-col items-start gap-4 p-8" data-testid={isNotFound(report.error) ? "report-not-found" : "report-error"}>
          <SearchX className="size-8 text-muted-foreground" aria-hidden />
          <div>
            <h1 className="text-xl font-semibold text-foreground">
              {isNotFound(report.error) ? "Report not found" : "Couldn't load this report"}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {isNotFound(report.error)
                ? "This scan doesn't exist or the link is wrong."
                : "PatchProof can't be reached right now. Please try again in a moment."}
            </p>
          </div>
          <div className="flex gap-2">
            <Link to="/dashboard" className={buttonVariants({ variant: "outline", size: "sm" })} data-testid="report-back-dashboard-link">
              Go to Dashboard
            </Link>
            <Link to="/playground" className={buttonVariants({ size: "sm" })} data-testid="report-try-playground-link">
              Try the Playground
            </Link>
          </div>
        </Panel>
      )}

      {data && (
        <div className="space-y-6">
          <header className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="font-mono text-xs tracking-[0.2em] text-muted-foreground uppercase">Scan report</p>
                <h1 className="mt-1 text-3xl font-semibold tracking-tight break-words text-foreground" data-testid="report-project-name">
                  {data.project_name}
                </h1>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  <span
                    className={cn(
                      "rounded-md border px-2 py-0.5 text-xs font-medium",
                      data.source === "extension" ? "border-safe/30 bg-safe/10 text-safe" : "border-border bg-secondary text-foreground",
                    )}
                    data-testid="report-source-badge"
                  >
                    {sourceLabel(data.source)}
                  </span>
                  <time dateTime={data.created_at} title={new Date(data.created_at).toLocaleString()} data-testid="report-created-at">
                    {relativeTime(data.created_at)}
                  </time>
                </div>
              </div>
              <CopyButton text={window.location.href} label="Copy report link" testId="copy-report-link-button" />
            </div>

            <figure className="rounded-[12px] border border-border border-l-2 border-l-safe bg-card p-4" data-testid="report-user-request">
              <figcaption className="text-xs font-medium text-muted-foreground">You asked the AI:</figcaption>
              <blockquote className="mt-1.5 text-[15px] leading-relaxed whitespace-pre-wrap text-foreground">{data.user_request}</blockquote>
            </figure>

            <div data-testid="report-file-paths">
              <p className="text-xs font-medium text-muted-foreground">Scanned files</p>
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {data.file_paths.map((path) => (
                  <li
                    key={path}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1 font-mono text-xs text-foreground"
                  >
                    <FileCode2 className="size-3.5 text-muted-foreground" aria-hidden />
                    {path}
                  </li>
                ))}
              </ul>
            </div>
          </header>

          <Results result={data} showReportLink={false} />
        </div>
      )}
    </main>
  );
}
