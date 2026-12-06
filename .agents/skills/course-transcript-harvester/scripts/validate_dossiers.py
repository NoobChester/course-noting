#!/usr/bin/env python3
"""
Deterministic Stdlib-Only Quality Verifier for `course-transcript-harvester` Pass 1 & Pass 2.

Checks Pass 1 (`dossiers/denoised/L*.md`, `S*.md`):
  - Required YAML frontmatter keys & supplementary `overrides_*_logistics: false` guard
  - Final section timestamp `[MM:SS]` / `[H:MM:SS]` within `--max-end-gap` of `duration`
  - Balanced inline `$` and display `$$` math delimiters
  - Absence of common unfixed PDF corruption artifacts (e.g., `̸ =`)

Checks Pass 2 (`dossiers/index/master_index.md` & `concept_graph.json`):
  - Valid JSON schema & required top-level keys
  - Every `[[file#heading]]` wikilink resolves to an existing file and heading
  - Out-of-syllabus past exam entries flagged cleanly in `master_index.md`
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from _course_paths import add_course_cli_args, resolve_course_paths

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*$")
HEADING_TS_RE = re.compile(r"^#{2,3}\s+\[(?:P\d+\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?\]")
# Match [[file#heading]] cleanly while allowing single brackets [08:05] and escaped table pipes \| inside math
WIKILINK_RE = re.compile(r"\[\[([^\]|#]+)#([^\r\n]+?)\]\]")
UNESCAPED_PIPE_RE = re.compile(r"(?<!\\)\|")
WIKILINK_PLACEHOLDER_FILES = {"file", "l<nn>_ch<xx>", "<file>"}
UNESCAPED_DOLLAR_RE = re.compile(r"(?<!\\)\$")
PDF_ARTIFACT_RE = re.compile(r"\u0338\s*=|\u2060")


def parse_hms_seconds(ts: str) -> int | None:
    """Convert `MM:SS` or `HH:MM:SS` string to integer seconds."""
    m = re.match(r"^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*$", ts or "")
    if not m:
        return None
    a, b, c = m.groups()
    if c is not None:
        return int(a) * 3600 + int(b) * 60 + int(c)
    return int(a) * 60 + int(b)


def parse_frontmatter(text: str) -> tuple[dict[str, Any], str]:
    """Parse simple YAML frontmatter without third-party dependencies."""
    if not text.startswith("---"):
        return {}, text
    lines = text.splitlines()
    end_idx = None
    for idx in range(1, len(lines)):
        if lines[idx].strip() == "---":
            end_idx = idx
            break
    if end_idx is None:
        return {}, text

    fm_lines = lines[1:end_idx]
    body = "\n".join(lines[end_idx + 1 :])
    meta: dict[str, Any] = {}
    cur_list_key: str | None = None

    for ln in fm_lines:
        stripped = ln.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith("- ") and cur_list_key is not None:
            val = stripped[2:].strip().strip('"').strip("'")
            meta.setdefault(cur_list_key, []).append(val)
            continue
        cur_list_key = None
        if ":" not in ln:
            continue
        key, raw_val = ln.split(":", 1)
        key = key.strip()
        val_s = raw_val.strip()
        if val_s == "":
            meta[key] = []
            cur_list_key = key
        elif val_s.lower() == "true":
            meta[key] = True
        elif val_s.lower() == "false":
            meta[key] = False
        elif val_s.startswith("[") and val_s.endswith("]"):
            try:
                meta[key] = json.loads(val_s)
            except Exception:
                inner = [x.strip().strip('"').strip("'") for x in val_s[1:-1].split(",") if x.strip()]
                meta[key] = inner
        else:
            meta[key] = val_s.strip('"').strip("'")

    return meta, body


def check_markdown_math(text: str) -> list[str]:
    """Verify balanced `$$` display blocks and per-line inline `$` delimiters."""
    errors: list[str] = []
    in_code = False
    in_display = False
    total_dd = 0

    for lineno, raw_line in enumerate(text.splitlines(), 1):
        stripped = raw_line.strip()
        if stripped.startswith("```"):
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
                errors.append(f"L{lineno}: odd unescaped `$` count on display-math boundary")
            continue

        line_no_dd = re.sub(r"(?<!\\)\$\$", "", raw_line)
        inline_cnt = len(UNESCAPED_DOLLAR_RE.findall(line_no_dd))
        if inline_cnt % 2 != 0:
            errors.append(f"L{lineno}: odd unescaped inline `$` count ({inline_cnt})")

    if total_dd % 2 != 0:
        errors.append(f"Unbalanced display math delimiters `$$` (total={total_dd})")
    return errors


def extract_headings(text: str) -> set[str]:
    """Collect exact and normalized Markdown headings inside a dossier file."""
    headings: set[str] = set()
    in_code = False
    for line in text.splitlines():
        if line.strip().startswith("```"):
            in_code = not in_code
            continue
        if in_code:
            continue
        m = HEADING_RE.match(line)
        if m:
            raw = m.group(2).strip()
            headings.add(raw)
            headings.add(re.sub(r"\s+", " ", raw).strip())
            # Also store stripped of inline backticks in case links omit them
            headings.add(re.sub(r"\s+", " ", raw.replace("`", "")).strip())
    return headings


def validate_pass1(denoised_dir: Path, max_end_gap: int) -> tuple[list[str], list[str], int]:
    """Validate all L*.md and S*.md denoised dossiers."""
    errors: list[str] = []
    warnings: list[str] = []

    if not denoised_dir.exists():
        return [f"Missing denoised directory: {denoised_dir}"], warnings, 0

    files = sorted(
        p for p in denoised_dir.glob("*.md")
        if re.match(r"^[LS]\d+", p.name, re.IGNORECASE)
    )
    if not files:
        return [f"No L*.md / S*.md dossiers found in {denoised_dir}"], warnings, 0

    for path in files:
        text = path.read_text(encoding="utf-8", errors="replace")
        meta, body = parse_frontmatter(text)
        is_supp = path.name.upper().startswith("S")

        if not meta:
            errors.append(f"{path.name}: missing or unclosed YAML frontmatter")
            continue

        if "lecture_id" not in meta:
            errors.append(f"{path.name}: missing frontmatter `lecture_id`")
        if "chapters" not in meta and "units" not in meta:
            errors.append(f"{path.name}: missing frontmatter `chapters` (or `units`)")

        if is_supp:
            override_keys = [k for k in meta if re.match(r"^overrides_.*logistics$", k)]
            if not override_keys:
                errors.append(f"{path.name}: supplementary dossier missing `overrides_current_logistics: false`")
            elif any(meta[k] is not False for k in override_keys):
                errors.append(f"{path.name}: supplementary dossier must set `overrides_*_logistics: false`")
        else:
            if "concepts" not in meta:
                errors.append(f"{path.name}: missing frontmatter `concepts`")
            dur_str = str(meta.get("duration", ""))
            dur_sec = parse_hms_seconds(dur_str)
            if dur_sec is None:
                errors.append(f"{path.name}: invalid or missing `duration` ({dur_str!r})")
            else:
                last_ts = None
                for ln in body.splitlines():
                    m_ts = HEADING_TS_RE.match(ln)
                    if m_ts:
                        g1, g2, g3 = m_ts.groups()
                        ts = (int(g1) * 3600 + int(g2) * 60 + int(g3)) if g3 is not None else (int(g1) * 60 + int(g2))
                        last_ts = ts if last_ts is None else max(last_ts, ts)
                if last_ts is None:
                    errors.append(f"{path.name}: no timestamped `## [MM:SS]` headings found")
                else:
                    gap = dur_sec - last_ts
                    if gap > max_end_gap:
                        errors.append(
                            f"{path.name}: final heading timestamp ends {gap}s before duration {dur_str} (limit {max_end_gap}s)"
                        )

        math_errs = check_markdown_math(body)
        for me in math_errs:
            errors.append(f"{path.name} ({me})")

        if PDF_ARTIFACT_RE.search(body):
            errors.append(f"{path.name}: contains raw PDF glyph artifact (e.g., detached negation slash `̸ =`)")

    return errors, warnings, len(files)


def validate_pass2(denoised_dir: Path, index_dir: Path) -> tuple[list[str], list[str], dict[str, int]]:
    """Validate `concept_graph.json`, `master_index.md`, wikilinks, and syllabus flags."""
    errors: list[str] = []
    warnings: list[str] = []
    stats = {"wikilinks": 0, "concepts": 0, "past_exam_questions": 0, "out_of_syllabus": 0}

    cg_path = index_dir / "concept_graph.json"
    mi_path = index_dir / "master_index.md"

    if not cg_path.exists():
        errors.append(f"Missing {cg_path}")
        return errors, warnings, stats
    if not mi_path.exists():
        errors.append(f"Missing {mi_path}")
        return errors, warnings, stats

    try:
        cg = json.loads(cg_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        errors.append(f"Invalid JSON in concept_graph.json: {exc}")
        return errors, warnings, stats

    required_keys = (
        "course",
        "generated_at",
        "in_syllabus_chapters",
        "lectures",
        "concepts",
        "past_exam_questions",
        "logistics",
    )
    for k in required_keys:
        if k not in cg:
            errors.append(f"concept_graph.json missing required top-level key `{k}`")

    concepts = cg.get("concepts", [])
    questions = cg.get("past_exam_questions", [])
    stats["concepts"] = len(concepts) if isinstance(concepts, list) else 0
    stats["past_exam_questions"] = len(questions) if isinstance(questions, list) else 0

    # Cache headings per denoised file
    heading_cache: dict[str, set[str]] = {}
    if denoised_dir.exists():
        for p in denoised_dir.glob("*.md"):
            heading_cache[p.stem] = extract_headings(p.read_text(encoding="utf-8", errors="replace"))

    mi_text = mi_path.read_text(encoding="utf-8", errors="replace")

    in_code = False
    for lineno, line in enumerate(mi_text.splitlines(), 1):
        if line.strip().startswith("```"):
            in_code = not in_code
            continue
        if in_code:
            continue
        for m in WIKILINK_RE.finditer(line):
            file_stem, raw_heading = m.group(1).strip(), m.group(2).strip()
            if file_stem.lower() in WIKILINK_PLACEHOLDER_FILES or "<" in file_stem:
                continue
            stats["wikilinks"] += 1
            # Try full raw_heading first (handles `$e^{-|x|}$`), then split unescaped Obsidian `|alias`
            candidates = [raw_heading]
            if UNESCAPED_PIPE_RE.search(raw_heading):
                candidates.append(UNESCAPED_PIPE_RE.split(raw_heading, maxsplit=1)[0].strip())

            matched = False
            if file_stem not in heading_cache:
                errors.append(f"master_index.md L{lineno}: broken wikilink file [[{file_stem}#...]]")
                continue

            for cand in candidates:
                unescaped = cand.replace(r"\|", "|")
                norm = re.sub(r"\s+", " ", unescaped).strip()
                norm_no_ticks = re.sub(r"\s+", " ", unescaped.replace("`", "")).strip()
                if (
                    cand in heading_cache[file_stem]
                    or unescaped in heading_cache[file_stem]
                    or norm in heading_cache[file_stem]
                    or norm_no_ticks in heading_cache[file_stem]
                ):
                    matched = True
                    break

            if not matched:
                errors.append(
                    f"master_index.md L{lineno}: broken wikilink heading [[{file_stem}#{candidates[-1]}]]"
                )

    math_errs = check_markdown_math(mi_text)
    for me in math_errs:
        errors.append(f"master_index.md ({me})")

    # Verify out-of-syllabus questions are flagged in master_index.md when present
    if isinstance(questions, list):
        oos = [q for q in questions if isinstance(q, dict) and q.get("in_current_syllabus") is False]
        stats["out_of_syllabus"] = len(oos)
        if oos and "[Out of Current Syllabus?]" not in mi_text:
            errors.append(
                f"concept_graph.json marks {len(oos)} out-of-syllabus questions, but master_index.md lacks `[Out of Current Syllabus?]` tags"
            )

    return errors, warnings, stats


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate Pass 1 dossiers and Pass 2 master index.")
    add_course_cli_args(parser)
    parser.add_argument(
        "--stage",
        default="all",
        choices=["pass1", "pass2", "all"],
        help="Validation scope (default: all)",
    )
    parser.add_argument(
        "--max-end-gap",
        type=int,
        default=360,
        help="Max allowed seconds between last ## [MM:SS] heading and lecture duration (default: 360)",
    )
    args = parser.parse_args()

    try:
        paths = resolve_course_paths(args.course, args.courses_dir, args.course_dir)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    all_errors: list[str] = []
    all_warnings: list[str] = []

    if args.stage in ("pass1", "all"):
        p1_err, p1_warn, n_files = validate_pass1(paths.denoised_dir, args.max_end_gap)
        all_errors.extend(p1_err)
        all_warnings.extend(p1_warn)
        print(f"[Pass 1 Check] Dossiers checked: {n_files} | Errors: {len(p1_err)}")

    if args.stage in ("pass2", "all"):
        p2_err, p2_warn, stats = validate_pass2(paths.denoised_dir, paths.index_dir)
        all_errors.extend(p2_err)
        all_warnings.extend(p2_warn)
        print(
            f"[Pass 2 Check] Concepts: {stats['concepts']} | Past Exam Qs: {stats['past_exam_questions']} "
            f"(OOS: {stats['out_of_syllabus']}) | Wikilinks verified: {stats['wikilinks']} | Errors: {len(p2_err)}"
        )

    for w in all_warnings:
        print(f"  WARN: {w}")
    for e in all_errors[:30]:
        print(f"  ERR:  {e}", file=sys.stderr)
    if len(all_errors) > 30:
        print(f"  ... ({len(all_errors) - 30} additional errors omitted)", file=sys.stderr)

    passed = len(all_errors) == 0
    print(f"ALL VALIDATION CHECKS PASSED: {passed}")
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
