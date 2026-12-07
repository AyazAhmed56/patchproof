import type { ReactNode } from "react";
import { Panel } from "@/components/common";

const SECTIONS = [
  { id: "getting-started", title: "Getting started" },
  { id: "everyday-workflow", title: "Everyday workflow" },
  { id: "commands", title: "Commands" },
  { id: "settings", title: "Settings" },
  { id: "privacy", title: "Privacy" },
  { id: "troubleshooting", title: "Troubleshooting" },
];

const K = ({ children }: { children: ReactNode }) => (
  <code className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[13px] text-foreground">{children}</code>
);

const GETTING_STARTED: ReactNode[] = [
  <><b>Create an account:</b> Sign up on this website and log in.</>,
  <><b>Get your key:</b> Settings &gt; VS Code extension &gt; Generate key &gt; Copy. Keep it private.</>,
  <><b>Download the extension:</b> click "Download PatchProof for VS Code" on the home page.</>,
  <>
    <b>Install it:</b> in VS Code (or Cursor / Windsurf) open Extensions (<K>Ctrl+Shift+X</K>) &gt; "..." &gt; Install from VSIX &gt;
    choose patchproof.vsix. Or run: <K>code --install-extension patchproof.vsix</K>. Don't double-click the .vsix file - that only
    opens it as text.
  </>,
  <><b>Reload VS Code:</b> <K>Ctrl+Shift+P</K> &gt; "Developer: Reload Window". The status bar shows "PatchProof: On".</>,
  <>
    <b>Connect your account:</b> <K>Ctrl+Shift+P</K> &gt; "PatchProof: Connect account" &gt; paste your key. Hover over the status bar
    item: it should say Connected.
  </>,
];

