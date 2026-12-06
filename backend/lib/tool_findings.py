"""Step B - turn static-tool output (semgrep JSON, pytest results) into findings. No AI.

ruff output is not turned into findings; it is only passed to the AI review as context.
"""

import json

from models.scan import Finding, PytestResult, ToolResults

_SEMGREP_SEVERITY = {"ERROR": "high", "WARNING": "medium"}


def semgrep_findings(raw: str | None) -> list[Finding]:
    if not raw or not raw.strip():
        return []
    try:
        data = json.loads(raw)
    except ValueError:
        return []
    results = data.get("results") if isinstance(data, dict) else None
    if not isinstance(results, list):
        return []

    findings: list[Finding] = []
    for item in results:
        if not isinstance(item, dict):
            continue
        extra = item.get("extra") if isinstance(item.get("extra"), dict) else {}
        start = item.get("start") if isinstance(item.get("start"), dict) else {}
        line = start.get("line")
        fix = extra.get("fix")
        check_id = str(item.get("check_id") or "semgrep-issue")
        findings.append(
            Finding(
                category="security",
                severity=_SEMGREP_SEVERITY.get(str(extra.get("severity", "")).upper(), "low"),
                file=str(item.get("path") or ""),
                line=line if isinstance(line, int) and not isinstance(line, bool) else None,
                title=check_id.split(".")[-1],
                explanation=str(extra.get("message") or ""),
                suggested_fix=fix if isinstance(fix, str) else "",
            )
        )
    return findings


def pytest_findings(pytest: PytestResult | None) -> list[Finding]:
    if pytest is None or pytest.failed <= 0:
        return []
    # One finding per failed test; if the names were not sent, one finding for the whole count.
    names = [t.strip() for t in pytest.failed_tests if t.strip()] or [f"{pytest.failed} test(s)"]
    return [
        Finding(
            category="regression",
            severity="high",
            file=name.split("::")[0] if "::" in name else "",
            line=None,
            title=f"Test now failing: {name}",
            explanation="This test fails after the AI's change, which means the change probably broke something that used to work.",
            suggested_fix="Find what the change did to the code this test covers and fix it so the test passes again, without weakening the test.",
        )
        for name in names
    ]


def tool_findings(tool_results: ToolResults | None) -> list[Finding]:
    if tool_results is None:
        return []
    # tests (any framework) is treated exactly like pytest and wins when both are sent.
    return semgrep_findings(tool_results.semgrep) + pytest_findings(tool_results.tests or tool_results.pytest)
