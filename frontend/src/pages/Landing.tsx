// Fill these in later.
const VSIX_DOWNLOAD_URL = "https://github.com/taiba0791/patchproof/releases/latest/download/patchproof.vsix";
const GITHUB_URL = "#";
const DEMO_VIDEO_URL = "";

import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { SiGithub } from "@icons-pack/react-simple-icons";
import { ArrowRight, Bug, Crosshair, Download, FlaskConical, Ghost, PackageX, Play, Route, ShieldAlert, ShieldX } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { CodeBox, Panel } from "@/components/common";
import { apiGet } from "@/lib/api";
import type { Stats } from "@/lib/types";
import { cn } from "@/lib/utils";

const PROBLEMS = [
  { icon: Route, title: "It wanders", body: "You asked for dark mode; it rewrote your login." },
  { icon: Ghost, title: "It makes things up", body: "Packages and functions that don't exist." },
  { icon: Bug, title: "It breaks things silently", body: "Yesterday's feature fails today." },
];

const STEPS = [
  "Tell PatchProof what you asked the AI.",
  "Save your file or run Deep Scan.",
  "PatchProof checks scope, packages, tests and security.",
  "Copy the correction prompt and paste it back to your AI.",
];

const CHECKS = [
  { icon: Crosshair, title: "Scope Guard", body: "Did the AI stick to your request?", accent: "text-warn" },
  { icon: PackageX, title: "Hallucination Check", body: "Packages and functions that don't exist.", accent: "text-danger" },
  { icon: FlaskConical, title: "Regression Detective", body: "Runs your pytest tests.", accent: "text-safe" },
  { icon: ShieldAlert, title: "Security Guard", body: "Semgrep rules for secrets, injection and unsafe code.", accent: "text-[#A1A7B0]" },
];

const fetchStats = () => apiGet<Stats>("/stats");

function scrollToDownload() {
  document.getElementById("download")?.scrollIntoView({ behavior: "smooth" });
}

