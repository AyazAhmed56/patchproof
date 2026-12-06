# PatchProof

Catch when your AI coding assistant goes out of scope, makes things up, breaks tests or adds security holes.

PatchProof checks the changes your AI assistant makes against what you actually asked it to do, and reports anything suspicious.

> Status: 0.3.0. Quick scan and Deep Scan send results to the PatchProof server. Show last results and Copy correction prompt still show "Coming soon".

## Commands

Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and type "PatchProof":

| Command | What it does |
|---|---|
| PatchProof: Set what I asked the AI | Saves your request for this workspace. Changes are checked against it. |
| PatchProof: Scan current file | Quick-scans the open Python file. |
| PatchProof: Deep Scan (all changes + tests) | Checks all changed Python files with Ruff and Semgrep, runs your tests and sends everything to the server. |
| PatchProof: Show last results | Shows the latest scan results (coming soon). |
| PatchProof: Copy correction prompt | Copies a prompt you can give your AI to fix the issues (coming soon). |
| PatchProof: Open dashboard | Opens `<apiUrl>/dashboard` in your browser. |

The **$(shield) PatchProof** item on the left of the status bar runs "Show last results".
All activity is logged in the **PatchProof** output channel (View → Output → PatchProof).

## How scanning works

Python files only. Results are sent to the PatchProof server at `<apiUrl>/api/scan`.

- **Quick scan** (on save, debounced 2 s per file, or "Scan current file"): the file content, `git diff HEAD -- <file>`, `ruff check` (20 s) and `semgrep --config p/python` (60 s). No tests.
- **Deep Scan**: up to 10 changed `.py` files (from `git diff --name-only HEAD` plus untracked files, each 50 KB or less), the full `git diff HEAD`, ruff and semgrep on those files, and your `patchproof.pytestCommand` (120 s).
- Only one scan runs at a time. If a scan is already running, only the newest queued scan runs after it.
- A missing tool (ruff / semgrep / pytest / git) is reported once per session and the scan continues without it. Install them with `pip install semgrep ruff pytest`.
- If the server can't be reached, you'll see a message asking you to check `patchproof.apiUrl`. Details are in the PatchProof output channel.

## Settings

| Setting | Default | Description |
|---|---|---|
| `patchproof.apiUrl` | `https://REPLACE-ME.emergent.host` | Base URL of the PatchProof server, no trailing slash. |
| `patchproof.projectName` | `""` | Project name. Empty means the workspace folder name. |
| `patchproof.scanOnSave` | `true` | Scan files automatically when saved. |
| `patchproof.runSemgrep` | `true` | Run Semgrep security checks (if installed). |
| `patchproof.runRuff` | `true` | Run Ruff lint checks on Python files (if installed). |
| `patchproof.pytestCommand` | `python -m pytest -q --tb=short -p no:cacheprovider` | Test command used by Deep Scan. |

## Build and install from a .vsix

Requirements: Node.js 18+ and npm.

```bash
cd vscode-extension
npm install
npm run compile
npm run package        # creates patchproof.vsix
```

Install it in VS Code:

- Command line: `code --install-extension patchproof.vsix`
- Or in VS Code: Extensions view → `...` menu → **Install from VSIX...** → pick `patchproof.vsix`.

Then reload the window and set `patchproof.apiUrl` to your PatchProof server.

## License

MIT
