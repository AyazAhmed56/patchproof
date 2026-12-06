# PatchProof

Catch when your AI coding assistant goes out of scope, makes things up, breaks tests or adds security holes.

You tell PatchProof what you asked your AI. When files change, PatchProof sends them to the PatchProof server together with the git diff, your test results and commit info. It shows the verdict, the findings and a ready-made correction prompt for your AI.

## Features

- **On by default:** scans on save. Turn it off with one click; manual scans still work.
- **Scope check:** compares the changes with what you asked the AI.
- **Supported languages:** Python, JavaScript, TypeScript, Java, C++ and C.
- **Tests:** detects and runs your tests (pytest, npm test, Maven, Gradle, CTest) during Deep Scan.
- **Results everywhere:** inline in the editor, in the Problems panel, the status bar, a pop-up and the results panel.
- **Fixes only with your approval:** a CodeLens and a Quick Fix open a diff preview. Nothing changes until you click **Accept**, and files are never saved automatically.
- **Dismiss findings:** hide a finding with an optional reason. It stays hidden in later scans and can be restored.
- **Scan history:** keeps the last 50 scans per workspace.
- **Send the correction prompt to your AI chat** in one click.

## Connect your account

1. Run **PatchProof: Connect account**, or click the status bar item and choose **Connect account**.
2. Your browser opens `<apiUrl>/settings`. Copy your key there (it starts with `pp_`).
3. Paste it into the input box in VS Code.

The key is stored in VS Code's secure storage. It isn't saved in settings or files and is never logged. It's sent with each scan in the `X-PatchProof-Key` header. To remove it, run **PatchProof: Disconnect account**.

Without a key, PatchProof doesn't send scans and asks you to connect.

## Quick start

1. Connect your account (above).
2. Press **Ctrl+Alt+P** (Mac: **Cmd+Alt+P**) and type what you asked your AI, e.g. "Add a dark mode toggle to settings".
3. Let your AI edit code and save a file. PatchProof scans it.
4. Run **PatchProof: Deep Scan** to check all changes and run your tests.

## Commands

Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and type "PatchProof". Clicking the status bar item also opens a quick menu with the main commands.

| Command | What it does |
|---|---|
| Turn PatchProof on/off | Turns scanning on save on or off. |
| Set what I asked the AI | Saves your request for this workspace (Ctrl+Alt+P / Cmd+Alt+P). |
| Scan current file | Quick-scans the open file. |
| Deep Scan (all changes + tests) | Scans all changed files (max 10, each 50 KB or less) and runs your tests. |
| Show last results | Opens the results panel (Latest and History tabs). |
| Copy correction prompt | Copies the last correction prompt. |
| Review all fixes one by one | Previews each available fix and asks Accept or Reject. |
| Scan history | Lists past scans; pick one to view it. |
| Clear scan history | Deletes the saved history. |
| Restore all dismissed findings | Shows all dismissed findings again. |
| Connect account / Disconnect account | Stores or removes your PatchProof key. |
| Open dashboard | Opens `<apiUrl>/dashboard`. |

## Settings

| Setting | Default | Description |
|---|---|---|
| `patchproof.enabled` | `true` | When off, nothing scans on save; manual commands still work. |
| `patchproof.apiUrl` | `https://ai-patch-check.emergent.host` | PatchProof server, no trailing slash. |
| `patchproof.projectName` | `""` | Project name. Empty means the workspace folder name. |
| `patchproof.scanOnSave` | `true` | Scan files when saved (2-second delay per file). |
| `patchproof.languages` | all six | Languages to scan: `python`, `javascript`, `typescript`, `java`, `cpp`, `c`. |
| `patchproof.runSemgrep` | `false` | Also run Semgrep locally (the server already runs security checks). |
| `patchproof.runRuff` | `false` | Also run Ruff locally on Python files. |
| `patchproof.testCommand` | `auto` | `auto` detects your test tool; any other value is run as-is. |
| `patchproof.pytestCommand` | `python -m pytest -q --tb=short -p no:cacheprovider` | Python test command used by `auto`. |
| `patchproof.runTestsOnSave` | `false` | Also run tests during the quick scan. |

## Supported languages

| Language | Extensions |
|---|---|
| Python | `.py` |
| JavaScript | `.js` `.jsx` `.mjs` `.cjs` |
| TypeScript | `.ts` `.tsx` |
| Java | `.java` |
| C++ | `.cpp` `.cc` `.cxx` `.hpp` `.hh` `.h` |
| C | `.c` |

Deep Scan skips `node_modules`, `dist`, `build`, `out`, `target`, `.venv`, `venv` and `__pycache__`.

If the project has an ESLint config (or ESLint in `package.json`), PatchProof also runs `npx --no-install eslint --format json` on changed JS/TS files.

## Tests (`testCommand: auto`)

PatchProof uses the first one that applies:

1. **pytest:** Python files changed and there is a `tests`/`test` folder or pytest config.
2. **`npm test --silent`:** `package.json` has a `test` script.
3. **`mvn -q test`:** `pom.xml` exists.
4. **`./gradlew test -q`** (or `gradle test -q`): `build.gradle` exists.
5. **`ctest --output-on-failure`** in `build/`: `CMakeLists.txt` and `build/` exist.

The time limit is 180 s. If the test tool is missing during Deep Scan, PatchProof offers once to open a terminal with the install command. Nothing is installed unless you click **Install now**.

## Fixes

When the server suggests a fix, you'll see **"PatchProof: fix available - Preview"** above the line, plus a Quick Fix on the underline.

1. **Preview** opens a diff.
2. **Accept** applies the change only if those lines haven't changed since the scan. The file isn't saved; save it to re-scan.
3. **Reject** changes nothing.

Fixes are disabled when viewing past scans from history.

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

All activity is logged in the **PatchProof** output channel (View → Output → PatchProof).

## License

MIT
