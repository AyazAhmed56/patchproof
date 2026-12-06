import { Routes, Route } from "react-router-dom";
import AppShell from "@/components/AppShell";
import Landing from "@/pages/Landing";
import Playground from "@/pages/Playground";
import Dashboard from "@/pages/Dashboard";
import Report from "@/pages/Report";

// One <Route> per page in src/pages; BrowserRouter already wraps this in main.tsx.
export default function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<Landing />} />
        <Route path="/playground" element={<Playground />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/report/:scanId" element={<Report />} />
      </Route>
    </Routes>
  );
}
