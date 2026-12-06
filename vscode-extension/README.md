# PatchProof

Catch when your AI coding assistant goes out of scope, makes things up, breaks tests or adds security holes.

PatchProof checks the changes your AI assistant makes against what you actually asked it to do, and reports anything suspicious.

> Status: 0.1.0 skeleton. Settings, commands, status bar and output log are in place. Scanning commands show "Coming soon" for now.

## Commands

Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and type "PatchProof":

| Command | What it does |
|---|---|
| PatchProof: Set what I asked the AI | Saves your request for this workspace. Changes are checked against it. |
| PatchProof: Scan current file | Scans the open file (coming soon). |
| PatchProof: Deep Scan (all changes + tests) | Scans all changes and runs tests (coming soon). |
| PatchProof: Show last results | Shows the latest scan results (coming soon). |
| PatchProof: Copy correction prompt | Copies a prompt you can give your AI to fix the issues (coming soon). |
| PatchProof: Open dashboard | Opens `<apiUrl>/dashboard` in your browser. |

The **$(shield) PatchProof** item on the left of the status bar runs "Show last results".
All activity is logged in the **PatchProof** output channel (View → Output → PatchProof).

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
