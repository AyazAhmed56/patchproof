"""Step A - package check (no AI).

Python: imports and requirements.txt pins -> PyPI existence + OSV (PyPI).
JavaScript/TypeScript: import/require -> npm existence; package.json -> npm + OSV (npm).
Java: pom.xml dependencies -> OSV (Maven). C/C++: no package check.
Network errors never fail a scan: the affected check is skipped.
"""

import ast
import asyncio
import json
import logging
import re
import sys
from dataclasses import dataclass
from pathlib import PurePosixPath
from urllib.parse import quote

import httpx

from models.scan import FileInput, Finding

logger = logging.getLogger(__name__)

REGISTRY_URL = {
    "PyPI": "https://pypi.org/pypi/{name}/json",
    "npm": "https://registry.npmjs.org/{name}",
}
REGISTRY_LABEL = {"PyPI": "PyPI", "npm": "npm"}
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
NODE_BUILTINS = {
    "fs", "path", "http", "https", "crypto", "os", "url", "util", "events", "stream", "child_process",
    "buffer", "zlib", "net", "dns", "assert", "querystring", "readline", "timers", "worker_threads", "process",
}
JS_EXTENSIONS = {".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx"}

# In-memory caches for the life of the process. Network failures are never cached.
_exists_cache: dict[tuple[str, str], bool] = {}
_osv_cache: dict[tuple[str, str, str], list[str]] = {}

_IMPORT_RE = re.compile(r"^\s*import\s+(.+)$")
_FROM_RE = re.compile(r"^\s*from\s+(\.*)([A-Za-z_][\w.]*)?\s+import\b")
_REQ_RE = re.compile(r"^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*==\s*([^\s;#,]+)")
_JS_SPEC_RES = [
    re.compile(r"""\bfrom\s+['"]([^'"\n]+)['"]"""),
    re.compile(r"""^\s*import\s+['"]([^'"\n]+)['"]"""),
    re.compile(r"""\brequire\(\s*['"]([^'"\n]+)['"]\s*\)"""),
    re.compile(r"""\bimport\(\s*['"]([^'"\n]+)['"]\s*\)"""),
]
_PLAIN_VERSION_RE = re.compile(r"^\d+(\.\d+)*([-.+][0-9A-Za-z.-]+)?$")
_POM_DEP_RE = re.compile(r"<dependency>(.*?)</dependency>", re.S)


@dataclass
class Ref:
    """One package reference found in a file."""

    ecosystem: str  # PyPI | npm | Maven
    name: str
    file: str
    line: int
    shown_as: str  # how the code refers to it (import name / manifest name)
    version: str | None = None  # set for manifest pins that should be audited
    check_exists: bool = True  # Maven: OSV only


# ---------- Python ----------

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


# ---------- JavaScript / TypeScript ----------

def _npm_name(spec: str) -> str | None:
    """'lodash/merge' -> 'lodash', '@scope/name/x' -> '@scope/name'; None for relative/built-in/alias."""
    spec = spec.strip()
    if not spec or spec.startswith((".", "/", "node:", "~", "@/", "#")):
        return None
    parts = spec.split("/")
    if spec.startswith("@"):
        return "/".join(parts[:2]) if len(parts) >= 2 and parts[1] else None
    return None if parts[0] in NODE_BUILTINS else parts[0]


def _js_specs(content: str) -> list[tuple[str, int]]:
    found: list[tuple[str, int]] = []
    for lineno, line in enumerate(content.splitlines(), start=1):
        for pattern in _JS_SPEC_RES:
            for m in pattern.finditer(line):
                found.append((m.group(1), lineno))
    return found


def _line_of(content: str, needle: str) -> int:
    for lineno, line in enumerate(content.splitlines(), start=1):
        if needle in line:
            return lineno
    return 1


def _package_json_refs(f: FileInput) -> list[Ref]:
    try:
        data = json.loads(f.content)
    except ValueError:
        return []
    refs: list[Ref] = []
    for section in ("dependencies", "devDependencies"):
        deps = data.get(section) if isinstance(data, dict) else None
        for name, spec in (deps or {}).items() if isinstance(deps, dict) else []:
            version = str(spec).strip().lstrip("^~")
            refs.append(
                Ref("npm", str(name), f.path, _line_of(f.content, f'"{name}"'), str(name),
                    version=version if _PLAIN_VERSION_RE.match(version) else None)
            )
    return refs


def _pom_refs(f: FileInput) -> list[Ref]:
    refs: list[Ref] = []
    for block in _POM_DEP_RE.findall(f.content):
        group = re.search(r"<groupId>\s*([^<\s]+)\s*</groupId>", block)
        artifact = re.search(r"<artifactId>\s*([^<\s]+)\s*</artifactId>", block)
        version = re.search(r"<version>\s*([^<\s]+)\s*</version>", block)
        if group and artifact and version and _PLAIN_VERSION_RE.match(version.group(1)):
            name = f"{group.group(1)}:{artifact.group(1)}"
            line = _line_of(f.content, f"<artifactId>{artifact.group(1)}")
            refs.append(Ref("Maven", name, f.path, line, name, version=version.group(1), check_exists=False))
    return refs


def _local_names(files: list[FileInput]) -> set[str]:
    """Every folder name and file stem in the files list, so local modules are not checked."""
    names: set[str] = set()
    for f in files:
        parts = PurePosixPath(f.path.replace("\\", "/")).parts
        if not parts:
            continue
        names.update(parts[:-1])
        names.add(PurePosixPath(parts[-1]).stem)
    return names


