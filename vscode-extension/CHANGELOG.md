# Changelog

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
