"""Step A - package check (no AI).

Flags Python imports and pinned requirements that do not exist on PyPI, and pinned
requirements with known vulnerabilities (OSV). Network errors never fail a scan:
the affected check is skipped.
"""

import ast
import asyncio
import logging
import re
import sys
from pathlib import PurePosixPath

import httpx

from models.scan import FileInput, Finding

logger = logging.getLogger(__name__)

PYPI_URL = "https://pypi.org/pypi/{name}/json"
OSV_URL = "https://api.osv.dev/v1/query"
TIMEOUT_SECONDS = 5.0
MAX_CONCURRENCY = 10

STDLIB = set(sys.stdlib_module_names)
IMPORT_TO_PYPI = {
    "cv2": "opencv-python",
    "sklearn": "scikit-learn",
    "PIL": "pillow",
    "yaml": "pyyaml",
    "bs4": "beautifulsoup4",
    "dotenv": "python-dotenv",
    "jwt": "PyJWT",
    "dateutil": "python-dateutil",
}
SKIP_IMPORTS = {"google"}

# In-memory caches for the life of the process. Network failures are never cached.
_pypi_cache: dict[str, bool] = {}
_osv_cache: dict[tuple[str, str], list[str]] = {}

_IMPORT_RE = re.compile(r"^\s*import\s+(.+)$")
_FROM_RE = re.compile(r"^\s*from\s+(\.*)([A-Za-z_][\w.]*)?\s+import\b")
_REQ_RE = re.compile(r"^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*==\s*([^\s;#,]+)")


def _imports_ast(content: str) -> list[tuple[str, int]]:
    found: list[tuple[str, int]] = []
    for node in ast.walk(ast.parse(content)):
        if isinstance(node, ast.Import):
            for alias in node.names:
                found.append((alias.name.split(".")[0], node.lineno))
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            found.append((node.module.split(".")[0], node.lineno))
    return found


def _imports_regex(content: str) -> list[tuple[str, int]]:
    found: list[tuple[str, int]] = []
    for lineno, line in enumerate(content.splitlines(), start=1):
        if m := _FROM_RE.match(line):
            if not m.group(1) and m.group(2):  # leading dots = relative import, skipped
                found.append((m.group(2).split(".")[0], lineno))
        elif m := _IMPORT_RE.match(line):
            for part in m.group(1).split("#")[0].split(","):
                name = part.strip().split(" ")[0].split(".")[0]
                if name.isidentifier():
                    found.append((name, lineno))
    return found


def _parse_imports(content: str) -> list[tuple[str, int]]:
    """Top-level module names with their line numbers, absolute imports only."""
    try:
        found = _imports_ast(content)
    except Exception:  # SyntaxError, null bytes, deep nesting: fall back to a line regex
        found = _imports_regex(content)
    return sorted(found, key=lambda item: item[1])


def _local_names(files: list[FileInput]) -> set[str]:
    """Every folder name and file stem in the files list, so local modules are not checked on PyPI."""
    names: set[str] = set()
    for f in files:
        parts = PurePosixPath(f.path.replace("\\", "/")).parts
        if not parts:
            continue
        names.update(parts[:-1])
        names.add(PurePosixPath(parts[-1]).stem)
    return names


async def _pypi_exists(client: httpx.AsyncClient, sem: asyncio.Semaphore, name: str) -> bool | None:
    """True = exists, False = 404 on PyPI, None = unknown (network error / unexpected status)."""
    key = name.lower()
    if key in _pypi_cache:
        return _pypi_cache[key]
    try:
        async with sem:
            resp = await client.get(PYPI_URL.format(name=name))
    except Exception as exc:
        logger.warning("PyPI check skipped for %s: %s", name, exc)
        return None
    if resp.status_code == 404:
        result = False
    elif resp.status_code == 200:
        result = True
    else:
        logger.warning("PyPI check skipped for %s: HTTP %s", name, resp.status_code)
        return None
    _pypi_cache[key] = result
    return result


