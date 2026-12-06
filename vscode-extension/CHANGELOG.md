# Changelog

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