const WORKFLOW: ReactNode[] = [
  <>
    <b>Open your project.</b> It must be a git repo (if not: <K>git init</K>, <K>git add .</K>, <K>git commit -m "start"</K>).
  </>,
  <>
    <b>Tell PatchProof what you asked your AI:</b> press <K>Ctrl+Alt+P</K> (or <K>Ctrl+Shift+P</K> &gt; "PatchProof: Set what I asked
    the AI") and type the task, e.g. "Add a dark mode toggle". This runs in the Command Palette, not the terminal.
  </>,
  <>Let your AI (Copilot, Cursor, Claude, ChatGPT, Emergent) change the code, then press <K>Ctrl+S</K>.</>,
  <>
    <b>PatchProof scans automatically:</b> underlines appear on the exact lines, the status bar shows Safe / n issues, and a pop-up
    offers the results.
  </>,
  <>
    <b>Open the results panel:</b> verdict, scope check, issues by type (Out of scope, Hallucinations, Regressions, Security,
    Dependencies), each with an explanation and a suggested fix.
  </>,
  <>
    <b>Fix it your way:</b>
    <ul className="mt-2 list-disc space-y-1.5 pl-5 text-muted-foreground">
      <li>Copy correction prompt, or Send to AI chat, and let your AI fix it.</li>
      <li>
        Or click "Fix available - Preview" above a line: review the diff, then Accept or Reject. Code changes only after Accept.
      </li>
      <li>Dismiss a false alarm with a reason.</li>
    </ul>
  </>,
  <>Run "PatchProof: Deep Scan" to check all changed files and run your tests.</>,
  <>See every scan on your Dashboard, by project and commit. Reports are private unless you turn on Share.</>,
];

const COMMANDS: [string, string][] = [
  ["Set what I asked the AI", "Ctrl+Alt+P"],
  ["Scan current file", ""],
  ["Deep Scan", ""],
  ["Show last results", ""],
  ["Copy correction prompt", ""],
  ["Review all fixes", ""],
  ["Scan history", ""],
  ["Turn on/off", ""],
  ["Connect / Disconnect account", ""],
  ["Open dashboard", ""],
];

const SETTINGS: [string, string][] = [
  ["Api Url", "https://ai-patch-check.emergent.host"],
  ["Enabled", "On / off"],
  ["Languages", "Python, JavaScript, TypeScript, Java, C, C++"],
  ["Test command", "auto"],
  ["Run tests on save", "On / off"],
];

const PRIVACY = [
  "Each user sees only their own scans.",
  "Reports are private unless shared.",
  "Only the changed files are sent (max 10).",
  "Your key is stored hashed on the server and in VS Code's secure storage.",
  "AI review uses Google Gemini.",
];

const TROUBLE: [string, string][] = [
  ['"Could not reach the server"', "Check Api Url and your internet."],
  ['"Connect your account" / 401', "Generate a new key in Settings and run Connect account again."],
  ['"Too many scans" / 429', "Wait a minute."],
  ["Nothing happens on save", "Check the status bar says On, the file type is supported, and the folder is a git repo."],
  [".vsix opens as text", "Close it and use Install from VSIX."],
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20" data-testid={`docs-section-${id}`}>
      <h2 className="text-xl font-semibold tracking-tight text-foreground">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Steps({ items, testId }: { items: ReactNode[]; testId: string }) {
  return (
    <ol className="space-y-4" data-testid={testId}>
      {items.map((item, i) => (
        <li key={i} className="flex gap-3">
          <span className="font-mono text-sm text-safe">{i + 1}.</span>
          <div className="min-w-0 flex-1 text-sm leading-relaxed text-foreground [&_b]:font-semibold">{item}</div>
        </li>
      ))}
    </ol>
  );
}

function Table({ head, rows, testId, mono = false }: { head: [string, string]; rows: [string, string][]; testId: string; mono?: boolean }) {
  return (
    <Panel className="overflow-x-auto">
      <table className="w-full text-left text-sm" data-testid={testId}>
        <thead>
          <tr className="border-b border-border text-xs tracking-wide text-muted-foreground uppercase">
            <th className="px-4 py-3 font-medium">{head[0]}</th>
            <th className="px-4 py-3 font-medium">{head[1]}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([a, b]) => (
            <tr key={a} className="border-b border-border last:border-0">
              <td className="px-4 py-3 align-top text-foreground">{a}</td>
              <td className={`px-4 py-3 align-top text-muted-foreground ${mono ? "font-mono text-[13px]" : ""}`}>{b || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

export default function Docs() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16" data-testid="docs-page">
      <p className="font-mono text-xs tracking-widest text-safe uppercase">Docs</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl" data-testid="docs-title">
        How to use PatchProof
      </h1>

      <Panel className="mt-8 p-5" data-testid="docs-toc">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">On this page</p>
        <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a
                href={`#${s.id}`}
                className="text-sm text-foreground transition-colors duration-150 hover:text-safe"
                data-testid={`docs-toc-${s.id}`}
              >
                {s.title}
              </a>
            </li>
          ))}
        </ul>
      </Panel>

      <div className="mt-12 space-y-14">
        <Section id="getting-started" title="Getting started">
          <Steps items={GETTING_STARTED} testId="docs-getting-started-steps" />
        </Section>
        <Section id="everyday-workflow" title="Everyday workflow">
          <Steps items={WORKFLOW} testId="docs-workflow-steps" />
        </Section>
        <Section id="commands" title="Commands">
          <p className="mb-4 text-sm text-muted-foreground">
            Run these from the Command Palette (<K>Ctrl+Shift+P</K>); each starts with "PatchProof:".
          </p>
          <Table head={["Command", "Shortcut"]} rows={COMMANDS} testId="docs-commands-table" mono />
        </Section>
        <Section id="settings" title="Settings">
          <p className="mb-4 text-sm text-muted-foreground">In VS Code Settings, search "PatchProof".</p>
          <Table head={["Setting", "Value"]} rows={SETTINGS} testId="docs-settings-table" />
        </Section>
        <Section id="privacy" title="Privacy">
          <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-foreground" data-testid="docs-privacy-list">
            {PRIVACY.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Section>
        <Section id="troubleshooting" title="Troubleshooting">
          <Table head={["Problem", "Fix"]} rows={TROUBLE} testId="docs-troubleshooting-table" />
        </Section>
      </div>
    </div>
  );
}
