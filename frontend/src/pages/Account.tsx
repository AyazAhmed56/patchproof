import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useClerk } from "@clerk/react";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/common";
import { ApiError, apiDelete, apiPatch } from "@/lib/api";
import type { DeleteResult, MeProfile } from "@/lib/types";
import { useProfile } from "@/lib/useProfile";

function detailOf(err: unknown, fallback: string) {
  const detail = err instanceof ApiError ? (err.body as { detail?: unknown } | null)?.detail : undefined;
  return typeof detail === "string" ? detail : fallback;
}

function NameForm({ initial }: { initial: string }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(initial);
  const save = useMutation({
    mutationFn: (value: string) => apiPatch<MeProfile>("/me", { name: value }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["me", "profile"] });
      toast.success("Name updated.");
    },
    onError: (err) => toast.error(detailOf(err, "Couldn't save your name. Please try again.")),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) save.mutate(name.trim());
  };
  return (
    <form onSubmit={submit} className="space-y-2">
      <Label htmlFor="account-name">Name</Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input id="account-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} data-testid="account-name-input" />
        <Button type="submit" disabled={!name.trim() || name.trim() === initial || save.isPending} data-testid="account-save-name-button">
          {save.isPending && <Loader2 className="animate-spin" />}
          Save
        </Button>
      </div>
    </form>
  );
}

export default function Account() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { signOut } = useClerk();
  const { name, email } = useProfile();
  const [confirmText, setConfirmText] = useState("");

  const remove = useMutation({
    mutationFn: () => apiDelete<DeleteResult>("/me"),
    onSuccess: async () => {
      await signOut({ redirectUrl: "/" });
      queryClient.clear();
      navigate("/");
      toast.success("Your account was deleted.");
    },
    onError: (err) => toast.error(detailOf(err, "Couldn't delete your account. Please try again.")),
  });

  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-10 sm:px-6" data-testid="account-page">
      <h1 className="text-3xl font-semibold tracking-tight text-foreground">Account</h1>

      <Panel className="space-y-5 p-6" data-testid="account-profile-card">
        {/* key={name}: re-seed the input once the saved name loads */}
        <NameForm key={name} initial={name} />
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">Email</p>
          <p className="font-mono text-sm text-muted-foreground" data-testid="account-email">
            {email}
          </p>
        </div>
      </Panel>

      <Panel className="space-y-4 border-danger/40 p-6" data-testid="account-delete-card">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Delete account</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            This permanently deletes your account, your VS Code key and all your scans. It can't be undone.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="account-delete-confirm">Type DELETE to confirm</Label>
          <Input
            id="account-delete-confirm"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            autoComplete="off"
            className="font-mono"
            data-testid="account-delete-confirm-input"
          />
        </div>
        <Button
          variant="destructive"
          disabled={confirmText !== "DELETE" || remove.isPending}
          onClick={() => remove.mutate()}
          data-testid="account-delete-button"
        >
          {remove.isPending ? <Loader2 className="animate-spin" /> : <Trash2 />}
          Delete account
        </Button>
      </Panel>
    </main>
  );
}
