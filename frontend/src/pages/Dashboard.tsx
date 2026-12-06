import { Fragment, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { ChevronLeft, ChevronRight, GitBranch, GitCommitHorizontal, KeyRound, Search } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Panel } from "@/components/common";
import { CountChips, VerdictBadge } from "@/components/scan-ui";
import { apiGet } from "@/lib/api";
import { TONE, VERDICT_META, relativeTime, sourceLabel } from "@/lib/format";
import type { MeStats, ScanListItem, ScanPage } from "@/lib/types";
import { useProfile } from "@/lib/useProfile";
import { cn } from "@/lib/utils";

const ALL = "all";
const PAGE_SIZE = 20;
const REFRESH_MS = 10_000;
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const SOURCE_LABELS: Record<string, string> = { [ALL]: "All sources", extension: "VS Code", playground: "Playground" };
const VERDICT_LABELS: Record<string, string> = { [ALL]: "All verdicts", safe: "Safe", needs_review: "Needs review", unsafe: "Unsafe" };
const RANGE_LABELS: Record<string, string> = { [ALL]: "All time", today: "Today", "7d": "Last 7 days", "30d": "Last 30 days" };

interface Filters {
  project: string;
  source: string;
  verdict: string;
  range: string;
  q: string;
  page: number;
}

function sinceFor(range: string): string | null {
  const now = new Date();
  if (range === "today") return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  if (range === "7d") return new Date(now.getTime() - 7 * 86_400_000).toISOString();
  if (range === "30d") return new Date(now.getTime() - 30 * 86_400_000).toISOString();
  return null;
}

function scansPath(f: Filters): string {
  const params = new URLSearchParams({ page: String(f.page), page_size: String(PAGE_SIZE) });
  if (f.project !== ALL) params.set("project_name", f.project);
  if (f.source !== ALL) params.set("source", f.source);
  if (f.verdict !== ALL) params.set("verdict", f.verdict);
  const since = sinceFor(f.range); // computed at fetch time so the query key stays stable
  if (since) params.set("since", since);
  if (f.q) params.set("q", f.q);
  return `/scans?${params.toString()}`;
}

function StatCard({ label, value, testId, accent }: { label: string; value: string; testId: string; accent?: string }) {
  return (
    <Panel className="p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("mt-1 font-mono text-2xl font-semibold text-foreground tabular-nums", accent)} data-testid={testId}>
        {value}
      </p>
    </Panel>
  );
}

