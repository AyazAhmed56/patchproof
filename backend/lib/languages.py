"""File language: the sent `language`, else a guess from the file extension."""

from pathlib import PurePosixPath

from models.scan import FileInput

EXTENSION_LANGUAGE = {
    ".py": "python",
    ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript",
    ".ts": "typescript", ".tsx": "typescript",
    ".java": "java",
    ".c": "c", ".h": "c",
    ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp", ".hpp": "cpp", ".hh": "cpp",
}


def language_of(f: FileInput) -> str | None:
    return f.language or EXTENSION_LANGUAGE.get(PurePosixPath(f.path.replace("\\", "/")).suffix.lower())
