import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

/** The app's card surface: #14171C, 1px #23272F border, 12px radius. */
export function Panel({ className, ...rest }: ComponentProps<"div">) {
  return <div className={cn("rounded-[12px] border border-border bg-card", className)} {...rest} />;
}

interface CopyButtonProps {
  text: string;
  label?: string;
  copiedLabel?: string;
  testId: string;
  variant?: ComponentProps<typeof Button>["variant"];
  size?: ComponentProps<typeof Button>["size"];
  className?: string;
}

/** Copies `text`, swaps its label to "Copied!" for 2 seconds. */
export function CopyButton({
  text,
  label = "Copy",
  copiedLabel = "Copied!",
  testId,
  variant = "outline",
  size = "sm",
  className,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const onClick = async () => {
    const ok = await copyText(text);
    if (!ok) {
      toast.error("Couldn't copy automatically. Select the text and copy it by hand.");
      return;
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      onClick={onClick}
      data-testid={testId}
      aria-live="polite"
      className={cn("transition-colors duration-150", copied && "border-safe/40 text-safe", className)}
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      {copied ? copiedLabel : label}
    </Button>
  );
}

/** One-line command in a monospace box with its own copy button. */
export function CodeBox({ code, testId }: { code: string; testId: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background py-1.5 pr-1.5 pl-3">
      <code className="min-w-0 overflow-x-auto font-mono text-[13px] whitespace-nowrap text-foreground" data-testid={`${testId}-code`}>
        {code}
      </code>
      <CopyButton text={code} label="Copy" size="xs" variant="ghost" testId={`${testId}-copy-button`} className="shrink-0" />
    </div>
  );
}
