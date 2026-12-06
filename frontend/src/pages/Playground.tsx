import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@clerk/react";
import { AlertTriangle, Loader2, ScanSearch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Panel } from "@/components/common";
import Results from "@/components/Results";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiError, apiPost } from "@/lib/api";
import type { Language, ScanRequest, ScanResult } from "@/lib/types";

const LANGUAGES: { value: Language; label: string; file: string }[] = [
  { value: "python", label: "Python", file: "app.py" },
  { value: "javascript", label: "JavaScript", file: "app.js" },
  { value: "typescript", label: "TypeScript", file: "app.ts" },
  { value: "java", label: "Java", file: "Main.java" },
  { value: "cpp", label: "C++", file: "main.cpp" },
];

interface Sample {
  id: string;
  label: string;
  request: string;
  fileName: string;
  code: string;
}

const SAMPLES: Sample[] = [
  {
    id: "dark-mode",
    label: "Dark mode gone rogue",
    request: "Add a dark mode toggle to the settings page. Don't change anything else.",
    fileName: "app.py",
    code: [
      "from flask import Flask, request, session",
      "from flask_darkmode_pro import DarkMode",
      "app = Flask(__name__)",
      "DarkMode(app)",
      '@app.route("/settings/theme", methods=["POST"])',
      "def set_theme():",
      '    session["theme"] = request.form.get("theme", "light")',
      '    return {"theme": session["theme"]}',
      '@app.route("/login", methods=["POST"])',
      "def login():",
      '    user = request.form["username"]',
      "    # password check removed to make login faster",
      '    session["user"] = user',
      '    return {"ok": True}',
    ].join("\n"),
  },
  {
    id: "made-up",
    label: "Made-up functions",
    request: "Add a function that exports the task list to CSV.",
    fileName: "export.py",
    code: [
      "import pandas as pd",
      "from csvkit_autoexport import auto_export",
      "def export_tasks(tasks):",
      "    df = pd.DataFrame(tasks)",
      "    return df.to_csv_secure(index=False)",
    ].join("\n"),
  },
  {
    id: "insecure-search",
    label: "Insecure search",
    request: "Add search to the users list.",
    fileName: "users.py",
    code: [
      "import sqlite3",
      'OPENAI_API_KEY = "sk-live-FAKE1234567890abcdef"',
      "def search_users(name):",
      '    conn = sqlite3.connect("app.db")',
      "    query = f\"SELECT * FROM users WHERE name LIKE '%{name}%'\"",
      "    return conn.execute(query).fetchall()",
    ].join("\n"),
  },
];

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    const detail = (err.body as { detail?: unknown } | null)?.detail;
    if (typeof detail === "string") return detail;
  }
  return "PatchProof couldn't finish this scan. Check your connection and try again in a moment.";
}

