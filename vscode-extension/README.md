# PatchProof

Catch when your AI coding assistant goes out of scope, makes things up, breaks tests or adds security holes.

PatchProof checks the changes your AI assistant makes against what you actually asked it to do, and reports anything suspicious.

> Status: 0.2.0. Deep Scan works locally. Scan current file, Show last results and Copy correction prompt still show "Coming soon".

## Commands

Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and type "PatchProof":

| Command | What it does |
|---|---|
| PatchProof: Set what I asked the AI | Saves your request for this workspace. Changes are checked against it. |
| PatchProof: Scan current file | Scans the open file (coming soon). |
| PatchProof: Deep Scan (all changes + tests) | Checks all changed files with Semgrep and Ruff and runs your tests (see below). |
| PatchProof: Show last results | Shows the latest scan results (coming soon). |
| PatchProof: Copy correction prompt | Copies a prompt you can give your AI to fix the issues (coming soon). |
| PatchProof: Open dashboard | Opens `<apiUrl>/dashboard` in your browser. |

The **$(shield) PatchProof** item on the left of the status bar runs "Show last results".
All activity is logged in the **PatchProof** output channel (View → Output → PatchProof).

## Deep Scan

Runs on your machine (nothing is sent to the server yet):

1. **Changed files** — uses git: everything changed since the last commit (`git diff HEAD`) plus new untracked files (respecting `.gitignore`). Deleted files are skipped. If the folder is not a git repo, the whole workspace is scanned. If the repo has no commits yet, all files count as changed.
2. **Security (Semgrep)** — `semgrep scan --config p/default --metrics off` on the changed files. Needs `pip install semgrep` and internet access to download the rules.
3. **Lint (Ruff)** — `ruff check` on the changed `.py` files. Uses `ruff`, or `python -m ruff` if it's not on PATH. Needs `pip install ruff`.
4. **Tests** — runs `patchproof.pytestCommand` in the workspace folder. Needs pytest.

Results:
- Semgrep and Ruff findings appear in the **Problems** panel (source "PatchProof (semgrep/ruff)").
- A full report (your request, changed files, diff stat, findings, failing tests and output tail) is written to the PatchProof output channel.
- A notification summarises the counts, with "Show details" and "Open Problems" buttons.
- Results are saved per workspace for "Show last results".

A missing tool is reported as "not-installed" and doesn't stop the rest of the scan. If you haven't set your request yet, Deep Scan asks for it first.
Time limits: Semgrep 5 min, Ruff 2 min, tests 10 min.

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
