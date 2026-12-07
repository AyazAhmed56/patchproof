# PatchProof

**Your AI writes the code. PatchProof checks it before you trust it.**

PatchProof catches when an AI coding assistant goes out of scope, makes up packages or functions, breaks tests, or adds security holes, then gives you a correction prompt to paste back into your AI.

- **Live website (built and hosted on Emergent):** https://ai-patch-check.emergent.host
- **VS Code extension:** download `patchproof.vsix` from [Releases](https://github.com/AyazAhmed56/patchproof/releases/latest), then VS Code → Extensions → "..." → Install from VSIX → "PatchProof: Connect account".

## Repository layout
- `frontend/` + `backend/`: website and server (FastAPI), built on Emergent
- `vscode-extension/`: VS Code extension (TypeScript), code written with Emergent
- Full extension commit history: branch `extension` (also https://github.com/taiba0791/PatchProof)

## Features
- Scope check against what you asked the AI
- Made-up packages proven via PyPI / npm; vulnerable versions via OSV
- Regression check with your project's own tests; Semgrep security rules
- Gemini AI review, verdict (Safe / Needs review / Unsafe) and correction prompt
- Fix preview line by line with Accept / Reject; dismiss findings; scan history
- Accounts with a private dashboard per user; only changed files are sent
- Python, JavaScript, TypeScript, Java, C, C++ in VS Code, Cursor and Windsurf

## Team StackGuardians
Taiba Shaikh · Ayaz Ahmed Siddiqui · Alihana Memon