/** Counts from 0 to `value` once (stats are fetched once per page load). */
function CountUp({ value, testId }: { value: number; testId: string }) {
  const [display, setDisplay] = useState(0);
  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    const duration = 1400;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      setDisplay(Math.round(value * (1 - Math.pow(1 - progress, 3))));
      if (progress < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return (
    <span className="font-mono text-lg font-semibold text-foreground tabular-nums sm:text-xl" data-testid={testId}>
      {display.toLocaleString()}
    </span>
  );
}

function SectionHeading({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <div className="max-w-2xl">
      <p className="font-mono text-xs tracking-[0.2em] text-safe uppercase">{eyebrow}</p>
      <h2 className="mt-3 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">{title}</h2>
    </div>
  );
}

function HeroPreview() {
  return (
    <Panel className="relative overflow-hidden p-0 shadow-2xl shadow-black/40" data-testid="hero-preview-card" aria-hidden>
      <div className="flex items-center gap-1.5 border-b border-border px-4 py-3">
        <span className="size-2.5 rounded-full bg-[#2A2F38]" />
        <span className="size-2.5 rounded-full bg-[#2A2F38]" />
        <span className="size-2.5 rounded-full bg-[#2A2F38]" />
        <span className="ml-3 font-mono text-xs text-muted-foreground">app.py · PatchProof</span>
      </div>
      <div className="space-y-3 p-4">
        <div className="rounded-lg border border-danger/40 bg-danger/[0.07] p-3">
          <div className="flex items-center gap-2 font-mono text-xs font-bold tracking-[0.18em] text-danger">
            <ShieldX className="size-4" /> UNSAFE
          </div>
          <p className="mt-1.5 text-sm text-foreground/90">You asked for a dark mode toggle. The AI also removed the password check from login.</p>
        </div>
        {[
          { sev: "high", tone: "border-danger/30 bg-danger/10 text-danger", title: "Package does not exist", where: "app.py:2" },
          { sev: "critical", tone: "border-danger/30 bg-danger/10 text-danger", title: "Password check removed from login()", where: "app.py:12" },
          { sev: "medium", tone: "border-warn/30 bg-warn/10 text-warn", title: "Edited a function you didn't ask about", where: "app.py:9" },
        ].map((row) => (
          <div key={row.title} className="flex items-center gap-2 rounded-lg border border-border bg-background/60 px-3 py-2">
            <span className={cn("rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase", row.tone)}>{row.sev}</span>
            <span className="min-w-0 flex-1 truncate text-sm text-foreground">{row.title}</span>
            <span className="hidden font-mono text-[11px] text-muted-foreground sm:inline">{row.where}</span>
          </div>
        ))}
        <div className="rounded-lg border border-border bg-background p-3 font-mono text-[12px] leading-relaxed text-muted-foreground">
          <span className="text-safe">1.</span> Restore the password check in login() in app.py.
          <br />
          <span className="text-safe">2.</span> Keep the theme toggle; remove flask_darkmode_pro.
        </div>
      </div>
    </Panel>
  );
}

export default function Landing() {
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [hash]);

  const stats = useQuery({
    queryKey: ["stats"],
    queryFn: fetchStats,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const apiUrl = typeof window !== "undefined" ? window.location.origin : "";

  return (
    <main data-testid="landing-page">
      {/* 1. Hero */}
      <section className="relative overflow-hidden border-b border-border">
        <div className="pp-grid pointer-events-none absolute inset-0" aria-hidden />
        <div
          className="pointer-events-none absolute -top-40 -left-40 size-[520px] rounded-full bg-safe/[0.08] blur-3xl"
          aria-hidden
        />
        <div className="relative mx-auto grid max-w-6xl gap-12 px-4 pt-16 pb-20 sm:px-6 sm:pt-24 lg:grid-cols-[1.15fr_1fr] lg:items-center lg:gap-16">
          <div>
            <h1
              className="text-4xl leading-[1.08] font-semibold tracking-tight text-foreground sm:text-5xl lg:text-[3.4rem]"
              data-testid="hero-headline"
            >
              Your AI writes the code. <span className="text-safe">PatchProof checks it</span> before you trust it.
            </h1>
            <p className="mt-6 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg" data-testid="hero-subheadline">
              A VS Code extension that catches when your AI coding assistant goes out of scope, makes things up, breaks your
              tests or adds security holes, then gives you the exact prompt to pull it back on track.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link
                to="/playground"
                className={cn(buttonVariants({ size: "lg" }), "h-11 px-5 text-[15px] transition-transform duration-150 hover:-translate-y-0.5")}
                data-testid="hero-try-playground-button"
              >
                Try it in your browser <ArrowRight />
              </Link>
              <Button
                variant="outline"
                size="lg"
                onClick={scrollToDownload}
                className="h-11 px-5 text-[15px]"
                data-testid="hero-download-button"
              >
                <Download /> Download for VS Code
              </Button>
            </div>
            <p className="mt-6 max-w-lg text-xs leading-relaxed text-muted-foreground" data-testid="hero-compat-note">
              Works with code from Copilot, Cursor, Claude, ChatGPT and Emergent. Runs in VS Code, Cursor and Windsurf.
            </p>
            <p className="mt-2 font-mono text-xs text-safe" data-testid="hero-languages-note">
              Supports Python, JavaScript, TypeScript, Java and C/C++
            </p>
          </div>
          <HeroPreview />
        </div>
      </section>

      {/* 2. Demo video */}
      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
        <div className="aspect-video w-full overflow-hidden rounded-2xl border border-border bg-card" data-testid="demo-video">
          {DEMO_VIDEO_URL ? (
            <iframe
              src={DEMO_VIDEO_URL}
              title="PatchProof demo video"
              className="size-full"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
              data-testid="demo-video-iframe"
            />
          ) : (
            <div className="flex size-full flex-col items-center justify-center gap-3 text-muted-foreground">
              <span className="flex size-14 items-center justify-center rounded-full border border-border bg-background">
                <Play className="size-5" />
              </span>
              <p className="text-sm" data-testid="demo-video-placeholder">
                Demo video coming soon
              </p>
            </div>
          )}
        </div>
      </section>

      {/* 3. The problem */}
      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6" data-testid="problem-section">
        <SectionHeading eyebrow="The problem" title="AI assistants are fast. They're not careful." />
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {PROBLEMS.map(({ icon: Icon, title, body }, i) => (
            <Panel
              key={title}
              className={cn("p-6 transition-colors duration-200 hover:border-[#343A45]", i === 1 && "md:translate-y-6")}
              data-testid={`problem-card-${i + 1}`}
            >
              <Icon className="size-5 text-danger" aria-hidden />
              <h3 className="mt-4 text-lg font-semibold text-foreground">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
            </Panel>
          ))}
        </div>
      </section>

      {/* 4. How it works */}
      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6" data-testid="how-it-works-section">
        <SectionHeading eyebrow="How it works" title="Four steps, about a minute." />
        <ol className="mt-10 grid gap-px overflow-hidden rounded-[12px] border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((step, i) => (
            <li key={step} className="bg-card p-6" data-testid={`how-step-${i + 1}`}>
              <span className="font-mono text-sm text-safe">{String(i + 1).padStart(2, "0")}</span>
              <p className="mt-3 text-[15px] leading-relaxed text-foreground">{step}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* 5. Four checks */}
      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6" data-testid="checks-section">
        <SectionHeading eyebrow="Four checks in one" title="Every change, checked four ways." />
        <div className="mt-10 grid gap-4 sm:grid-cols-2">
          {CHECKS.map(({ icon: Icon, title, body, accent }, i) => (
            <Panel key={title} className="flex gap-4 p-6 transition-colors duration-200 hover:border-[#343A45]" data-testid={`check-card-${i + 1}`}>
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-background">
                <Icon className={cn("size-5", accent)} aria-hidden />
              </span>
              <div>
                <h3 className="text-base font-semibold text-foreground">{title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{body}</p>
              </div>
            </Panel>
          ))}
        </div>
      </section>

      {/* 6. Live counter strip (hidden if /api/stats fails) */}
      {stats.data && !stats.isError && (
        <section className="border-y border-border bg-card/60" data-testid="stats-strip">
          <div className="mx-auto flex max-w-6xl flex-wrap items-baseline justify-center gap-x-4 gap-y-3 px-4 py-6 text-sm text-muted-foreground sm:px-6">
            <span className="flex items-baseline gap-2">
              <CountUp value={stats.data.total_scans} testId="stats-total-scans" /> scans run
            </span>
            <span aria-hidden>·</span>
            <span className="flex items-baseline gap-2">
              <CountUp value={stats.data.total_issues} testId="stats-total-issues" /> issues caught
            </span>
            <span aria-hidden>·</span>
            <span className="flex items-baseline gap-2">
              <CountUp value={stats.data.hallucinations_caught} testId="stats-hallucinations" /> hallucinations caught
            </span>
            <span aria-hidden>·</span>
            <span className="flex items-baseline gap-2">
              <CountUp value={stats.data.out_of_scope_caught} testId="stats-out-of-scope" /> out-of-scope changes caught
            </span>
          </div>
        </section>
      )}

      {/* 7. Who it's for */}
      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6" data-testid="audience-section">
        <p className="font-mono text-xs tracking-[0.2em] text-safe uppercase">Who it's for</p>
        <p className="mt-4 max-w-3xl text-2xl leading-snug font-medium tracking-tight text-foreground sm:text-3xl">
          Vibe coders and developers who ship AI-written code and don't have time to read every diff.
        </p>
      </section>

      {/* 8. Download */}
      <section id="download" className="scroll-mt-20 mx-auto max-w-6xl px-4 pb-24 sm:px-6" data-testid="download-section">
        <Panel className="grid gap-10 p-6 sm:p-10 lg:grid-cols-[1fr_1.4fr]">
          <div>
            <SectionHeading eyebrow="Download" title="Get PatchProof for VS Code" />
            <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
              Install the extension, point it at this site, and every save gets checked.
            </p>
            <a
              href={VSIX_DOWNLOAD_URL}
              className={cn(buttonVariants({ size: "lg" }), "mt-6 h-11 px-5 text-[15px]")}
              data-testid="download-vsix-button"
            >
              <Download /> Download PatchProof for VS Code (.vsix)
            </a>
          </div>
          <ol className="space-y-5" data-testid="install-steps">
            <li className="flex gap-3">
              <span className="font-mono text-sm text-safe">1.</span>
              <p className="text-sm leading-relaxed text-foreground">Download the .vsix file.</p>
            </li>
            <li className="flex gap-3">
              <span className="font-mono text-sm text-safe">2.</span>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-sm leading-relaxed text-foreground">
                  In VS Code or Cursor: Extensions panel &gt; "..." menu &gt; "Install from VSIX..." and pick the file. Or run:
                </p>
                <CodeBox code="code --install-extension patchproof.vsix" testId="install-step-2" />
              </div>
            </li>
            <li className="flex gap-3">
              <span className="font-mono text-sm text-safe">3.</span>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-sm leading-relaxed text-foreground">
                  In Settings, search "PatchProof" and set Api Url to this website's address.
                </p>
                <CodeBox code={apiUrl} testId="install-step-3" />
              </div>
            </li>
            <li className="flex gap-3">
              <span className="font-mono text-sm text-safe">4.</span>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-sm leading-relaxed text-foreground">For full checks:</p>
                <CodeBox code="pip install semgrep ruff pytest" testId="install-step-4" />
              </div>
            </li>
            <li className="flex gap-3">
              <span className="font-mono text-sm text-safe">5.</span>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-sm leading-relaxed text-foreground">
                  Open a Python project in a git repo, run "PatchProof: Set what I asked the AI", then save a file.
                </p>
                <CodeBox code="PatchProof: Set what I asked the AI" testId="install-step-5" />
              </div>
            </li>
          </ol>
        </Panel>
      </section>

      {/* 9. Footer */}
      <footer className="border-t border-border" data-testid="site-footer">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-3 px-4 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:px-6">
          <p data-testid="footer-credit">Built on Emergent · Analysis powered by Gemini</p>
          <a
            href={GITHUB_URL}
            className="inline-flex items-center gap-2 transition-colors duration-150 hover:text-foreground"
            data-testid="footer-github-link"
          >
            <SiGithub size={16} /> GitHub
          </a>
        </div>
      </footer>
    </main>
  );
}
