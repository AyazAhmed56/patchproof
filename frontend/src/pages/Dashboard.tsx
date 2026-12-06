import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Panel } from "@/components/common";
import { CountChips, VerdictBadge } from "@/components/scan-ui";
import { apiGet } from "@/lib/api";
import { relativeTime, sourceLabel } from "@/lib/format";
import type { ScanListItem } from "@/lib/types";
import { cn } from "@/lib/utils";

const ALL = "__all__";
const REFRESH_MS = 10_000;

const fetchScans = (project: string) =>
  apiGet<ScanListItem[]>(project === ALL ? "/scans" : `/scans?project_name=${encodeURIComponent(project)}`);

function ScanRow({ scan }: { scan: ScanListItem }) {
  return (
    <li>
      <Link
        to={`/report/${scan.scan_id}`}
        className="group grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 px-4 py-4 transition-colors duration-150 hover:bg-secondary/60 sm:px-5 md:grid-cols-[130px_minmax(0,1fr)_minmax(0,1.6fr)_auto_96px_16px]"
        data-testid={`scan-row-${scan.scan_id}`}
      >
        <div className="col-span-2 flex items-center gap-2 md:col-span-1">
          <VerdictBadge verdict={scan.verdict} testId={`scan-row-${scan.scan_id}-verdict`} />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground" data-testid={`scan-row-${scan.scan_id}-project`}>
            {scan.project_name}
          </p>
          <p className="text-xs text-muted-foreground" data-testid={`scan-row-${scan.scan_id}-source`}>
            {sourceLabel(scan.source)}
          </p>
        </div>
        <p className="col-span-2 truncate text-sm text-muted-foreground md:col-span-1" data-testid={`scan-row-${scan.scan_id}-request`}>
          {scan.user_request}
        </p>
        <div className="col-span-2 md:col-span-1">
          <CountChips counts={scan.counts} testIdPrefix={`scan-row-${scan.scan_id}`} compact />
        </div>
        <time
          dateTime={scan.created_at}
          className="row-start-2 text-right text-xs whitespace-nowrap text-muted-foreground md:row-start-auto"
          data-testid={`scan-row-${scan.scan_id}-time`}
        >
          {relativeTime(scan.created_at)}
        </time>
        <ChevronRight
          className="hidden size-4 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 md:block"
          aria-hidden
        />
      </Link>
    </li>
  );
}

export default function Dashboard() {
  const [project, setProject] = useState(ALL);

  // Unfiltered list always runs: it feeds the project dropdown and the "All projects" view.
  const all = useQuery({ queryKey: ["scans", ALL], queryFn: () => fetchScans(ALL), refetchInterval: REFRESH_MS });
  const filtered = useQuery({
    queryKey: ["scans", project],
    queryFn: () => fetchScans(project),
    refetchInterval: REFRESH_MS,
    enabled: project !== ALL,
  });
  const active = project === ALL ? all : filtered;
  const scans = active.isError ? undefined : active.data;

  const projects = useMemo(() => {
    const names = new Set((all.data ?? []).map((s) => s.project_name));
    if (project !== ALL) names.add(project);
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [all.data, project]);

  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6" data-testid="dashboard-page">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-3xl font-semibold tracking-tight text-foreground">Dashboard</h1>
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs text-muted-foreground"
              data-testid="dashboard-live-indicator"
            >
              <span className="relative flex size-2">
                {!active.isError && <span className="absolute inline-flex size-full animate-ping rounded-full bg-safe opacity-60" />}
                <span className={cn("relative inline-flex size-2 rounded-full", active.isError ? "bg-low" : "bg-safe")} />
              </span>
              {active.isError ? "Offline" : "Live"}
            </span>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">Latest 50 scans. Updates every 10 seconds.</p>
        </div>
        <Select value={project} onValueChange={(value: string) => setProject(value || ALL)}>
          <SelectTrigger className="w-60" data-testid="dashboard-project-filter">
            <SelectValue>{(value) => ((value as string) === ALL ? "All projects" : (value as string))}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL} data-testid="dashboard-project-option-all">
              All projects
            </SelectItem>
            {projects.map((name) => (
              <SelectItem key={name} value={name} data-testid={`dashboard-project-option-${name}`}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </header>

      <Panel className="overflow-hidden" data-testid="dashboard-scan-list">
        <div className="hidden grid-cols-[130px_minmax(0,1fr)_minmax(0,1.6fr)_auto_96px_16px] gap-x-4 border-b border-border px-5 py-2.5 font-mono text-[11px] tracking-wider text-muted-foreground uppercase md:grid">
          <span>Verdict</span>
          <span>Project</span>
          <span>You asked</span>
          <span>Issues</span>
          <span className="text-right">When</span>
          <span />
        </div>

        {active.isPending && (
          <ul className="divide-y divide-border" data-testid="dashboard-loading">
            {[0, 1, 2].map((i) => (
              <li key={i} className="px-5 py-4">
                <div className="h-5 animate-pulse rounded bg-secondary" />
              </li>
            ))}
          </ul>
        )}

        {active.isError && (
          <p className="px-5 py-10 text-center text-sm text-muted-foreground" data-testid="dashboard-error">
            Can't reach PatchProof right now. The list will refresh automatically.
          </p>
        )}

        {scans && scans.length === 0 && (
          <div className="px-5 py-14 text-center" data-testid="dashboard-empty-state">
            <p className="text-sm text-muted-foreground">No scans yet. Install the extension or try the Playground.</p>
            <div className="mt-3 flex justify-center gap-4 text-sm">
              <Link to={{ pathname: "/", hash: "#download" }} className="text-safe hover:underline" data-testid="dashboard-empty-download-link">
                Install the extension
              </Link>
              <Link to="/playground" className="text-safe hover:underline" data-testid="dashboard-empty-playground-link">
                Try the Playground
              </Link>
            </div>
          </div>
        )}

        {scans && scans.length > 0 && (
          <ul className="divide-y divide-border">
            {scans.map((scan) => (
              <ScanRow key={scan.scan_id} scan={scan} />
            ))}
          </ul>
        )}
      </Panel>
    </main>
  );
}