function FilterSelect({
  value,
  onChange,
  labels,
  options,
  testId,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  labels: Record<string, string>;
  options: string[];
  testId: string;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={(v: string) => onChange(v || ALL)}>
      <SelectTrigger className={cn("w-full sm:w-40", className)} data-testid={testId}>
        <SelectValue>{(v) => labels[v as string] ?? (v as string)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((opt) => (
          <SelectItem key={opt} value={opt} data-testid={`${testId}-option-${opt}`}>
            {labels[opt] ?? opt}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ScanTableRow({ scan }: { scan: ScanListItem }) {
  const navigate = useNavigate();
  const open = () => navigate(`/report/${scan.scan_id}`);
  return (
    <TableRow
      onClick={open}
      onKeyDown={(e) => e.key === "Enter" && open()}
      tabIndex={0}
      role="link"
      className="cursor-pointer transition-colors duration-150 hover:bg-secondary/60"
      data-testid={`scan-row-${scan.scan_id}`}
    >
      <TableCell className="text-xs whitespace-nowrap text-muted-foreground" title={new Date(scan.created_at).toLocaleString()}>
        {relativeTime(scan.created_at)}
      </TableCell>
      <TableCell className="max-w-36 truncate text-sm font-medium text-foreground">{scan.project_name}</TableCell>
      <TableCell className="text-xs text-muted-foreground">{sourceLabel(scan.source)}</TableCell>
      <TableCell className="max-w-72 truncate text-sm text-muted-foreground" title={scan.user_request}>
        {scan.user_request}
      </TableCell>
      <TableCell>
        <VerdictBadge verdict={scan.verdict} testId={`scan-row-${scan.scan_id}-verdict`} />
      </TableCell>
      <TableCell>
        <CountChips counts={scan.counts} testIdPrefix={`scan-row-${scan.scan_id}`} compact />
      </TableCell>
      <TableCell className="font-mono text-xs whitespace-nowrap text-muted-foreground">
        {scan.git_commit ? (
          <span className="flex flex-col">
            <span>{scan.git_commit.slice(0, 7)}</span>
            {scan.git_branch && <span className="text-[11px] opacity-70">{scan.git_branch}</span>}
          </span>
        ) : (
          "—"
        )}
      </TableCell>
    </TableRow>
  );
}

interface CommitGroup {
  key: string;
  commit: string | null;
  branch: string | null;
  message: string | null;
  items: ScanListItem[];
}

function groupByCommit(items: ScanListItem[]): CommitGroup[] {
  const groups = new Map<string, CommitGroup>();
  for (const item of items) {
    const key = item.git_commit ?? "__none__";
    if (!groups.has(key)) {
      groups.set(key, { key, commit: item.git_commit, branch: item.git_branch, message: item.git_commit_message, items: [] });
    }
    groups.get(key)!.items.push(item);
  }
  return Array.from(groups.values());
}

export default function Dashboard() {
  const { firstName } = useProfile();
  const [filters, setFilters] = useState<Filters>({ project: ALL, source: ALL, verdict: ALL, range: ALL, q: "", page: 1 });
  const [search, setSearch] = useState("");
  const update = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, page: 1, ...patch }));

  // Debounce the search box so typing doesn't fire a request per keystroke.
  useEffect(() => {
    const t = window.setTimeout(() => setFilters((f) => (f.q === search.trim() ? f : { ...f, q: search.trim(), page: 1 })), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const stats = useQuery({
    queryKey: ["me", "stats", TZ],
    queryFn: () => apiGet<MeStats>(`/me/stats?tz=${encodeURIComponent(TZ)}`),
    refetchInterval: REFRESH_MS,
  });
  const scans = useQuery({
    queryKey: ["scans", filters],
    queryFn: () => apiGet<ScanPage>(scansPath(filters)),
    refetchInterval: REFRESH_MS,
    placeholderData: keepPreviousData,
  });

  const statsData = stats.isError ? undefined : stats.data;
  const page = scans.isError ? undefined : scans.data;
  const totalPages = page ? Math.max(1, Math.ceil(page.total / PAGE_SIZE)) : 1;
  const projectNames = useMemo(() => {
    const names = (statsData?.projects ?? []).map((p) => p.project_name);
    if (filters.project !== ALL && !names.includes(filters.project)) names.push(filters.project);
    return names;
  }, [statsData, filters.project]);
  const chartData = useMemo(
    () => (statsData?.activity ?? []).map((d) => ({ ...d, label: format(parseISO(d.date), "MMM d") })),
    [statsData],
  );
  const live = !scans.isError && !stats.isError;
  const isNewUser = statsData?.total_scans === 0;

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-10 sm:px-6" data-testid="dashboard-page">
      {/* 1. Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-3xl font-semibold tracking-tight text-foreground" data-testid="dashboard-welcome">
              Welcome back{firstName ? `, ${firstName}` : ""}
            </h1>
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs text-muted-foreground"
              data-testid="dashboard-live-indicator"
            >
              <span className="relative flex size-2">
                {live && <span className="absolute inline-flex size-full animate-ping rounded-full bg-safe opacity-60" />}
                <span className={cn("relative inline-flex size-2 rounded-full", live ? "bg-safe" : "bg-low")} />
              </span>
              {live ? "Live" : "Offline"}
            </span>
          </div>
          <p className="mt-2 text-sm text-muted-foreground" data-testid="dashboard-last-scan">
            {statsData?.last_scan_at
              ? `Last scan ${format(parseISO(statsData.last_scan_at), "MMM d, yyyy 'at' HH:mm")} (${relativeTime(statsData.last_scan_at)})`
              : statsData
                ? "You haven't run a scan yet."
                : "\u00a0"}
          </p>
        </div>
      </header>

      {/* 7. Empty state for new users */}
      {isNewUser ? (
        <Panel className="flex flex-col items-center gap-4 px-6 py-16 text-center" data-testid="dashboard-empty-state">
          <p className="text-lg font-semibold text-foreground">No scans yet</p>
          <p className="max-w-md text-sm text-muted-foreground">
            Run your first scan in the Playground, or connect VS Code so every save is checked and logged here.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Link to="/playground" className={buttonVariants()} data-testid="dashboard-empty-playground-button">
              Try the Playground
            </Link>
            <Link to="/settings" className={buttonVariants({ variant: "outline" })} data-testid="dashboard-empty-connect-button">
              <KeyRound /> Connect VS Code
            </Link>
          </div>
        </Panel>
      ) : (
        <>
          {/* 2. Personal stats */}
          <section className="grid grid-cols-2 gap-3 md:grid-cols-5" data-testid="dashboard-stats">
            <StatCard label="Total scans" value={statsData ? String(statsData.total_scans) : "–"} testId="stat-total-scans" />
            <StatCard label="Issues caught" value={statsData ? String(statsData.total_issues) : "–"} testId="stat-total-issues" />
            <StatCard
              label="Hallucinations caught"
              value={statsData ? String(statsData.hallucinations_caught) : "–"}
              testId="stat-hallucinations"
              accent="text-danger"
            />
            <StatCard
              label="Out-of-scope changes"
              value={statsData ? String(statsData.out_of_scope_caught) : "–"}
              testId="stat-out-of-scope"
              accent="text-warn"
            />
            <StatCard label="Safe rate" value={statsData ? `${statsData.safe_rate}%` : "–"} testId="stat-safe-rate" accent="text-safe" />
          </section>

          <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
            {/* 3. Activity chart */}
            <Panel className="p-5" data-testid="dashboard-activity-chart">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-foreground">Scans, last 14 days</h2>
                <div className="flex gap-3 text-[11px] text-muted-foreground">
                  {(["safe", "needs_review", "unsafe"] as const).map((v) => (
                    <span key={v} className="flex items-center gap-1.5">
                      <span className={cn("size-2 rounded-sm", TONE[VERDICT_META[v].tone].dot)} />
                      {VERDICT_LABELS[v]}
                    </span>
                  ))}
                </div>
              </div>
              <div className="mt-4 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 4, right: 4, bottom: 0, left: -24 }}>
                    <CartesianGrid vertical={false} stroke="#23272F" />
                    <XAxis dataKey="label" tick={{ fill: "#9AA0A6", fontSize: 11 }} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                    <YAxis allowDecimals={false} tick={{ fill: "#9AA0A6", fontSize: 11 }} tickLine={false} axisLine={false} />
                    <Tooltip
                      cursor={{ fill: "rgba(255,255,255,0.04)" }}
                      contentStyle={{ background: "#14171C", border: "1px solid #23272F", borderRadius: 8, fontSize: 12 }}
                      labelStyle={{ color: "#E6E8EB" }}
                      formatter={(value: number, name: string) => [value, VERDICT_LABELS[name] ?? name]}
                    />
                    <Bar dataKey="safe" stackId="v" fill="#22C55E" />
                    <Bar dataKey="needs_review" stackId="v" fill="#F59E0B" />
                    <Bar dataKey="unsafe" stackId="v" fill="#EF4444" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            {/* 4. Projects */}
            <Panel className="flex flex-col p-5" data-testid="dashboard-projects">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">Projects</h2>
                {filters.project !== ALL && (
                  <button
                    type="button"
                    onClick={() => update({ project: ALL })}
                    className="text-xs text-safe hover:text-foreground"
                    data-testid="dashboard-projects-clear"
                  >
                    Show all
                  </button>
                )}
              </div>
              <ul className="mt-3 max-h-56 space-y-1 overflow-y-auto">
                {(statsData?.projects ?? []).map((p) => (
                  <li key={p.project_name}>
                    <button
                      type="button"
                      onClick={() => update({ project: p.project_name })}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors duration-150 hover:bg-secondary",
                        filters.project === p.project_name && "bg-secondary",
                      )}
                      data-testid={`project-item-${p.project_name}`}
                    >
                      <span className={cn("size-2 shrink-0 rounded-full", TONE[VERDICT_META[p.latest_verdict].tone].dot)} aria-hidden />
                      <span className="min-w-0 flex-1 truncate text-sm text-foreground">{p.project_name}</span>
                      <span className="font-mono text-xs text-muted-foreground">{p.scan_count}</span>
                      <span className="w-20 text-right text-[11px] text-muted-foreground">{relativeTime(p.last_scan_at)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>

          {/* 5. Scan log */}
          <Panel className="overflow-hidden" data-testid="dashboard-scan-log">
            <div className="flex flex-col gap-3 border-b border-border p-4 lg:flex-row lg:items-center">
              <h2 className="text-sm font-semibold text-foreground lg:mr-auto">Scan log</h2>
              <div className="relative w-full lg:w-56">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search requests"
                  className="pl-8"
                  data-testid="scan-log-search-input"
                />
              </div>
              <div className="grid grid-cols-2 gap-2 sm:flex">
                <FilterSelect
                  value={filters.project}
                  onChange={(v) => update({ project: v })}
                  labels={{ [ALL]: "All projects" }}
                  options={[ALL, ...projectNames]}
                  testId="scan-log-project-filter"
                />
                <FilterSelect
                  value={filters.source}
                  onChange={(v) => update({ source: v })}
                  labels={SOURCE_LABELS}
                  options={[ALL, "extension", "playground"]}
                  testId="scan-log-source-filter"
                  className="sm:w-36"
                />
                <FilterSelect
                  value={filters.verdict}
                  onChange={(v) => update({ verdict: v })}
                  labels={VERDICT_LABELS}
                  options={[ALL, "safe", "needs_review", "unsafe"]}
                  testId="scan-log-verdict-filter"
                  className="sm:w-36"
                />
                <FilterSelect
                  value={filters.range}
                  onChange={(v) => update({ range: v })}
                  labels={RANGE_LABELS}
                  options={[ALL, "today", "7d", "30d"]}
                  testId="scan-log-range-filter"
                  className="sm:w-36"
                />
              </div>
            </div>

            {scans.isPending ? (
              <div className="space-y-2 p-4" data-testid="scan-log-loading">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-8 animate-pulse rounded bg-secondary" />
                ))}
              </div>
            ) : scans.isError ? (
              <p className="px-5 py-10 text-center text-sm text-muted-foreground" data-testid="scan-log-error">
                Can't reach PatchProof right now. The log will refresh automatically.
              </p>
            ) : page && page.items.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-muted-foreground" data-testid="scan-log-no-results">
                No scans match these filters.
              </p>
            ) : page ? (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {["Time", "Project", "Source", "Request", "Verdict", "Issues", "Commit"].map((h) => (
                      <TableHead key={h} className="font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
                        {h}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filters.project === ALL
                    ? page.items.map((scan) => <ScanTableRow key={scan.scan_id} scan={scan} />)
                    : groupByCommit(page.items).map((group) => (
                        <Fragment key={group.key}>
                          <TableRow className="bg-background/60 hover:bg-background/60" data-testid={`commit-group-${group.key}`}>
                            <TableCell colSpan={7} className="py-2">
                              {group.commit ? (
                                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-foreground">
                                  <span className="flex items-center gap-1">
                                    <GitCommitHorizontal className="size-3.5 text-safe" /> {group.commit.slice(0, 7)}
                                  </span>
                                  {group.branch && (
                                    <span className="flex items-center gap-1 text-muted-foreground">
                                      <GitBranch className="size-3.5" /> {group.branch}
                                    </span>
                                  )}
                                  {group.message && <span className="font-sans text-muted-foreground">{group.message}</span>}
                                </span>
                              ) : (
                                <span className="text-xs font-medium text-muted-foreground">Not committed / Playground</span>
                              )}
                            </TableCell>
                          </TableRow>
                          {group.items.map((scan) => (
                            <ScanTableRow key={scan.scan_id} scan={scan} />
                          ))}
                        </Fragment>
                      ))}
                </TableBody>
              </Table>
            ) : null}

            {page && page.total > 0 && (
              <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
                <span data-testid="scan-log-total">
                  {page.total} scan{page.total === 1 ? "" : "s"} · page {filters.page} of {totalPages}
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={filters.page <= 1}
                    onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))}
                    data-testid="scan-log-prev-page"
                  >
                    <ChevronLeft /> Prev
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={filters.page >= totalPages}
                    onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))}
                    data-testid="scan-log-next-page"
                  >
                    Next <ChevronRight />
                  </Button>
                </div>
              </div>
            )}
          </Panel>
        </>
      )}
    </main>
  );
}