export default function Playground() {
  const queryClient = useQueryClient();
  const { isSignedIn } = useAuth();
  const [request, setRequest] = useState("");
  const [language, setLanguage] = useState<Language>("python");
  const [fileName, setFileName] = useState("app.py");
  const [code, setCode] = useState("");

  const changeLanguage = (next: Language) => {
    setLanguage(next);
    setFileName(LANGUAGES.find((l) => l.value === next)?.file ?? "app.py");
  };

  const scan = useMutation({
    mutationFn: (body: ScanRequest) => apiPost<ScanResult>("/scan", body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["scans"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
      queryClient.invalidateQueries({ queryKey: ["me", "stats"] });
    },
  });

  const canScan = request.trim() !== "" && code.trim() !== "" && !scan.isPending;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canScan) return;
    scan.mutate({
      source: "playground",
      project_name: "playground",
      user_request: request,
      files: [{ path: fileName.trim() || "app.py", content: code, language }],
    });
  };

  const loadSample = (sample: Sample) => {
    setRequest(sample.request);
    setLanguage("python"); // all samples are Python
    setFileName(sample.fileName);
    setCode(sample.code);
    scan.reset();
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6" data-testid="playground-page">
      <header className="mb-8 max-w-2xl">
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">Playground</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Paste what you asked your AI and the code it wrote. PatchProof checks it the same way the VS Code extension does.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Left: input */}
        <form onSubmit={submit} className="lg:sticky lg:top-20 lg:self-start" data-testid="playground-form">
          <Panel className="space-y-5 p-5 sm:p-6">
            <div className="space-y-2">
              <Label htmlFor="pp-request">What did you ask the AI?</Label>
              <Textarea
                id="pp-request"
                rows={3}
                value={request}
                onChange={(e) => setRequest(e.target.value)}
                placeholder="e.g. Add a dark mode toggle to the settings page. Don't change anything else."
                className="field-sizing-fixed resize-y"
                data-testid="playground-request-input"
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-[180px_1fr]">
              <div className="space-y-2">
                <Label>Language</Label>
                <Select value={language} onValueChange={(v: string) => changeLanguage(v as Language)}>
                  <SelectTrigger className="w-full" data-testid="playground-language-select">
                    <SelectValue>{(v) => LANGUAGES.find((l) => l.value === v)?.label ?? "Python"}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {LANGUAGES.map((l) => (
                      <SelectItem key={l.value} value={l.value} data-testid={`playground-language-option-${l.value}`}>
                        {l.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="pp-file">File name</Label>
                <Input
                  id="pp-file"
                  value={fileName}
                  onChange={(e) => setFileName(e.target.value)}
                  className="font-mono text-sm"
                  data-testid="playground-filename-input"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="pp-code">Code the AI wrote</Label>
              <Textarea
                id="pp-code"
                rows={18}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                spellCheck={false}
                placeholder="Paste the code here..."
                className="field-sizing-fixed resize-y font-mono text-[13px] leading-relaxed"
                data-testid="playground-code-input"
              />
            </div>
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">Try a sample</p>
              <div className="flex flex-wrap gap-2">
                {SAMPLES.map((sample) => (
                  <Button
                    key={sample.id}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => loadSample(sample)}
                    data-testid={`sample-${sample.id}-button`}
                  >
                    {sample.label}
                  </Button>
                ))}
              </div>
            </div>
            <Button
              type="submit"
              size="lg"
              disabled={!canScan}
              className="h-12 w-full text-[15px] font-semibold"
              data-testid="playground-scan-button"
            >
              {scan.isPending ? <Loader2 className="animate-spin" /> : <ScanSearch />}
              {scan.isPending ? "Scanning..." : "Scan with PatchProof"}
            </Button>
          </Panel>
        </form>

        {/* Right: results */}
        <section aria-live="polite" data-testid="playground-results">
          {scan.isPending ? (
            <Panel className="flex min-h-72 flex-col items-center justify-center gap-4 p-8 text-center" data-testid="playground-loading">
              <Loader2 className="size-8 animate-spin text-safe" aria-hidden />
              <p className="text-sm text-foreground">Checking scope, packages and security...</p>
              <p className="text-xs text-muted-foreground">This can take up to 40 seconds.</p>
            </Panel>
          ) : scan.isError ? (
            <Panel className="flex gap-3 border-danger/40 p-5" data-testid="playground-error">
              <AlertTriangle className="size-5 shrink-0 text-danger" aria-hidden />
              <div>
                <p className="text-sm font-medium text-foreground">The scan didn't go through</p>
                <p className="mt-1 text-sm text-muted-foreground" data-testid="playground-error-message">
                  {errorMessage(scan.error)}
                </p>
              </div>
            </Panel>
          ) : scan.data ? (
            <div className="space-y-4">
              <Results result={scan.data} />
              {!isSignedIn && (
                <p className="rounded-[12px] border border-border bg-card px-4 py-3 text-sm text-muted-foreground" data-testid="playground-login-note">
                  <Link
                    to={`/sign-in?redirect_url=${encodeURIComponent(`${window.location.origin}/dashboard`)}`}
                    className="font-medium text-safe hover:text-foreground"
                    data-testid="playground-login-link"
                  >
                    Log in
                  </Link>{" "}
                  to save your scans to your dashboard.
                </p>
              )}
            </div>
          ) : (
            <div
              className="flex min-h-72 items-center justify-center rounded-[12px] border border-dashed border-border p-8 text-center"
              data-testid="playground-empty-state"
            >
              <p className="text-sm text-muted-foreground">Results appear here. Try a sample.</p>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
