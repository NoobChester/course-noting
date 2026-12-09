#!/usr/bin/env python3
"""
Shared path-resolution, unit-ID parsing, and optional PyMuPDF text fallback helpers
for `course-transcript-harvester` scripts.

All core path & parsing helpers use the Python standard library only so Stage 0A,
Stage 0C (filename mode), and `validate_dossiers.py` run without third-party installs.
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable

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


def add_slide_filter_cli_args(parser: argparse.ArgumentParser) -> None:
    """Register optional `--slides-glob` and `--unit-map` flags for filtering/normalizing slide decks."""
    parser.add_argument(
        "--slides-glob",
        default=None,
        help="Optional glob pattern filtering slide filenames/original names (e.g. '*__Slides__*.pdf').",
    )
    parser.add_argument(
        "--unit-map",
        default=None,
        help="Optional JSON file mapping slide filename substrings to canonical unit codes (e.g. {'Space Curves': 'Wk01'}).",
    )


def load_unit_map(unit_map_path: str | None) -> dict[str, str]:
    """Load an optional slide-to-unit mapping JSON dictionary."""
    if not unit_map_path:
        return {}
    p = Path(unit_map_path)
    if not p.exists():
        raise FileNotFoundError(f"Unit map file not found: {p}")
    data = json.loads(p.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"Unit map must be a JSON object: {p}")
    return {str(k): str(v) for k, v in data.items()}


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


def parse_unit_id_with_override(
    filename: str,
    fallback_index: int = 1,
    unit_map: dict[str, str] | None = None,
    alt_names: Iterable[str] = (),
) -> tuple[str, int, str, str]:
    """Parse unit ID from filename, honoring explicit `unit_map` substring overrides first."""
    clean_title = clean_stem_title(filename)
    if unit_map:
        candidates = [filename, *(x for x in alt_names if x)]
        # Longest key match first for specificity
        for key, target_code in sorted(unit_map.items(), key=lambda kv: len(kv[0]), reverse=True):
            low_key = key.lower()
            if any(low_key in c.lower() for c in candidates):
                prefix, num, code, _ = parse_unit_id(target_code, fallback_index=fallback_index)
                return prefix, num, code, clean_title or code
    return parse_unit_id(filename, fallback_index=fallback_index)


def load_slide_sources(
    paths: CoursePaths,
    slides_glob: str | None = None,
    unit_map: dict[str, str] | None = None,
    dedupe_codes: bool = False,
) -> list[dict[str, Any]]:
    """Load slide entries from `course_content.json` or `slides/*.pdf` with optional glob and unit-map normalization."""
    raw_items: list[dict[str, Any]] = []
    if paths.course_content_json.exists():
        try:
            cc = json.loads(paths.course_content_json.read_text(encoding="utf-8"))
            raw_items = [it for it in cc.get("items", []) if it.get("category") == "slides"]
        except Exception:
            raw_items = []

    if not raw_items:
        for pdf in find_existing_pdfs(paths.slides_dir):
            raw_items.append({
                "originalName": pdf.name,
                "relativePath": format_relative_to(pdf, paths.course_dir),
                "extractedPath": None,
            })

    entries: list[dict[str, Any]] = []
    seen_codes: set[str] = set()
    idx = 0
    for it in raw_items:
        orig = str(it.get("originalName") or "")
        rel = it.get("relativePath")
        pdf_path = (paths.course_dir / rel) if rel else (paths.slides_dir / orig)
        if not pdf_path.exists() and orig:
            alt = paths.slides_dir / orig
            if alt.exists():
                pdf_path = alt
                rel = format_relative_to(alt, paths.course_dir)
        if not pdf_path.exists():
            continue

        orig_name = orig or pdf_path.name
        if slides_glob:
            if not (fnmatch.fnmatch(pdf_path.name, slides_glob) or fnmatch.fnmatch(orig_name, slides_glob)):
                continue

        idx += 1
        prefix, ch_num, ch_code, title_clean = parse_unit_id_with_override(
            orig_name,
            fallback_index=idx,
            unit_map=unit_map,
            alt_names=(pdf_path.name, rel or ""),
        )
        if dedupe_codes:
            if ch_code in seen_codes:
                ch_code = f"{ch_code}_{idx}"
            seen_codes.add(ch_code)

        entries.append({
            "unit_prefix": prefix,
            "ch_num": ch_num,
            "ch_code": ch_code,
            "title_clean": title_clean,
            "original_name": orig_name,
            "pdf_rel": rel or format_relative_to(pdf_path, paths.course_dir),
            "pdf_path": pdf_path,
            "extracted_rel": it.get("extractedPath"),
        })

    return entries


def unique_preserve_order(items: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for it in items:
        if it not in seen:
            seen.add(it)
            out.append(it)
    return out
