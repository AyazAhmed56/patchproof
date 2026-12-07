import { useEffect } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Show, useClerk } from "@clerk/react";
import { LayoutDashboard, LogOut, Settings, ShieldCheck } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Toaster } from "@/components/ui/sonner";
import { useProfile } from "@/lib/useProfile";
import { cn } from "@/lib/utils";

const linkClass = (active: boolean) =>
  cn(
    "rounded-md px-2 py-1.5 text-sm transition-colors duration-150 hover:bg-secondary hover:text-foreground sm:px-3",
    active ? "text-foreground" : "text-muted-foreground",
  );

function AccountMenu() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { signOut } = useClerk();
  const { name, email, initials, imageUrl } = useProfile();

  const logOut = async () => {
    await signOut({ redirectUrl: "/" });
    queryClient.clear(); // never leak this account's cached data to the next login
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="ml-1 flex size-8 items-center justify-center overflow-hidden rounded-full border border-border bg-secondary text-xs font-semibold text-foreground transition-colors duration-150 hover:border-safe/50"
        aria-label="Account menu"
        data-testid="nav-account-menu-button"
      >
        {imageUrl ? <img src={imageUrl} alt="" className="size-full object-cover" /> : initials}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <div className="px-2 py-1.5">
          <p className="truncate text-sm font-medium text-foreground" data-testid="nav-account-name">
            {name}
          </p>
          <p className="truncate text-xs text-muted-foreground" data-testid="nav-account-email">
            {email}
          </p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate("/dashboard")} data-testid="nav-menu-dashboard">
          <LayoutDashboard /> Dashboard
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate("/settings")} data-testid="nav-menu-settings">
          <Settings /> Settings
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={logOut} data-testid="nav-menu-logout">
          <LogOut /> Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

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
          <NavLink
            to="/dashboard"
            className={({ isActive }) => cn(linkClass(isActive), "hidden sm:inline-flex")}
            data-testid="nav-dashboard-link"
          >
            Dashboard
          </NavLink>
          <NavLink
            to="/docs"
            className={({ isActive }) => cn(linkClass(isActive), "hidden sm:inline-flex")}
            data-testid="nav-docs-link"
          >
            Docs
          </NavLink>
          <Link
            to={{ pathname: "/", hash: "#download" }}
            onClick={goToDownload}
            className={cn(linkClass(false), "hidden sm:inline-flex")}
            data-testid="nav-download-link"
          >
            Download
          </Link>
          <Show when="signed-out">
            <Link to="/sign-in" className={linkClass(pathname.startsWith("/sign-in"))} data-testid="nav-login-link">
              Log in
            </Link>
            <Link to="/sign-up" className={cn(buttonVariants({ size: "sm" }), "ml-1")} data-testid="nav-signup-link">
              Sign up
            </Link>
          </Show>
          <Show when="signed-in">
            <AccountMenu />
          </Show>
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
