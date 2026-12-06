import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserProfile } from "@clerk/react";
import { AlertTriangle, ArrowRight, KeyRound, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CodeBox, Panel } from "@/components/common";
import ConfirmDialog from "@/components/ConfirmDialog";
import { apiGet, apiPost } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import type { ApiKeyInfo, NewApiKey } from "@/lib/types";

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function VsCodeKeySection() {
  const queryClient = useQueryClient();
  const [newKey, setNewKey] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const keyInfo = useQuery({ queryKey: ["me", "key"], queryFn: () => apiGet<ApiKeyInfo>("/me/key") });

  const generate = useMutation({
    mutationFn: () => apiPost<NewApiKey>("/me/key"),
    onSuccess: (res) => {
      setNewKey(res.key);
      setConfirmOpen(false);
      queryClient.invalidateQueries({ queryKey: ["me", "key"] });
    },
    onError: () => toast.error("Couldn't create a key. Please try again."),
  });

  const info = keyInfo.isError ? undefined : keyInfo.data;

  return (
    <Panel className="p-6" data-testid="vscode-key-section">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-background">
          <KeyRound className="size-4 text-safe" aria-hidden />
        </span>
        <div>
          <h2 className="text-lg font-semibold text-foreground">VS Code extension</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            In VS Code run 'PatchProof: Connect account' and paste this key.
          </p>
        </div>
      </div>

      <div className="mt-5 space-y-4">
        {newKey && (
          <div className="space-y-2 rounded-lg border border-safe/30 bg-safe/[0.06] p-4" data-testid="vscode-new-key">
            <p className="text-sm font-medium text-foreground">Your new key</p>
            <CodeBox code={newKey} testId="vscode-key" />
            <p className="flex items-center gap-1.5 text-xs text-warn">
              <AlertTriangle className="size-3.5" aria-hidden /> Copy it now. For your security it won't be shown again.
            </p>
          </div>
        )}

        {keyInfo.isPending ? (
          <div className="h-9 w-64 animate-pulse rounded-md bg-secondary" />
        ) : info?.has_key ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground" data-testid="vscode-key-status">
              Connected key created on {info.created_at ? formatDate(info.created_at) : "unknown date"}, last used{" "}
              {info.last_used_at ? relativeTime(info.last_used_at) : "never"}
            </p>
            <Button variant="outline" onClick={() => setConfirmOpen(true)} data-testid="vscode-regenerate-key-button">
              <RefreshCw /> Regenerate
            </Button>
          </div>
        ) : (
          <Button onClick={() => generate.mutate()} disabled={generate.isPending} data-testid="vscode-generate-key-button">
            <KeyRound /> Generate key
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Regenerate your key?"
        description="Your current key stops working immediately. You'll need to paste the new key into VS Code."
        confirmLabel="Regenerate key"
        onConfirm={() => generate.mutate()}
        pending={generate.isPending}
        testId="regenerate-key-dialog"
      />
    </Panel>
  );
}

export default function Settings() {
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-10 sm:px-6" data-testid="settings-page">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-foreground">Settings</h1>
          <p className="mt-2 text-sm text-muted-foreground">Connect VS Code and manage your password and sign-in.</p>
        </div>
        <Link to="/account" className="inline-flex items-center gap-1 text-sm text-safe hover:text-foreground" data-testid="settings-account-link">
          Account details <ArrowRight className="size-4" />
        </Link>
      </header>

      <VsCodeKeySection />

      <section className="space-y-3" data-testid="security-section">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Password & security</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Change your password under Security (you'll need your current password).
          </p>
        </div>
        <div className="overflow-x-auto">
          <UserProfile routing="hash" />
        </div>
      </section>
    </main>
  );
}
