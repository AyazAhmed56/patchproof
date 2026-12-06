import { useEffect } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";

const linkClass = (active: boolean) =>
  cn(
    "rounded-md px-2 py-1.5 text-sm transition-colors duration-150 hover:bg-secondary hover:text-foreground sm:px-3",
    active ? "text-foreground" : "text-muted-foreground",
  );

function Nav() {
  const { pathname } = useLocation();
  // Already on "/": Link won't change the hash again, so scroll by hand.
  const goToDownload = () => {
    if (pathname === "/") document.getElementById("download")?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur-md" data-testid="top-nav">
      <nav className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
        <Link to="/" className="flex items-center gap-2 font-semibold tracking-tight text-foreground" data-testid="nav-logo-link">
          <ShieldCheck className="size-5 text-safe" aria-hidden />
          PatchProof
        </Link>
        <div className="flex items-center gap-0.5 sm:gap-1">
          <NavLink to="/playground" className={({ isActive }) => linkClass(isActive)} data-testid="nav-playground-link">
            Playground
          </NavLink>
          <NavLink to="/dashboard" className={({ isActive }) => linkClass(isActive)} data-testid="nav-dashboard-link">
            Dashboard
          </NavLink>
          <Link
            to={{ pathname: "/", hash: "#download" }}
            onClick={goToDownload}
            className={linkClass(false)}
            data-testid="nav-download-link"
          >
            Download
          </Link>
        </div>
      </nav>
    </header>
  );
}

export default function AppShell() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) window.scrollTo(0, 0);
  }, [pathname, hash]);

  return (
    <div className="min-h-svh bg-background text-foreground">
      <Nav />
      <Outlet />
      <Toaster theme="dark" />
    </div>
  );
}
