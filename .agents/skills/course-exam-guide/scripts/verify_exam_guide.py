#!/usr/bin/env python3
"""
Deterministic Compiler & QA Verifier for `course-exam-guide`.

Capabilities:
  1. Optional Tectonic compilation (`--compile`) resolving binary via `--tectonic-bin`,
     `TECTONIC_BIN` env var, or `tectonic` on PATH (no hardcoded user paths).
  2. Exact PDF page-count & page-dimension verification via PyMuPDF (`--expected-pages`).
  3. Optional PNG rendering (`--render-pngs`) for visual inspection via `read_file`.
  4. Markdown QA on `exam_guide/*.md`:
     - Zero odd unescaped inline `$` lines (ignoring fenced code blocks)
     - Balanced `$$` display math blocks
     - Balanced `<details>` / `</details>` and `<summary>` / `</summary>` tags
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

UNESCAPED_DOLLAR_RE = re.compile(r"(?<!\\)\$")


def resolve_exam_guide_dir(course: str | None, courses_dir: str, course_dir: str | None, exam_guide_dir: str | None) -> Path:
    if exam_guide_dir:
        return Path(exam_guide_dir).resolve()
    if course_dir:
        return (Path(course_dir) / "exam_guide").resolve()
    if course:
        return (Path(courses_dir) / course / "exam_guide").resolve()
    raise ValueError("Specify --exam-guide-dir, --course-dir, or --course.")


def resolve_tectonic_bin(explicit: str | None) -> str | None:
    if explicit:
        return explicit
    env_bin = os.environ.get("TECTONIC_BIN")
    if env_bin:
        return env_bin
    return shutil.which("tectonic")


def check_markdown_file(md_path: Path) -> list[str]:
    errors: list[str] = []
    text = md_path.read_text(encoding="utf-8", errors="replace")
    in_code = False
    in_display = False
    total_dd = 0

    for lineno, raw_line in enumerate(text.splitlines(), 1):
        if raw_line.strip().startswith("```"):
            in_code = not in_code
            continue
        if in_code:
            continue

        dd_count = len(re.findall(r"(?<!\\)\$\$", raw_line))
        total_dd += dd_count

        if dd_count == 0 and in_display:
            continue
        if dd_count % 2 == 1:
            in_display = not in_display
            line_no_dd = re.sub(r"(?<!\\)\$\$", "", raw_line)
            if len(UNESCAPED_DOLLAR_RE.findall(line_no_dd)) % 2 != 0:
                errors.append(f"{md_path.name} L{lineno}: odd unescaped `$` on display-math boundary")
            continue

        line_no_dd = re.sub(r"(?<!\\)\$\$", "", raw_line)
        inline_cnt = len(UNESCAPED_DOLLAR_RE.findall(line_no_dd))
        if inline_cnt % 2 != 0:
            errors.append(f"{md_path.name} L{lineno}: odd unescaped inline `$` count ({inline_cnt})")

    if total_dd % 2 != 0:
        errors.append(f"{md_path.name}: unbalanced `$$` delimiters (total={total_dd})")

    # Check collapsible HTML tags cleanly (ignore fenced blocks and inline backticks)
    no_code = re.sub(r"```.*?```", "", text, flags=re.DOTALL)
    no_code = re.sub(r"`[^`\r\n]+`", "", no_code)
    open_details = len(re.findall(r"<details\b[^>]*>", no_code, flags=re.IGNORECASE))
    close_details = len(re.findall(r"</details>", no_code, flags=re.IGNORECASE))
    open_summary = len(re.findall(r"<summary\b[^>]*>", no_code, flags=re.IGNORECASE))
    close_summary = len(re.findall(r"</summary>", no_code, flags=re.IGNORECASE))

    if open_details != close_details:
        errors.append(f"{md_path.name}: unbalanced <details> tags ({open_details} open vs {close_details} close)")
    if open_summary != close_summary:
        errors.append(f"{md_path.name}: unbalanced <summary> tags ({open_summary} open vs {close_summary} close)")
    if open_details != open_summary:
        errors.append(f"{md_path.name}: <details> ({open_details}) vs <summary> ({open_summary}) mismatch")

    return errors


def check_pdf(pdf_path: Path, expected_pages: int | None, render_pngs: bool, dpi: int) -> list[str]:
    try:
        import pymupdf  # type: ignore
    except ImportError:
        try:
            import fitz as pymupdf  # type: ignore
        except ImportError:
            return ["PyMuPDF is not installed; install with `python -m pip install pymupdf` to verify PDF page counts."]

    if not pdf_path.exists():
        return [f"PDF not found: {pdf_path}"]

    errors: list[str] = []
    doc = pymupdf.open(pdf_path)
    try:
        n_pages = len(doc)
        print(f"[PDF Check] {pdf_path.name}: PAGE COUNT = {n_pages}")
        for idx, page in enumerate(doc, 1):
            r = page.rect
            orient = "Landscape" if r.width > r.height else "Portrait"
            print(f"  Page {idx}: {r.width:.2f} x {r.height:.2f} pt ({orient})")
            if render_pngs:
                png_out = pdf_path.with_name(f"{pdf_path.stem}_page_{idx}.png")
                pix = page.get_pixmap(dpi=dpi)
                pix.save(png_out)
                print(f"  Rendered PNG: {png_out}")
        if expected_pages is not None and n_pages != expected_pages:
            errors.append(
                f"{pdf_path.name}: expected {expected_pages} page(s), got {n_pages}"
            )
    finally:
        doc.close()

    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description="Compile and verify 2-page exam cheat sheet & proof drill pack.")
    parser.add_argument("--course", default=None, help="Course code under --courses-dir")
    parser.add_argument("--courses-dir", default="courses", help="Root courses directory (default: courses)")
    parser.add_argument("--course-dir", default=None, help="Explicit standalone course directory")
    parser.add_argument("--exam-guide-dir", default=None, help="Explicit exam_guide directory")
    parser.add_argument("--tex", default=None, help="Explicit .tex file path (defaults to *exam_sheet*.tex)")
    parser.add_argument("--pdf", default=None, help="Explicit .pdf file path")
    parser.add_argument("--expected-pages", type=int, default=2, help="Required PDF page count (default: 2; 0 disables)")
    parser.add_argument("--compile", action="store_true", help="Compile the .tex file using Tectonic first")
    parser.add_argument("--tectonic-bin", default=None, help="Path to tectonic binary (default: TECTONIC_BIN or PATH)")
    parser.add_argument("--render-pngs", action="store_true", help="Export PNG pages for visual inspection")
    parser.add_argument("--dpi", type=int, default=150, help="DPI for --render-pngs (default: 150)")
    args = parser.parse_args()

    try:
        if args.tex and not (args.exam_guide_dir or args.course_dir or args.course):
            guide_dir = Path(args.tex).resolve().parent
        else:
            guide_dir = resolve_exam_guide_dir(args.course, args.courses_dir, args.course_dir, args.exam_guide_dir)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    tex_path: Path | None = Path(args.tex).resolve() if args.tex else None
    if tex_path is None and guide_dir.exists():
        cands = sorted(guide_dir.glob("*exam_sheet*.tex")) or sorted(guide_dir.glob("*.tex"))
        if cands:
            tex_path = cands[0]

    errors: list[str] = []

    if args.compile:
        if tex_path is None or not tex_path.exists():
            print(f"ERROR: No .tex file found to compile in {guide_dir}", file=sys.stderr)
            return 1
        tectonic = resolve_tectonic_bin(args.tectonic_bin)
        if not tectonic:
            print(
                "ERROR: `tectonic` binary not found on PATH. Pass `--tectonic-bin <path>` or set `TECTONIC_BIN`.",
                file=sys.stderr,
            )
            return 1
        print(f"[Compile] Running `{tectonic} -X compile {tex_path.name}`...")
        res = subprocess.run([tectonic, "-X", "compile", str(tex_path)], cwd=tex_path.parent)
        if res.returncode != 0:
            print(f"ERROR: Tectonic exited with code {res.returncode}", file=sys.stderr)
            return res.returncode

    pdf_path: Path | None = Path(args.pdf).resolve() if args.pdf else None
    if pdf_path is None:
        if tex_path is not None:
            pdf_path = tex_path.with_suffix(".pdf")
        elif guide_dir.exists():
            pdfs = sorted(guide_dir.glob("*exam_sheet*.pdf")) or sorted(guide_dir.glob("*.pdf"))
            if pdfs:
                pdf_path = pdfs[0]

    if pdf_path is not None and (pdf_path.exists() or args.compile or args.pdf):
        exp = args.expected_pages if args.expected_pages > 0 else None
        errors.extend(check_pdf(pdf_path, exp, args.render_pngs, args.dpi))

    if guide_dir.exists():
        md_files = sorted(guide_dir.glob("*.md"))
        for md_path in md_files:
            md_errs = check_markdown_file(md_path)
            errors.extend(md_errs)
            print(f"[Markdown Check] {md_path.name}: Errors = {len(md_errs)}")

    for e in errors:
        print(f"  ERR: {e}", file=sys.stderr)

    ok = len(errors) == 0
    print(f"EXAM GUIDE VERIFICATION PASSED: {ok}")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
