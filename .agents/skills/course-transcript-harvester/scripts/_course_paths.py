#!/usr/bin/env python3
"""
Shared path-resolution, unit-ID parsing, and optional PyMuPDF text fallback helpers
for `course-transcript-harvester` scripts.

All core path & parsing helpers use the Python standard library only so Stage 0A,
Stage 0C (filename mode), and `validate_dossiers.py` run without third-party installs.
"""

from __future__ import annotations

import argparse
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

UNIT_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("Ch", re.compile(r"(?:^|[_\-\s])ch(?:apter)?[_\-\s]?0*(\d{1,2})(?=[_\-\s.]|$)", re.IGNORECASE)),
    ("Wk", re.compile(r"(?:^|[_\-\s])(?:week|wk)[_\-\s]?0*(\d{1,2})(?=[_\-\s.]|$)", re.IGNORECASE)),
    ("Lec", re.compile(r"(?:^|[_\-\s])lec(?:ture)?[_\-\s]?0*(\d{1,2})(?=[_\-\s.]|$)", re.IGNORECASE)),
    ("Mod", re.compile(r"(?:^|[_\-\s])mod(?:ule)?[_\-\s]?0*(\d{1,2})(?=[_\-\s.]|$)", re.IGNORECASE)),
    ("Unit", re.compile(r"(?:^|[_\-\s])(?:unit|topic|sec(?:tion)?|part)[_\-\s]?0*(\d{1,2})(?=[_\-\s.]|$)", re.IGNORECASE)),
    ("U", re.compile(r"^0*(\d{1,2})[_\-\s]+")),
]

