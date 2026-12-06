# Changelog

## 1.0.1

- Fix HTTP 422 from the server, caused by the `tool_results` format:
  - `ruff`, `semgrep` and `lint` are left out entirely when the tool is disabled or didn't run.
  - Ruff and Semgrep results are now sent as the raw JSON stdout string.
  - `tests` and `pytest` are left out when tests didn't run.
  - `tests.framework` is always one of pytest / npm / maven / gradle / ctest / custom.
- Clearer error messages:
  - Network or timeout errors say "could not reach the server … Check your internet and the patchproof.apiUrl setting."
  - HTTP 422 and other 4xx/5xx errors say "the server rejected the scan (HTTP <code>)" and log the full response body to Output > PatchProof.
  - 401 and 429 handling is unchanged.

## 1.0.0

- On/off switch (`patchproof.enabled`, "Turn PatchProof on/off"), On/Off status bar, quick menu on status bar click, one-time welcome message.
- Connect / Disconnect account: key stored in VS Code secret storage and sent as `X-PatchProof-Key`; handles 401 and 429.
- Ctrl+Alt+P / Cmd+Alt+P for "Set what I asked the AI"; tooltip shows the request.
- Languages: Python, JavaScript, TypeScript, Java, C++, C (`patchproof.languages`); `language` on every file; ESLint when configured.
- Semgrep and Ruff now off by default (the server runs them).
- Tests for each language (`patchproof.testCommand: auto`, `runTestsOnSave`), sent as `tool_results.tests`; one-time install offer.
- Commit info (`git`) on every request.
- "Send to AI chat" for the correction prompt.
- Fix previews (CodeLens, Quick Fix, diff view), applied only after Accept and only if the lines still match the scan; "Review all fixes one by one".
- Dismiss findings with a reason; remembered across scans; restore one or all.
- Scan history (last 50) with a quick pick and a History tab; clear history.
- New default server: https://ai-patch-check.emergent.host. New icon.

## 0.4.0

- Results UI: inline diagnostics, status bar verdict, warning notification with "Copy correction prompt" / "View results".
- "PatchProof Results" webview panel (verdict, scope, counts, findings by category with clickable file:line, correction prompt, full report link).
- "Show last results" and "Copy correction prompt" commands now work.

## 0.3.0

- Quick scan (on save, debounced 2 s, and "Scan current file") and Deep Scan now collect files, git diff and ruff / semgrep / pytest results and POST them to `<apiUrl>/api/scan`.
- One scan at a time; only the latest queued scan runs next.
- Missing tools are reported once per session.
- Replaced the 0.2.0 local-only Deep Scan (Problems panel / saved results); the results UI comes in the next step.

## 0.2.0

- Deep Scan: finds changed files with git (or the whole workspace if it isn't a repo), runs Semgrep and Ruff on them and runs the configured pytest command.
- Findings shown in the Problems panel; full report in the PatchProof output channel; summary notification.
- Last Deep Scan results saved in workspace state (`patchproof.lastResults`).

## 0.1.0

- Initial skeleton.
- Settings: `apiUrl`, `projectName`, `scanOnSave`, `runSemgrep`, `runRuff`, `pytestCommand`.
- Commands: Set what I asked the AI, Scan current file, Deep Scan, Show last results, Copy correction prompt, Open dashboard.
- "Set what I asked the AI" saves the request per workspace.
- "Open dashboard" opens `<apiUrl>/dashboard` in the browser.
- Status bar item and "PatchProof" output channel.
