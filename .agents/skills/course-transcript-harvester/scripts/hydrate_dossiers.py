#!/usr/bin/env python3
"""
Stage 0E (Part 1): Deterministic Dossier Hydrator & Part-Merger for `course-transcript-harvester`.

Reads Pass 1 part drafts (`dossiers/denoised/halves/<stem>_P1.md` .. `P3.md`), expands verified
`{{CONCEPT:<slug>#<heading>}}` pointers from `courses/<CODE>/concepts/<slug>.md` (never raw
handwritten OCR), merges YAML frontmatter and body sections chronologically, and writes the final
lossless `dossiers/denoised/<stem>.md` file.

Stdlib-only, zero LLM tokens. Supports `--lecture L17` for Pilot Gate runs.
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

from _course_paths import add_course_cli_args, resolve_course_paths, unique_preserve_order
from validate_dossiers import parse_frontmatter

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

CONCEPT_POINTER_RE = re.compile(r"\{\{\s*CONCEPT:([a-zA-Z0-9_-]+)(?:#([^}]+))?\s*\}\}")
H2_SPLIT_RE = re.compile(r"(?m)^(?=##\s+)")


def load_verified_concepts(course_dir: Path) -> dict[str, dict[str, Any]]:
    """Load verified concept Markdown files and index their `## ` sections for clean LaTeX hydration."""
    cdir = course_dir / "concepts"
    cache: dict[str, dict[str, Any]] = {}
    if not cdir.exists():
        return cache
    for p in sorted(cdir.glob("*.md")):
        raw = p.read_text(encoding="utf-8", errors="replace")
        meta, body = parse_frontmatter(raw)
        slug = str(meta.get("slug") or p.stem)
        sections: dict[str, str] = {}
        chunks = H2_SPLIT_RE.split(body.strip())
        for ch in chunks:
            ch = ch.strip()
            if not ch.startswith("## "):
                continue
            first_nl = ch.find("\n")
            heading = ch[3:first_nl].strip() if first_nl != -1 else ch[3:].strip()
            sec_body = ch[first_nl + 1 :].strip() if first_nl != -1 else ""
            sections[heading.lower()] = sec_body
        cache[slug] = {
            "slug": slug,
            "title": str(meta.get("title") or slug),
            "summary": str(meta.get("summary") or ""),
            "sections": sections,
            "full_body": body.strip(),
        }
    return cache


def hydrate_concept_pointers(text: str, concepts_cache: dict[str, dict[str, Any]]) -> tuple[str, int, list[str]]:
    """Expand `{{CONCEPT:slug#section}}` pointers with verified clean LaTeX from `concepts/*.md`."""
    expanded = 0
    missing: list[str] = []

    def _replace(m: re.Match[str]) -> str:
        nonlocal expanded
        slug = m.group(1).strip()
        sec_req = (m.group(2) or "").strip()
        c = concepts_cache.get(slug)
        if not c:
            missing.append(f"{slug}#{sec_req}" if sec_req else slug)
            return m.group(0)
        if sec_req:
            sec_key = sec_req.lower()
            sec_text = c["sections"].get(sec_key)
            if sec_text is None:
                # Fuzzy substring match on heading name (e.g. "Core Formulae")
                for k, v in c["sections"].items():
                    if sec_key in k or k in sec_key:
                        sec_text = v
                        break
            if sec_text:
                expanded += 1
                return f"> *Verified reference hydrated from concept `{slug}` ({sec_req}):*\n\n{sec_text}"
        # Fallback: Core Formulae & Theorems section or summary
        for preferred in ("core formulae & theorems", "geometric intuition & core definition"):
            if preferred in c["sections"]:
                expanded += 1
                return f"> *Verified reference hydrated from concept `{slug}`:*\n\n{c['sections'][preferred]}"
        expanded += 1
        return f"> *Verified summary (`{slug}`):* {c['summary']}"

    return CONCEPT_POINTER_RE.sub(_replace, text), expanded, missing


def extract_body_parts(body: str) -> tuple[str, list[str], list[str]]:
    """Split a part draft body into (executive_summary, logistics_bullets, topic_sections)."""
    exec_summary = ""
    logistics_bullets: list[str] = []
    topic_sections: list[str] = []

    # Strip leading H1 heading
    cleaned = re.sub(r"(?m)^#\s+[^\n]+\n*", "", body.strip(), count=1).strip()

    # Extract > **Executive Summary:** line(s)
    m_exec = re.search(r"(?m)^>\s*\*\*Executive Summary:\*\*\s*(.+)$", cleaned)
    if m_exec:
        exec_summary = m_exec.group(1).strip()
        cleaned = cleaned[: m_exec.start()] + cleaned[m_exec.end() :]

    chunks = H2_SPLIT_RE.split(cleaned.strip())
    for ch in chunks:
        ch = ch.strip()
        if not ch.startswith("## "):
            continue
        first_line = ch.splitlines()[0]
        if re.search(r"Logistics\s*&\s*Errata", first_line, re.IGNORECASE):
            for ln in ch.splitlines()[1:]:
                s = ln.strip()
                if s.startswith("- "):
                    logistics_bullets.append(s)
        else:
            topic_sections.append(ch)

    return exec_summary, logistics_bullets, topic_sections


def format_yaml_list(items: list[str]) -> str:
    return json.dumps(items, ensure_ascii=False)


def hydrate_lecture(
    course_dir: Path,
    lec: dict[str, Any],
    halves_dir: Path,
    denoised_dir: Path,
    concepts_cache: dict[str, dict[str, Any]],
) -> tuple[bool, str]:
    """Hydrate and stitch all available P1..Pn drafts for one lecture."""
    stem = lec["stem"]
    lid = lec["lecture_id"]
    part_files = sorted(halves_dir.glob(f"{stem}_P*.md"))
    if not part_files:
        # Also allow `<Lxx>_P*.md` naming
        part_files = sorted(halves_dir.glob(f"{lid}_P*.md"))
    if not part_files:
        return False, f"{lid}: no part drafts found in {halves_dir}"

    titles: list[str] = []
    all_chapters: list[str] = list(lec.get("chapters", []))
    all_slides_used: list[str] = list(lec.get("chapters", []))
    all_problem_refs: list[str] = []
    all_concepts: list[str] = []
    summaries: list[str] = []
    logistics: list[str] = []
    sections: list[str] = []
    total_expanded = 0
    all_missing: list[str] = []

    for pf in part_files:
        raw = pf.read_text(encoding="utf-8", errors="replace")
        meta, body = parse_frontmatter(raw)
        if meta.get("title"):
            titles.append(str(meta["title"]))
        for k, target in (
            ("chapters", all_chapters),
            ("slides_used", all_slides_used),
            ("problem_refs", all_problem_refs),
            ("concepts", all_concepts),
        ):
            val = meta.get(k)
            if isinstance(val, list):
                target.extend(str(x) for x in val if str(x).strip())

        hydrated_body, exp_cnt, missing = hydrate_concept_pointers(body, concepts_cache)
        total_expanded += exp_cnt
        all_missing.extend(missing)

        es, log_b, secs = extract_body_parts(hydrated_body)
        if es:
            summaries.append(es)
        logistics.extend(log_b)
        sections.extend(secs)

    merged_chapters = unique_preserve_order(all_chapters)
    merged_slides = unique_preserve_order(all_slides_used)
    merged_probs = unique_preserve_order(all_problem_refs)
    merged_concepts = unique_preserve_order(all_concepts)
    merged_logistics = unique_preserve_order(logistics)

    clean_title = titles[0] if titles else f"{lid} ({', '.join(merged_chapters)})"
    # Strip trailing "(Part 1)" / "(P1)" from merged title
    clean_title = re.sub(r"\s*\((?:Part\s*\d+|P\d+)\)\s*$", "", clean_title, flags=re.IGNORECASE).strip()
    ch_span = f"{merged_chapters[0]}–{merged_chapters[-1]}" if len(merged_chapters) > 1 else (merged_chapters[0] if merged_chapters else "")

    fm_lines = [
        "---",
        f"lecture_id: {lid}",
        f"chapters: {format_yaml_list(merged_chapters)}",
        f'title: {json.dumps(clean_title, ensure_ascii=False)}',
        f'source_uuid: "{lec["source_uuid"]}"',
        f'duration: "{lec["duration"]}"',
        f'break_timestamp: "{lec.get("break_timestamp", "none")}"',
        f"slides_used: {format_yaml_list(merged_slides)}",
        f"problem_refs: {format_yaml_list(merged_probs)}",
        f"concepts: {format_yaml_list(merged_concepts)}",
        f"logistics_present: {'true' if merged_logistics else 'false'}",
        "---",
        "",
        f"# {lid}: {clean_title}" + (f" ({ch_span})" if ch_span else ""),
        "",
    ]

    if summaries:
        fm_lines.append(f"> **Executive Summary:** {' '.join(summaries)}")
        fm_lines.append("")

    if merged_logistics:
        fm_lines.append("## [00:00] Logistics & Errata")
        fm_lines.extend(merged_logistics)
        fm_lines.append("")

    for sec in sections:
        fm_lines.append(sec)
        fm_lines.append("")

    denoised_dir.mkdir(parents=True, exist_ok=True)
    out_path = denoised_dir / f"{stem}.md"
    out_path.write_text("\n".join(fm_lines).rstrip() + "\n", encoding="utf-8", newline="\n")

    msg = f"{lid} -> {out_path.name} ({len(part_files)} parts merged, {len(sections)} sections, {total_expanded} pointers hydrated)"
    if all_missing:
        msg += f" [WARN missing pointers: {', '.join(all_missing)}]"
    return True, msg


def main() -> int:
    parser = argparse.ArgumentParser(description="Stage 0E: Hydrate concept pointers and stitch Pass 1 part drafts.")
    add_course_cli_args(parser)
    parser.add_argument(
        "--lecture",
        default=None,
        help="Optional single lecture ID to hydrate (e.g. L17). Omit to hydrate all lectures with drafts.",
    )
    args = parser.parse_args()

    paths = resolve_course_paths(args.course, args.courses_dir, args.course_dir)
    order_path = paths.dossiers_dir / "lecture_order.json"
    if not order_path.exists():
        print(f"ERROR: Missing {order_path}", file=sys.stderr)
        return 1

    order_data = json.loads(order_path.read_text(encoding="utf-8"))
    lectures = order_data.get("lectures", [])
    halves_dir = paths.denoised_dir / "halves"
    concepts_cache = load_verified_concepts(paths.course_dir)

    hydrated_count = 0
    for lec in lectures:
        if args.lecture and lec["lecture_id"].upper() != args.lecture.upper():
            continue
        ok, msg = hydrate_lecture(paths.course_dir, lec, halves_dir, paths.denoised_dir, concepts_cache)
        if ok:
            lec["status"] = "denoised"
            hydrated_count += 1
            print(f"[Hydrate OK] {msg}")
        elif args.lecture:
            print(f"[Hydrate MISS] {msg}", file=sys.stderr)
            return 1

    if hydrated_count > 0:
        order_path.write_text(json.dumps(order_data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    print(f"[Stage 0E] Hydrated {hydrated_count} lecture dossier(s) for {paths.course_code}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
