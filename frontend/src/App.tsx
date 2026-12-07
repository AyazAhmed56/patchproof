import { Routes, Route } from "react-router-dom";
import AppShell from "@/components/AppShell";
import ClerkAuthProvider from "@/components/auth/ClerkAuthProvider";
import { RedirectKeepSearch, RequireAuth } from "@/components/auth/guards";
import Landing from "@/pages/Landing";
import Playground from "@/pages/Playground";
import Dashboard from "@/pages/Dashboard";
import Report from "@/pages/Report";
import Settings from "@/pages/Settings";
import Account from "@/pages/Account";
import Docs from "@/pages/Docs";
import SignInPage from "@/pages/SignIn";
import SignUpPage from "@/pages/SignUp";

// One <Route> per page in src/pages; BrowserRouter already wraps this in main.tsx.
export default function App() {
  return (
    <ClerkAuthProvider>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<Landing />} />
          <Route path="/docs" element={<Docs />} />
          <Route path="/playground" element={<Playground />} />
          <Route path="/report/:scanId" element={<Report />} />
          <Route path="/sign-in/*" element={<SignInPage />} />
          <Route path="/sign-up/*" element={<SignUpPage />} />
          {/* Spec URLs forward to the managed sign-in/sign-up (forgot/reset password live inside sign-in). */}
          <Route path="/login" element={<RedirectKeepSearch to="/sign-in" />} />
          <Route path="/signup" element={<RedirectKeepSearch to="/sign-up" />} />
          <Route path="/forgot-password" element={<RedirectKeepSearch to="/sign-in" />} />
          <Route path="/reset-password" element={<RedirectKeepSearch to="/sign-in" />} />
          <Route path="/dashboard" element={<RequireAuth><Dashboard /></RequireAuth>} />
          <Route path="/settings/*" element={<RequireAuth><Settings /></RequireAuth>} />
          <Route path="/account" element={<RequireAuth><Account /></RequireAuth>} />
        </Route>
      </Routes>
    </ClerkAuthProvider>
  );
}
