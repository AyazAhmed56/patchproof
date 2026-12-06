"""Runs step A (package check), B (tool results) and C (AI review), then merges them into one verdict."""

import asyncio
import logging
from dataclasses import dataclass

from lib.ai_review import review_with_ai
from lib.package_check import check_packages
from lib.server_tools import ServerTools, run_server_tools
from lib.tool_findings import tool_findings
from models.scan import Counts, FileInput, Finding, Scope, ToolResults

logger = logging.getLogger(__name__)

SEVERITY_ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3}
AI_UNAVAILABLE = "AI review unavailable"
MAX_PROMPT_ITEMS = 8


@dataclass
class EngineResult:
    verdict: str
    summary: str
    scope: Scope
    findings: list[Finding]
    correction_prompt: str
    counts: Counts


def fallback_correction_prompt(findings: list[Finding]) -> str:
    """A plain correction prompt built from findings, used when the AI review is unavailable."""
    if not findings:
        return "PatchProof's automatic checks found no problems in your last change, so it looks good. Keep it as it is."
    lines = ["PatchProof found problems in your last change. Please fix them:"]
    for i, f in enumerate(findings[:MAX_PROMPT_ITEMS], start=1):
        where = f"{f.file}:{f.line}" if f.file and f.line else f.file
        action = f.suggested_fix or f.explanation
        lines.append(f"{i}. {f.title}" + (f" in {where}" if where else "") + (f": {action}" if action else "."))
    if len(findings) > MAX_PROMPT_ITEMS:
        lines.append(f"Also fix the {len(findings) - MAX_PROMPT_ITEMS} other issue(s) PatchProof reported.")
    lines.append("Keep all your other changes as they are.")
    return "\n".join(lines)


async def _safe_package_check(files: list[FileInput]) -> list[Finding]:
    try:
        return await check_packages(files)
    except Exception:  # the package check must never fail the scan
        logger.exception("Package check failed; continuing without it")
        return []


async def _safe_server_tools(files: list[FileInput], tool_results: ToolResults | None) -> ServerTools:
    try:
        return await run_server_tools(files, tool_results)
    except Exception:  # Semgrep/Ruff must never fail the scan
        logger.exception("Server Semgrep/Ruff failed; continuing without them")
        return ServerTools()


async def run_engine(
    user_request: str,
    files: list[FileInput],
    git_diff: str | None,
    tool_results: ToolResults | None,
) -> EngineResult:
    package, server = await asyncio.gather(_safe_package_check(files), _safe_server_tools(files, tool_results))
    # Server Semgrep/Ruff output fills in only what the request didn't already send.
    updates = {k: v for k, v in {"semgrep": server.semgrep, "ruff": server.ruff_context}.items() if v}
    effective = (tool_results or ToolResults()).model_copy(update=updates)
    detected = package + server.findings + tool_findings(effective)

    review = await review_with_ai(user_request, files, git_diff, effective, detected)
    if review is None:
        scope = Scope(status="unknown", summary=AI_UNAVAILABLE)
        summary, ai_findings, correction = AI_UNAVAILABLE, [], ""
    else:
        scope, ai_findings, correction = review.scope, review.findings, review.correction_prompt
        summary = review.summary

    findings = sorted(detected + ai_findings, key=lambda f: SEVERITY_ORDER[f.severity])
    for i, finding in enumerate(findings, start=1):
        finding.id = f"f{i}"

    counts = Counts(**{sev: sum(1 for f in findings if f.severity == sev) for sev in SEVERITY_ORDER})
    if counts.critical or counts.high:
        verdict = "unsafe"
    elif counts.medium or scope.status == "out_of_scope":
        verdict = "needs_review"
    else:
        verdict = "safe"

    return EngineResult(
        verdict=verdict,
        summary=summary or f"PatchProof found {len(findings)} issue(s).",
        scope=scope,
        findings=findings,
        correction_prompt=correction or fallback_correction_prompt(findings),
        counts=counts,
    )
