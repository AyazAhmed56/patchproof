import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ClerkProvider, useAuth } from "@clerk/react";
import { dark } from "@clerk/ui/themes";
import { setAuthTokenGetter } from "@/lib/api";

// Brand Clerk once: styles sign-in, sign-up, the user profile and its menus.
const appearance = {
  theme: dark,
  variables: {
    colorPrimary: "#22C55E",
    colorPrimaryForeground: "#0B0D10",
    colorBackground: "#14171C",
    colorForeground: "#E6E8EB",
    colorInput: "#0B0D10",
    colorInputForeground: "#E6E8EB",
    colorBorder: "#23272F",
    fontFamily: "'Inter Variable', ui-sans-serif, system-ui, sans-serif",
    borderRadius: "0.75rem",
  },
  captcha: { theme: "dark" as const },
};

interface ClerkConfig {
  enabled: boolean;
  publishable_key: string;
  proxy_url: string;
}

// Hands the API layer a way to fetch the current session token, so every /api call carries it.
function TokenBridge() {
  const { getToken } = useAuth();
  setAuthTokenGetter(() => getToken());
  return null;
}

// Starts Clerk from the backend's runtime config, so deploy's live keys need no rebuild.
// Must render inside <BrowserRouter> so Clerk navigates without reloading.
export default function ClerkAuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [config, setConfig] = useState<ClerkConfig | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  // Retries while the backend restarts (e.g. right after provisioning): the app's
  // Clerk components crash if they ever render without <ClerkProvider>.
  useEffect(() => {
    let cancelled = false;
    const load = async (attempt = 0) => {
      try {
        const cfg = (await (await fetch("/api/clerk/config")).json()) as ClerkConfig;
        if (cfg.enabled) {
          if (!cancelled) setConfig(cfg);
          return;
        }
      } catch {
        // backend not up yet; retry below
      }
      if (cancelled) return;
      if (attempt >= 20) {
        setUnavailable(true);
        return;
      }
      setTimeout(() => load(attempt + 1), 1500);
    };
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  if (unavailable) return <p style={{ padding: 24 }}>Sign-in is unavailable right now. Refresh the page to try again.</p>;
  if (!config) return null;
  return (
    <ClerkProvider
      publishableKey={config.publishable_key}
      proxyUrl={config.proxy_url || undefined}
      appearance={appearance}
      routerPush={(to) => navigate(to)}
      routerReplace={(to) => navigate(to, { replace: true })}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      signInFallbackRedirectUrl="/dashboard"
      signUpFallbackRedirectUrl="/dashboard"
      afterSignOutUrl="/"
    >
      <TokenBridge />
      {children}
    </ClerkProvider>
  );
}
