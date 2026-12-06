"""Run Semgrep and Ruff on the server against the sent files (users install nothing).

Files are written to a temporary folder that is always deleted afterwards. A missing,
failing or slow tool is skipped - it never fails the scan.
"""

import asyncio
import json
import logging
import re
import shutil
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

from lib.languages import language_of
from models.scan import FileInput, Finding, ToolResults

logger = logging.getLogger(__name__)

SEMGREP_TIMEOUT = 60
RUFF_TIMEOUT = 20
CONTEXT_LIMIT = 20_000
SEMGREP_CONFIGS = {
    "python": "p/python",
    "javascript": "p/javascript",
    "typescript": "p/typescript",
    "java": "p/java",
    "c": "p/c",
    "cpp": "p/c",
}


def safe_relative_path(path: str) -> str | None:
    """Normalised relative path, or None if it escapes the folder ("..", leading "/", drive letter)."""
    p = path.replace("\\", "/").strip()
    if not p or p.startswith("/") or re.match(r"^[A-Za-z]:", p) or ".." in p.split("/"):
        return None
    parts = [part for part in p.split("/") if part not in ("", ".")]
    return "/".join(parts) or None


@dataclass
class ServerTools:
    semgrep: str | None = None  # semgrep JSON with paths relative to the sent files
    ruff_context: str | None = None  # ruff results as text, for the AI only
    findings: list[Finding] = field(default_factory=list)  # ruff F821 -> hallucination


def _binary(name: str) -> str | None:
    found = shutil.which(name)
    if found:
        return found
    venv = Path(sys.executable).parent / name
    return str(venv) if venv.exists() else None


async def _run(cmd: list[str], cwd: str, timeout: int) -> str | None:
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd, cwd=cwd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL
        )
    except OSError as exc:
        logger.warning("%s could not start: %s", Path(cmd[0]).name, exc)
        return None
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), timeout)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        logger.warning("%s timed out after %ss; skipped", Path(cmd[0]).name, timeout)
        return None
    return out.decode("utf-8", "replace")


def _relative(path: str, root: str) -> str:
    p = str(path)
    if p.startswith(root):
        p = p[len(root):]
    return p.lstrip("/").removeprefix("./")


async def _semgrep(root: str, configs: list[str]) -> str | None:
    binary = _binary("semgrep")
    if not binary:
        logger.info("semgrep not installed; skipped")
        return None
    cmd = [binary]
    for config in configs:
        cmd += ["--config", config]
    out = await _run(cmd + ["--json", "--quiet", "--metrics=off", root], root, SEMGREP_TIMEOUT)
    try:
        data = json.loads(out or "")
    except ValueError:
        logger.warning("semgrep returned no JSON; skipped")
        return None
    for item in data.get("results") or []:
        if isinstance(item, dict) and item.get("path"):
            item["path"] = _relative(item["path"], root)
    return json.dumps({"results": data.get("results") or []})


async def _ruff(root: str) -> list[dict] | None:
    binary = _binary("ruff")
    if not binary:
        logger.info("ruff not installed; skipped")
        return None
    # --isolated: ignore any ruff config inside the uploaded files.
    out = await _run([binary, "check", "--isolated", "--output-format", "json", root], root, RUFF_TIMEOUT)
    try:
        data = json.loads(out or "")
    except ValueError:
        logger.warning("ruff returned no JSON; skipped")
        return None
    return [item for item in data if isinstance(item, dict)] if isinstance(data, list) else None


def _ruff_results(items: list[dict], root: str) -> tuple[str, list[Finding]]:
    lines: list[str] = []
    findings: list[Finding] = []
    for item in items:
        path = _relative(item.get("filename") or "", root)
        row = (item.get("location") or {}).get("row")
        code = str(item.get("code") or "")
        message = str(item.get("message") or "")
        lines.append(f"{path}:{row}: {code} {message}")
        if code == "F821":
            findings.append(
                Finding(
                    category="hallucination",
                    severity="medium",
                    file=path,
                    line=row if isinstance(row, int) else None,
                    title=message or "Undefined name",
                    explanation="The code uses a name that is never defined or imported, so it will crash when this line runs. The AI may have invented it.",
                    suggested_fix="Define or import this name, or replace it with one that actually exists.",
                )
            )
    return "\n".join(lines)[:CONTEXT_LIMIT], findings


async def _nothing() -> None:
    return None


async def run_server_tools(files: list[FileInput], tool_results: ToolResults | None) -> ServerTools:
    sent_semgrep = bool(tool_results and tool_results.semgrep)
    sent_ruff = bool(
        tool_results
        and (tool_results.ruff or (tool_results.lint and tool_results.lint.tool == "ruff" and tool_results.lint.output))
    )
    languages = {language_of(f) for f in files}
    configs = sorted({SEMGREP_CONFIGS[lang] for lang in languages if lang in SEMGREP_CONFIGS})
    run_semgrep = bool(configs) and not sent_semgrep
    run_ruff = "python" in languages and not sent_ruff
    if not (run_semgrep or run_ruff):
        return ServerTools()

    root = tempfile.mkdtemp(prefix="patchproof-")
    try:
        for f in files:
            rel = safe_relative_path(f.path)
            if rel:
                dest = Path(root) / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text(f.content, encoding="utf-8")
        semgrep, ruff_items = await asyncio.gather(
            _semgrep(root, configs) if run_semgrep else _nothing(),
            _ruff(root) if run_ruff else _nothing(),
        )
    finally:
        shutil.rmtree(root, ignore_errors=True)

    result = ServerTools(semgrep=semgrep)
    if ruff_items is not None:
        result.ruff_context, result.findings = _ruff_results(ruff_items, root)
    return result
