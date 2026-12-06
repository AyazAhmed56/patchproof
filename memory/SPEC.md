# PatchProof — spec

PatchProof reviews code changes written by AI coding assistants and reports scope creep,
hallucinations, regressions, security and dependency issues, plus a "correction prompt"
the user pastes back into their AI.

## Endpoints (all on api_router under /api, CORS any origin, no auth)
- `POST /api/scan` — body `{source: extension|playground, project_name, user_request*, files* [{path, content}] (max 10, content cut to 50k chars), git_diff (cut to 30k), tool_results {ruff, semgrep, pytest {ran, passed, failed, failed_tests, output}}}`.
  400 if user_request/files missing or empty, or more than 10 files. Returns `{scan_id, report_url, verdict, summary, scope, findings, correction_prompt, counts}`.
- `GET /api/scans/{scan_id}` — saved result + user_request, project_name, source, created_at, file_paths. 404 if missing.
- `GET /api/scans?project_name=` — latest 50: scan_id, project_name, source, verdict, counts, user_request (120 chars), created_at.
- `GET /api/stats` — total_scans, total_issues (all findings), hallucinations_caught (hallucination findings), out_of_scope_caught (scans with scope.status out_of_scope).

## Engine (backend/lib/scan_engine.py)
- A `lib/package_check.py`: ast/regex imports of .py files -> PyPI existence (404 = hallucination/high); requirements.txt `name==version` -> PyPI + OSV (vulns = dependency/high). 5 s timeout, concurrent, in-memory cache, network errors skipped.
- B `lib/tool_findings.py`: semgrep JSON results -> security findings; pytest failures -> regression/high per test. ruff is AI context only.
- C `lib/ai_review.py`: official google-genai SDK, `GEMINI_API_KEY`, `GEMINI_MODEL` (default gemini-2.5-flash), JSON output (response_mime_type application/json), answer budget 2000 tokens + thinking capped at 1024, 60 s timeout. On missing key/error/bad JSON: scope.status unknown, summary "AI review unavailable", fallback correction prompt from A+B findings.
- Merge: ids f1.., sorted critical>high>medium>low; verdict unsafe (critical/high) / needs_review (medium or out_of_scope) / safe.

## Data
Mongo collection `scans`: scan_id (10-char a-z0-9, unique), created_at (UTC), request fields (source, project_name, user_request, files, git_diff, tool_results) and result fields (verdict, summary, scope, findings, correction_prompt, counts). report_url = PUBLIC_APP_URL + "/report/<scan_id>" (relative if empty), computed on read.

## Auth & ownership (Emergent-managed Clerk)
- Sign in/up at /sign-in and /sign-up (Clerk components, email+password and Google). /login, /signup, /forgot-password, /reset-password redirect there (Clerk's sign-in has "Forgot password?"). Change password: Clerk <UserProfile/> on /settings.
- Frontend sends `Authorization: Bearer <Clerk token>` on every /api call (lib/api.ts token getter set by ClerkAuthProvider). Backend `clerk_auth.require_user`; `lib/auth.optional_user_id` for optional auth.
- Protected pages: /dashboard, /settings, /account (RequireAuth -> /sign-in?redirect_url=...).
- VS Code key: `pp_` + 32 random bytes, sha256 hash in `api_keys` (one per user; regenerate replaces). Header `X-PatchProof-Key`.
- POST /api/scan owner: valid key -> key user; else session -> user; else anonymous (owner_id null). source=extension without valid key -> 401. Rate limit 20/min + 300/day per user or IP (`scan_rate`, TTL) -> 429.
- GET /api/scans/{id}: owner always; others 404 unless `shared` or ownerless. PATCH /api/scans/{id}/share, DELETE /api/scans/{id} (owner only).
- GET /api/scans (login): own scans, filters project_name, source, verdict, since, q, page, page_size -> {items,total,page,page_size}. Optional request fields git_commit, git_branch, git_commit_message.
- /api/me (GET/PATCH name, DELETE account = scans + keys + users doc + Clerk user), /api/me/key (GET info, POST generate), /api/me/stats?tz= (totals, safe_rate, last_scan_at, 14-day activity by verdict, projects).

## Hardening + multi-language (latest)
- Body > 1 MB -> 413 (Content-Length check, server.py middleware). Unhandled errors -> 500 {"detail": "Something went wrong, please try again."}, logged server-side (path only).
- Caps: 10 files, 50k chars/file, 30k diff, 4k test output (pytest/tests), 2k user_request. Paths with ".." or leading "/" -> 400. Scan IDs = token_urlsafe(12) (16 chars). 429 detail "Too many scans, try again in a minute."
- Optional request fields: files[].language (guessed from extension), tool_results.lint {tool, output}, tool_results.tests (treated like pytest, wins over it), git {commit, branch, commit_message, has_uncommitted_changes} (stored + returned; flat git_* still accepted).
- tool_results is lenient: ruff/semgrep/lint accept a string or an object (`ran: false` ignored, `results` used); tests/pytest ignored unless `ran` is true, unknown framework → "custom". Unknown fields are ignored. GET /health and /api/health → {"status":"ok"}.
- lib/server_tools.py: writes files to a temp dir, runs semgrep (p/python|javascript|typescript|java|c, 60 s) and ruff (--isolated, 20 s) unless the request sent them; F821 -> hallucination/medium; other ruff -> AI context. Temp dir always removed.
- lib/package_check.py: PyPI + npm (imports/require/package.json) + OSV (PyPI, npm, Maven from pom.xml).
- AI prompt: tagged <user_request>/<user_code path language>/<git_diff>/<tool_output>, numbered lines; findings validated (file in sent files, line in range, valid category/severity) and `fix` {file,start_line,end_line,replacement} range-checked; "Prompt injection attempt" forced to security/medium. Verdict always server-computed.
- Login attempt limits are Clerk's own (not configurable in app code).

## Config (backend/.env placeholders)
GEMINI_API_KEY, GEMINI_MODEL, PUBLIC_APP_URL. Clerk keys are platform-managed.

## Frontend (dark dev-tool theme, Inter + JetBrains Mono via @fontsource, no auth)
- Shell `components/AppShell.tsx`: sticky nav (PatchProof logo, Playground, Dashboard, Download -> /#download) + Toaster.
- `components/Results.tsx`: reusable render of a /api/scan response (verdict banner, scope card, count chips, findings grouped by category, correction prompt + copy, "Open full report" link hidden on /report).
- `/` Landing (constants VSIX_DOWNLOAD_URL, GITHUB_URL, DEMO_VIDEO_URL at top of pages/Landing.tsx; stats strip from /api/stats, hidden on error).
- `/playground`: request + file name + code, 3 samples, POST /api/scan.
- `/report/:scanId`: GET /api/scans/{id}; "Report not found" on 404; copy report link.
- `/dashboard`: GET /api/scans (+ ?project_name filter), polls every 10 s, rows link to /report/<id>.
