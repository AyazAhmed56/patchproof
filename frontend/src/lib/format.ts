import type { Severity, Verdict } from "@/lib/types";

export type Tone = "safe" | "warn" | "danger" | "low";

// Literal class strings so Tailwind picks them up.
export const TONE: Record<Tone, { text: string; chip: string; banner: string; dot: string }> = {
  safe: { text: "text-safe", chip: "border-safe/30 bg-safe/10 text-safe", banner: "border-safe/40 bg-safe/[0.07]", dot: "bg-safe" },
  warn: { text: "text-warn", chip: "border-warn/30 bg-warn/10 text-warn", banner: "border-warn/40 bg-warn/[0.07]", dot: "bg-warn" },
  danger: {
    text: "text-danger",
    chip: "border-danger/30 bg-danger/10 text-danger",
    banner: "border-danger/40 bg-danger/[0.07]",
    dot: "bg-danger",
  },
  low: { text: "text-[#A1A7B0]", chip: "border-low/40 bg-low/15 text-[#A1A7B0]", banner: "border-low/40 bg-low/10", dot: "bg-low" },
};

export const VERDICT_META: Record<Verdict, { label: string; tone: Tone }> = {
  safe: { label: "SAFE", tone: "safe" },
  needs_review: { label: "NEEDS REVIEW", tone: "warn" },
  unsafe: { label: "UNSAFE", tone: "danger" },
};

export const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];

export const SEVERITY_TONE: Record<Severity, Tone> = {
  critical: "danger",
  high: "danger",
  medium: "warn",
  low: "low",
};

export function sourceLabel(source: string): string {
  return source === "extension" ? "VS Code" : "Playground";
}

export function relativeTime(iso: string, now: number = Date.now()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
