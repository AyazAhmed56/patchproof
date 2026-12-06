import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@clerk/react";
import { FileCode2, Globe, Lock, SearchX, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { CopyButton, Panel } from "@/components/common";
import ConfirmDialog from "@/components/ConfirmDialog";
import Results from "@/components/Results";
import { ApiError, apiDelete, apiGet, apiPatch } from "@/lib/api";
import { relativeTime, sourceLabel } from "@/lib/format";
import type { DeleteResult, ScanDetail, ShareUpdate } from "@/lib/types";
import { cn } from "@/lib/utils";

const isNotFound = (err: unknown) => err instanceof ApiError && err.status === 404;

/** Share toggle + delete, shown only to the scan's owner. */
function OwnerControls({ scan, queryKey }: { scan: ScanDetail; queryKey: unknown[] }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const share = useMutation({
    mutationFn: (shared: boolean) => apiPatch<ShareUpdate>(`/scans/${scan.scan_id}/share`, { shared }),
    onSuccess: (res) => {
      queryClient.setQueryData<ScanDetail>(queryKey, (old) => (old ? { ...old, shared: res.shared } : old));
      toast.success(res.shared ? "Anyone with the link can now view this report." : "This report is private again.");
    },
    onError: () => toast.error("Couldn't change sharing. Please try again."),
  });
  const remove = useMutation({
    mutationFn: () => apiDelete<DeleteResult>(`/scans/${scan.scan_id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["scans"] });
      queryClient.invalidateQueries({ queryKey: ["me", "stats"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
      toast.success("Scan deleted.");
      navigate("/dashboard");
    },
    onError: () => toast.error("Couldn't delete this scan. Please try again."),
  });

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-border bg-card px-4 py-3" data-testid="report-owner-controls">
      <button
        type="button"
        role="switch"
        aria-checked={scan.shared}
        disabled={share.isPending}
        onClick={() => share.mutate(!scan.shared)}
        className="flex items-center gap-2.5 text-sm text-foreground disabled:opacity-60"
        data-testid="report-share-toggle"
      >
        <span
          className={cn(
            "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-200",
            scan.shared ? "border-safe/50 bg-safe/80" : "border-border bg-secondary",
          )}
        >
          <span
            className={cn(
              "inline-block size-3.5 rounded-full bg-foreground transition-transform duration-200",
              scan.shared ? "translate-x-4.5" : "translate-x-0.5",
            )}
          />
        </span>
        {scan.shared ? <Globe className="size-4 text-safe" /> : <Lock className="size-4 text-muted-foreground" />}
        <span data-testid="report-share-status">{scan.shared ? "Shared: anyone with the link can view" : "Private: only you can view"}</span>
      </button>
      <Button
        variant="ghost"
        size="sm"
        className="ml-auto text-danger hover:bg-danger/10 hover:text-danger"
        onClick={() => setConfirmOpen(true)}
        data-testid="report-delete-button"
      >
        <Trash2 /> Delete scan
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Delete this scan?"
        description="The report and its findings are removed for good. Anyone with the link will see “Report not found”."
        confirmLabel="Delete scan"
        onConfirm={() => remove.mutate()}
        pending={remove.isPending}
        testId="delete-scan-dialog"
      />
    </div>
  );
}

export default function Report() {
  const { scanId = "" } = useParams<{ scanId: string }>();
  const { isLoaded, userId } = useAuth();
  // Wait for the sign-in state so an owner's private report isn't fetched anonymously (-> 404).
  const queryKey = ["scan", scanId, userId ?? "anonymous"];
  const report = useQuery({
    queryKey,
    queryFn: () => apiGet<ScanDetail>(`/scans/${encodeURIComponent(scanId)}`),
    retry: (count, err) => !isNotFound(err) && count < 2,
    enabled: isLoaded,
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

          {data.is_owner && <OwnerControls scan={data} queryKey={queryKey} />}

          <Results result={data} showReportLink={false} />
        </div>
      )}
    </main>
  );
}