def _collect_refs(files: list[FileInput]) -> list[Ref]:
    local = _local_names(files)
    refs: list[Ref] = []
    for f in files:
        posix = PurePosixPath(f.path.replace("\\", "/"))
        basename, suffix = posix.name, posix.suffix.lower()
        if suffix == ".py":
            seen: set[str] = set()
            for name, line in _parse_imports(f.content):
                if name in seen or name in STDLIB or name in SKIP_IMPORTS or name in local:
                    continue
                seen.add(name)
                refs.append(Ref("PyPI", IMPORT_TO_PYPI.get(name, name), f.path, line, name))
        elif suffix in JS_EXTENSIONS:
            seen = set()
            for spec, line in _js_specs(f.content):
                name = _npm_name(spec)
                if not name or name in seen or name in local:
                    continue
                seen.add(name)
                refs.append(Ref("npm", name, f.path, line, name))
        elif basename == "requirements.txt":
            for lineno, raw in enumerate(f.content.splitlines(), start=1):
                if m := _REQ_RE.match(raw.split("#")[0].strip()):
                    refs.append(Ref("PyPI", m.group(1), f.path, lineno, m.group(1), version=m.group(2)))
        elif basename == "package.json":
            refs.extend(_package_json_refs(f))
        elif basename == "pom.xml":
            refs.extend(_pom_refs(f))
    return refs


# ---------- network ----------

async def _exists(client: httpx.AsyncClient, sem: asyncio.Semaphore, ecosystem: str, name: str) -> bool | None:
    """True = exists, False = 404 on the registry, None = unknown (network error / unexpected status)."""
    key = (ecosystem, name.lower())
    if key in _exists_cache:
        return _exists_cache[key]
    url = REGISTRY_URL[ecosystem].format(name=quote(name, safe="@") if ecosystem == "npm" else name)
    try:
        async with sem:
            resp = await client.get(url)
    except Exception as exc:
        logger.warning("%s check skipped for %s: %s", ecosystem, name, type(exc).__name__)
        return None
    if resp.status_code == 404:
        result = False
    elif resp.status_code == 200:
        result = True
    else:
        logger.warning("%s check skipped for %s: HTTP %s", ecosystem, name, resp.status_code)
        return None
    _exists_cache[key] = result
    return result


async def _osv_vulns(
    client: httpx.AsyncClient, sem: asyncio.Semaphore, ecosystem: str, name: str, version: str
) -> list[str] | None:
    """Vulnerability IDs for name@version, or None if OSV could not be reached."""
    key = (ecosystem, name.lower(), version)
    if key in _osv_cache:
        return _osv_cache[key]
    try:
        async with sem:
            resp = await client.post(
                OSV_URL, json={"package": {"name": name, "ecosystem": ecosystem}, "version": version}
            )
        resp.raise_for_status()
        ids = [str(v["id"]) for v in resp.json().get("vulns") or [] if isinstance(v, dict) and v.get("id")]
    except Exception as exc:
        logger.warning("OSV check skipped for %s %s@%s: %s", ecosystem, name, version, type(exc).__name__)
        return None
    _osv_cache[key] = ids
    return ids


def _missing_finding(ref: Ref) -> Finding:
    registry = REGISTRY_LABEL[ref.ecosystem]
    title = "Package does not exist" if ref.ecosystem == "PyPI" else f"Package does not exist on {registry}"
    if ref.version is not None or PurePosixPath(ref.file).name in ("requirements.txt", "package.json"):
        explanation = (
            f'{PurePosixPath(ref.file).name} asks for "{ref.name}", but no package with that name exists on {registry}, '
            "so installing your dependencies will fail."
        )
        fix = f'Remove "{ref.name}" from {PurePosixPath(ref.file).name}, or replace it with the correct package name.'
    else:
        explanation = (
            f'Your code imports "{ref.shown_as}", but no package called "{ref.name}" exists on {registry}. '
            "The AI probably made it up, so this code will crash when it runs."
        )
        fix = f'Remove the "{ref.shown_as}" import, or replace it with a real package that does the same job.'
    return Finding(category="hallucination", severity="high", file=ref.file, line=ref.line, title=title,
                   explanation=explanation, suggested_fix=fix)


def _vuln_finding(ref: Ref, ids: list[str]) -> Finding:
    more = f" and {len(ids) - 3} more" if len(ids) > 3 else ""
    return Finding(
        category="dependency",
        severity="high",
        file=ref.file,
        line=ref.line,
        title=f"Known vulnerabilities in {ref.name} {ref.version}",
        explanation=(
            f"Version {ref.version} of {ref.name} has publicly known security problems "
            f"({', '.join(ids[:3])}{more}). Attackers can look these up and exploit them."
        ),
        suggested_fix=f"Upgrade {ref.name} to a newer version that fixes these vulnerabilities.",
    )


async def check_packages(files: list[FileInput]) -> list[Finding]:
    refs = _collect_refs(files)
    if not refs:
        return []
    to_check = sorted({(r.ecosystem, r.name) for r in refs if r.check_exists})
    sem = asyncio.Semaphore(MAX_CONCURRENCY)
    async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS, follow_redirects=True) as client:
        exists = dict(zip(to_check, await asyncio.gather(*(_exists(client, sem, eco, n) for eco, n in to_check))))
        to_audit = [r for r in refs if r.version and exists.get((r.ecosystem, r.name)) is not False]
        vulns = await asyncio.gather(*(_osv_vulns(client, sem, r.ecosystem, r.name, r.version or "") for r in to_audit))

    findings = [_missing_finding(r) for r in refs if r.check_exists and exists.get((r.ecosystem, r.name)) is False]
    findings += [_vuln_finding(r, ids) for r, ids in zip(to_audit, vulns) if ids]
    return findings