UNIT_PAGE1_TITLE_RE = re.compile(
    r"(?:Chapter|Week|Lecture|Module|Unit|Topic|Section)\s+\d+\s*[:\-–]\s*([^\n]+)",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class CoursePaths:
    """Resolved directories and metadata files for a single course workspace."""

    course_code: str
    course_dir: Path
    dossiers_dir: Path
    denoised_dir: Path
    index_dir: Path
    exam_guide_dir: Path
    transcripts_dir: Path
    transcripts_clean_dir: Path
    slides_dir: Path
    course_notes_dir: Path
    past_papers_dir: Path
    other_dir: Path
    course_content_json: Path


def _pick_subdir(course_dir: Path, name: str, prefer_existing: bool = True) -> Path:
    """Resolve `raw_files/<name>` (course-noting) or flat `<name>/` (standalone)."""
    raw_candidate = course_dir / "raw_files" / name
    flat_candidate = course_dir / name
    if prefer_existing:
        if raw_candidate.exists():
            return raw_candidate
        if flat_candidate.exists():
            return flat_candidate
    if (course_dir / "raw_files").exists():
        return raw_candidate
    return flat_candidate


def add_course_cli_args(parser: argparse.ArgumentParser) -> None:
    """Register standard `--course`, `--courses-dir`, and `--course-dir` flags."""
    parser.add_argument(
        "--course",
        default=None,
        help="Course code under --courses-dir (e.g. MATH1001). Optional if --course-dir is given.",
    )
    parser.add_argument(
        "--courses-dir",
        default="courses",
        help="Root courses directory used with --course (default: courses).",
    )
    parser.add_argument(
        "--course-dir",
        default=None,
        help="Explicit path to a standalone course directory (overrides --courses-dir/--course path).",
    )


def resolve_course_paths(
    course: str | None = None,
    courses_dir: str = "courses",
    course_dir: str | None = None,
) -> CoursePaths:
    """Resolve all standard input/output directories for `course-noting` or standalone workspaces."""
    if course_dir:
        cdir = Path(course_dir).resolve()
        code = course or cdir.name
    elif course:
        cdir = (Path(courses_dir) / course).resolve()
        code = course
    else:
        raise ValueError("Specify either --course <CODE> or --course-dir <PATH>.")

    dossiers = cdir / "dossiers"
    return CoursePaths(
        course_code=code,
        course_dir=cdir,
        dossiers_dir=dossiers,
        denoised_dir=dossiers / "denoised",
        index_dir=dossiers / "index",
        exam_guide_dir=cdir / "exam_guide",
        transcripts_dir=_pick_subdir(cdir, "transcripts"),
        transcripts_clean_dir=_pick_subdir(cdir, "transcripts_clean"),
        slides_dir=_pick_subdir(cdir, "slides"),
        course_notes_dir=_pick_subdir(cdir, "course_notes"),
        past_papers_dir=_pick_subdir(cdir, "past_papers"),
        other_dir=_pick_subdir(cdir, "other"),
        course_content_json=cdir / "course_content.json",
    )


def clean_stem_title(filename: str) -> str:
    """Derive a readable topic title from a slide or note filename."""
    stem = Path(filename).stem
    t = re.sub(r"^[A-Z]{2,6}\d{3,4}[_\-\s]*", "", stem)
    t = re.sub(
        r"^(?:Ch(?:apter)?|Week|Wk|Lec(?:ture)?|Mod(?:ule)?|Unit|Topic|Sec(?:tion)?|Part)[_\-\s]*0*\d+[_\-\s]*",
        "",
        t,
        flags=re.IGNORECASE,
    )
    t = re.sub(r"^0*\d+[_\-\s]+", "", t)
    t = re.sub(r"[_\-,]*\s*(?:v\d+|Slides|Notes)$", "", t, flags=re.IGNORECASE)
    return re.sub(r"\s{2,}", " ", t.replace("_", " ")).strip(" -_,")


def parse_unit_id(filename: str, fallback_index: int = 1) -> tuple[str, int, str, str]:
    """Parse unit prefix, number, formatted code (e.g. Ch04 / Wk03 / U01), and clean title."""
    title = clean_stem_title(filename)
    for prefix, pat in UNIT_PATTERNS:
        m = pat.search(Path(filename).stem)
        if m:
            num = int(m.group(1))
            code = f"{prefix}{num:02d}"
            return prefix, num, code, title or code
    code = f"U{fallback_index:02d}"
    return "U", fallback_index, code, title or code


def extract_unit_title(page1_text: str, filename: str) -> str:
    """Extract a human-readable chapter/week/module title from slide page 1 or filename."""
    if page1_text:
        m = UNIT_PAGE1_TITLE_RE.search(page1_text)
        if m:
            candidate = m.group(1).strip()
            if len(candidate) >= 3:
                return candidate
    return clean_stem_title(filename) or Path(filename).stem


def find_existing_pdfs(directory: Path) -> list[Path]:
    """Return sorted PDFs in `directory` if it exists."""
    if not directory.exists():
        return []
    return sorted(p for p in directory.glob("*.pdf") if p.is_file())


def extract_pdf_text_pages(pdf_path: Path, max_pages: int | None = None) -> str:
    """Extract `--- Page i / N ---` text via PyMuPDF when extracted sidecars are absent."""
    if not pdf_path.exists():
        return ""
    try:
        import pymupdf  # type: ignore
    except ImportError:
        try:
            import fitz as pymupdf  # type: ignore
        except ImportError:
            return ""

    try:
        doc = pymupdf.open(pdf_path)
    except Exception:
        return ""

    try:
        total = len(doc)
        limit = min(total, max_pages) if max_pages is not None else total
        chunks: list[str] = []
        for idx in range(limit):
            text = doc[idx].get_text("text") or ""
            chunks.append(f"--- Page {idx + 1} / {total} ---\n{text.strip()}")
        return "\n\n".join(chunks)
    finally:
        doc.close()


def format_relative_to(path: Path, base: Path) -> str:
    """Return POSIX relative path when inside `base`, otherwise string path."""
    try:
        return path.resolve().relative_to(base.resolve()).as_posix()
    except ValueError:
        return path.as_posix()


def unique_preserve_order(items: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for it in items:
        if it not in seen:
            seen.add(it)
            out.append(it)
    return out