async def _osv_vulns(
    client: httpx.AsyncClient, sem: asyncio.Semaphore, name: str, version: str
) -> list[str] | None:
    """Vulnerability IDs for name==version, or None if OSV could not be reached."""
    key = (name.lower(), version)
    if key in _osv_cache:
        return _osv_cache[key]
    try:
        async with sem:
            resp = await client.post(
                OSV_URL,
                json={"package": {"name": name, "ecosystem": "PyPI"}, "version": version},
            )
        resp.raise_for_status()
        ids = [str(v["id"]) for v in resp.json().get("vulns") or [] if isinstance(v, dict) and v.get("id")]
    except Exception as exc:
        logger.warning("OSV check skipped for %s==%s: %s", name, version, exc)
        return None
    _osv_cache[key] = ids
    return ids


async def check_packages(files: list[FileInput]) -> list[Finding]:
    local = _local_names(files)
    imports: list[tuple[str, str, str, int]] = []  # (import name, PyPI name, file, line)
    pins: list[tuple[str, str, str, int]] = []  # (PyPI name, version, file, line)

    for f in files:
        if f.path.endswith(".py"):
            seen: set[str] = set()
            for name, line in _parse_imports(f.content):
                if name in seen or name in STDLIB or name in SKIP_IMPORTS or name in local:
                    continue
                seen.add(name)
                imports.append((name, IMPORT_TO_PYPI.get(name, name), f.path, line))
        elif PurePosixPath(f.path.replace("\\", "/")).name == "requirements.txt":
            for lineno, raw in enumerate(f.content.splitlines(), start=1):
                if m := _REQ_RE.match(raw.split("#")[0].strip()):
                    pins.append((m.group(1), m.group(2), f.path, lineno))

    if not imports and not pins:
        return []

    names = sorted({pypi for _, pypi, _, _ in imports} | {name for name, _, _, _ in pins})
    sem = asyncio.Semaphore(MAX_CONCURRENCY)
    async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS, follow_redirects=True) as client:
        exists = dict(zip(names, await asyncio.gather(*(_pypi_exists(client, sem, n) for n in names))))
        to_audit = [pin for pin in pins if exists.get(pin[0]) is not False]
        vulns = await asyncio.gather(*(_osv_vulns(client, sem, name, version) for name, version, _, _ in to_audit))

    findings: list[Finding] = []
    for import_name, pypi, path, line in imports:
        if exists.get(pypi) is False:
            findings.append(
                Finding(
                    category="hallucination",
                    severity="high",
                    file=path,
                    line=line,
                    title="Package does not exist",
                    explanation=(
                        f'Your code imports "{import_name}", but no package called "{pypi}" exists on PyPI. '
                        "The AI probably made it up, so this code will crash when it runs."
                    ),
                    suggested_fix=f'Remove the "{import_name}" import, or replace it with a real package that does the same job.',
                )
            )
    for name, version, path, line in pins:
        if exists.get(name) is False:
            findings.append(
                Finding(
                    category="hallucination",
                    severity="high",
                    file=path,
                    line=line,
                    title="Package does not exist",
                    explanation=(
                        f'requirements.txt asks for "{name}=={version}", but no package called "{name}" exists on PyPI, '
                        "so installing your dependencies will fail."
                    ),
                    suggested_fix=f'Remove "{name}" from requirements.txt, or replace it with the correct package name.',
                )
            )
    for (name, version, path, line), ids in zip(to_audit, vulns):
        if ids:
            more = f" and {len(ids) - 3} more" if len(ids) > 3 else ""
            findings.append(
                Finding(
                    category="dependency",
                    severity="high",
                    file=path,
                    line=line,
                    title=f"Known vulnerabilities in {name} {version}",
                    explanation=(
                        f"Version {version} of {name} has publicly known security problems "
                        f"({', '.join(ids[:3])}{more}). Attackers can look these up and exploit them."
                    ),
                    suggested_fix=f"Upgrade {name} to a newer version that fixes these vulnerabilities.",
                )
            )
    return findings
