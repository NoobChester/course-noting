#!/usr/bin/env python3
"""
Stage 0C: Build a lightweight Canonical Concept Glossary & Active Syllabus Boundary
from uploaded slide titles, slide highlights, and course notes headings.

Works both inside `course-noting` (`course_content.json`) and standalone
(direct PDF scan via PyMuPDF or filename fallback).

Outputs:
  - dossiers/canonical_glossary.json
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from _course_paths import (
    add_course_cli_args,
    extract_pdf_text_pages,
    extract_unit_title,
    find_existing_pdfs,
    format_relative_to,
    parse_unit_id,
    resolve_course_paths,
)

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

PAGE_SPLIT_RE = re.compile(r"^---\s*Page\s+(\d+)\s*/\s*(\d+)\s*---\s*$", re.MULTILINE)
FOOTER_RE = re.compile(
    r"^(?:"
    r"[A-Z]{2,6}\d{3,4}\s+(?:Chapter|Week|Lecture|Module|Unit|Topic)\s+\d+\s+\d+\s*/\s*\d+|"
    r"(?:Chapter|Week|Lecture|Module|Unit)\s+\d+\s*[|\-–]?\s*\d+\s*/\s*\d+|"
    r"\d+\s*/\s*\d+"
    r")$",
    re.IGNORECASE,
)

# Generic slide headings to exclude from canonical concept list
NOISE_HEADING_RE = re.compile(
    r"^(?:"
    r"topics(?: in this chapter)?\??|today\??|housekeeping|summary|upshot|comments?|remarks?.*|"
    r"exercises?\b.*|examples?\b.*|answers?\b.*|solutions?\b.*|proof\b.*|the remaining proof.*|"
    r"motivation|overview|recap.*|review|recall.*|outline|references?|further reading|"
    r"reducing possibilities|simplifying\b.*|why\s+[\"“].*|repeated|without proof|partial proof.*|"
    r"part\s*\(?\d+.*|consequences?$|several possibilities$|endnotes?$|"
    r"an?\s+(?:equality|inequality|example|exercise|observation|application|theorem|corollary|lemma|brief summary.*|comparison.*|bit of proof.*)|"
    r"some\s+examples?|important\s+(?:inequalities|facts|properties|results)|"
    r"definitions?$|theorems?$|lemmas?$|propositions?$|corollaries?$|"
    r"warning!|caution!|note:|notation$|but what is it.*|agenda$|learning outcomes?$"
    r")$",
    re.IGNORECASE,
)

CONTINUED_SUFFIX_RE = re.compile(
    r"\s*(?:\((?:continued|cont\.?|part\s*[ivx\d]+|repeated)\)|,\s*(?:repeated|part\s*\d+|continued)|[.,]\s*\d+)\s*$",
    re.IGNORECASE,
)

NOTES_LECTURE_RE = re.compile(r"^(?:LECTURE|CHAPTER|MODULE|UNIT|WEEK)\s+(\d+)\s*$", re.IGNORECASE)
NOTES_NAMED_THM_RE = re.compile(
    r"^(Theorem|Proposition|Lemma|Corollary|Definition|Algorithm|Law|Principle)\s+\d+\.\d+\s*\(([^)]{3,70})\)",
    re.IGNORECASE,
)
NOTES_SECTION_RE = re.compile(r"^\d+\.\s+([A-Z][A-Za-z0-9\s,'’\-–/()\[\]∞]{3,75})$")


def slugify(text: str) -> str:
    s = text.lower().replace("’", "").replace("'", "")
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s[:64]


def clean_heading(raw: str) -> str:
    t = raw.strip()
    t = re.sub(r"[︃︄︂⃓]+.*$", "", t).strip()
    t = re.sub(r"\s*\(†\)\s*|\s*†\s*", "", t).strip()
    for _ in range(2):
        t = CONTINUED_SUFFIX_RE.sub("", t).strip(" .:-–")
    t = re.sub(r"\s*[–-]\s*Proof.*$", "", t, flags=re.IGNORECASE).strip()
    t = re.sub(r":\s*Proof.*$", "", t, flags=re.IGNORECASE).strip()
    t = re.sub(r"\s{2,}", " ", t)
    if t.count("(") > t.count(")") and "(" in t:
        t = t[: t.rfind("(")].strip()
    return t


def is_clean_concept_title(title: str) -> bool:
    if not title or len(title) < 4 or len(title) > 85:
        return False
    if NOISE_HEADING_RE.match(title):
        return False
    if title.startswith(("Suppose ", "Let ", "If ", "For ", "Show ", "Find ", "Define ", "Compute ", "Evaluate ", "We ", "When ", "What ", "How ", "Why ")):
        return False
    if sum(ch.isalpha() for ch in title) < 4:
        return False
    if any(sym in title for sym in ("=", "≤", "≥", "∈", "↦", "→", "∫", "∑")):
        return False
    return True


NAMED_INLINE_RESULT_RE = re.compile(
    r"\b(?:the\s+)?([A-Z][A-Za-z0-9’'\-–]+(?:\s+[A-Z][A-Za-z0-9’'\-–]+){0,2}\s+"
    r"(?:Lemma|Inequality|Theorem|Formula|Rule|Identity|Equation|Equations|"
    r"Criterion|Test|Law|Principle|Algorithm|Method|Transform|Distribution|"
    r"Bound|Postulate|Axiom|Decomposition|Condition|Model|Approximation))\b"
)


def extract_named_results(text: str) -> list[str]:
    """Harvest properly capitalized named STEM theorems, laws, algorithms, and identities."""
    results: list[str] = []
    seen: set[str] = set()
    skip_first = {
        "a", "an", "any", "some", "other", "same", "next", "last", "first", "second",
        "important", "following", "above", "below", "main", "key", "general", "special",
        "usual", "standard", "similar", "new", "one", "two",
    }
    for m in NAMED_INLINE_RESULT_RE.finditer(text):
        cand = clean_heading(m.group(1))
        cand = re.sub(
            r"^(?:The|This|That|Our|Using|By|From|Of|In|For|Via|With|See|Prove|Apply)\s+",
            "",
            cand,
        ).strip()
        if not cand or len(cand) < 6 or len(cand) > 65:
            continue
        words = cand.split()
        if len(words) < 2 or words[0].lower() in skip_first:
            continue
        if not is_clean_concept_title(cand):
            continue
        k = cand.lower()
        if k not in seen:
            seen.add(k)
            results.append(cand)
    return results


def extract_slide_headings(ext_text: str) -> list[str]:
    """Extract clean conceptual slide titles and named results."""
    pages = PAGE_SPLIT_RE.split(ext_text)
    seen_lower: set[str] = set()
    headings: list[str] = []

    def add_if_new(title: str) -> None:
        if is_clean_concept_title(title) and title.lower() not in seen_lower:
            seen_lower.add(title.lower())
            headings.append(title)

    for i in range(1, len(pages), 3):
        page_num = int(pages[i])
        body = pages[i + 2] if i + 2 < len(pages) else ""
        if page_num == 1:
            continue
        lines = [ln.strip() for ln in body.splitlines() if ln.strip() and not FOOTER_RE.match(ln.strip())]
        if not lines:
            continue
        add_if_new(clean_heading(lines[0]))

        for ln in lines[:12]:
            m_thm = re.match(
                r"^(?:Theorem|Lemma|Proposition|Corollary|Definition|Law|Principle|Algorithm)\s*\(([^)]{4,70})\)",
                ln,
            )
            if m_thm:
                add_if_new(clean_heading(m_thm.group(1)))
            m_lbl = re.match(
                r"^(?:The\s+)?([A-Z][A-Za-z0-9’'\-–\s]{2,45}(?:inequality|lemma|theorem|formula|equations?|law|principle|algorithm|transform|distribution))(?:\s*\([^)]*\))?$",
                ln,
                re.IGNORECASE,
            )
            if m_lbl:
                add_if_new(clean_heading(m_lbl.group(1)))

    return headings


def extract_notes_terms_by_chapter(notes_text: str) -> dict[int, list[str]]:
    """Extract section titles and named theorems per lecture/chapter from course notes."""
    by_ch: dict[int, list[str]] = {}
    cur_ch: int | None = None
    seen: dict[int, set[str]] = {}

    for raw_ln in notes_text.splitlines():
        ln = raw_ln.strip()
        if not ln:
            continue
        m_lec = NOTES_LECTURE_RE.match(ln)
        if m_lec:
            cur_ch = int(m_lec.group(1))
            by_ch.setdefault(cur_ch, [])
            seen.setdefault(cur_ch, set())
            continue
        if cur_ch is None or cur_ch == 0:
            continue

        m_named = NOTES_NAMED_THM_RE.match(ln)
        if m_named:
            name = clean_heading(m_named.group(2))
            if is_clean_concept_title(name) and name.lower() not in seen[cur_ch]:
                seen[cur_ch].add(name.lower())
                by_ch[cur_ch].append(name)
            continue

        m_sec = NOTES_SECTION_RE.match(ln)
        if m_sec:
            name = clean_heading(m_sec.group(1))
            if is_clean_concept_title(name) and name.lower() not in seen[cur_ch]:
                seen[cur_ch].add(name.lower())
                by_ch[cur_ch].append(name)

    return by_ch


def main() -> int:
    parser = argparse.ArgumentParser(description="Stage 0C: Build canonical concept glossary & active syllabus boundary.")
    add_course_cli_args(parser)
    args = parser.parse_args()

    try:
        paths = resolve_course_paths(args.course, args.courses_dir, args.course_dir)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    paths.dossiers_dir.mkdir(parents=True, exist_ok=True)

    hl_by_ch: dict[str, dict[str, Any]] = {}
    hl_path = paths.dossiers_dir / "slide_highlights.json"
    if hl_path.exists():
        try:
            hl_data = json.loads(hl_path.read_text(encoding="utf-8"))
            for ch in hl_data.get("chapters", []):
                hl_by_ch[ch["chapter"]] = ch
        except Exception:
            pass

    slides_meta: list[dict[str, Any]] = []
    notes_terms: dict[int, list[str]] = {}

    if paths.course_content_json.exists():
        try:
            cc = json.loads(paths.course_content_json.read_text(encoding="utf-8"))
        except Exception:
            cc = {}
        slide_idx = 0
        for it in cc.get("items", []):
            cat = it.get("category")
            if cat == "slides":
                slide_idx += 1
                orig = it.get("originalName", "")
                pdf_rel = it.get("relativePath")
                prefix, ch_num, ch_code, _ = parse_unit_id(orig or (pdf_rel or ""), fallback_index=slide_idx)
                ext_rel = it.get("extractedPath")
                ext_text = ""
                if ext_rel and (paths.course_dir / ext_rel).exists():
                    ext_text = (paths.course_dir / ext_rel).read_text(encoding="utf-8", errors="replace")
                elif pdf_rel and (paths.course_dir / pdf_rel).exists():
                    ext_text = extract_pdf_text_pages(paths.course_dir / pdf_rel)

                raw_title = extract_unit_title(ext_text, orig or pdf_rel or ch_code)
                non_exam = ("†" in raw_title) or bool(hl_by_ch.get(ch_code, {}).get("non_examinable"))
                slides_meta.append({
                    "unit_prefix": prefix,
                    "ch_num": ch_num,
                    "ch_code": ch_code,
                    "title": clean_heading(raw_title) or ch_code,
                    "non_examinable": non_exam,
                    "pdf_path": pdf_rel,
                    "extracted_path": ext_rel,
                    "slide_headings": extract_slide_headings(ext_text) if ext_text else [],
                })
            elif cat == "course_notes":
                ext_rel = it.get("extractedPath")
                pdf_rel = it.get("relativePath")
                ntxt = ""
                if ext_rel and (paths.course_dir / ext_rel).exists():
                    ntxt = (paths.course_dir / ext_rel).read_text(encoding="utf-8", errors="replace")
                elif pdf_rel and (paths.course_dir / pdf_rel).exists():
                    ntxt = extract_pdf_text_pages(paths.course_dir / pdf_rel)
                if ntxt:
                    for ch_k, terms in extract_notes_terms_by_chapter(ntxt).items():
                        notes_terms.setdefault(ch_k, []).extend(terms)

    # Standalone fallback when course_content.json is absent or lacks slide/note items
    if not slides_meta:
        for idx, pdf_path in enumerate(find_existing_pdfs(paths.slides_dir), 1):
            prefix, ch_num, ch_code, _ = parse_unit_id(pdf_path.name, fallback_index=idx)
            ext_text = extract_pdf_text_pages(pdf_path)
            raw_title = extract_unit_title(ext_text, pdf_path.name)
            non_exam = ("†" in raw_title) or ("†" in ext_text[:1200]) or bool(
                hl_by_ch.get(ch_code, {}).get("non_examinable")
            )
            slides_meta.append({
                "unit_prefix": prefix,
                "ch_num": ch_num,
                "ch_code": ch_code,
                "title": clean_heading(raw_title) or ch_code,
                "non_examinable": non_exam,
                "pdf_path": format_relative_to(pdf_path, paths.course_dir),
                "extracted_path": None,
                "slide_headings": extract_slide_headings(ext_text) if ext_text else [],
            })

    if not notes_terms:
        for note_pdf in find_existing_pdfs(paths.course_notes_dir):
            ntxt = extract_pdf_text_pages(note_pdf)
            if ntxt:
                for ch_k, terms in extract_notes_terms_by_chapter(ntxt).items():
                    notes_terms.setdefault(ch_k, []).extend(terms)

    slides_meta.sort(key=lambda x: (x["unit_prefix"], x["ch_num"]))

    in_syllabus_chapters = [s["ch_code"] for s in slides_meta]
    non_examinable_chapters = [s["ch_code"] for s in slides_meta if s["non_examinable"]]

    # Compute missing-number gaps per unit prefix only (avoids false gaps on mixed prefixes)
    by_prefix: dict[str, list[int]] = defaultdict(list)
    for s in slides_meta:
        if s["unit_prefix"] != "U":
            by_prefix[s["unit_prefix"]].append(s["ch_num"])

    skipped_chapters: list[str] = []
    for prefix, nums in sorted(by_prefix.items()):
        if len(nums) >= 2:
            present_set = set(nums)
            for n in range(min(nums), max(nums) + 1):
                if n not in present_set:
                    skipped_chapters.append(f"{prefix}{n:02d}")

    chapters_dict: dict[str, Any] = {}
    flat_concepts: list[dict[str, Any]] = []
    global_seen_ids: set[str] = set()

    for s in slides_meta:
        ch_code = s["ch_code"]
        ch_num = s["ch_num"]
        hl_info = hl_by_ch.get(ch_code, {})
        hl_slide_titles = {
            clean_heading(h.get("slide_title", "")).lower()
            for h in hl_info.get("highlights", [])
            if h.get("slide_title")
        }
        hl_pages = sorted({h["page"] for h in hl_info.get("highlights", [])})
        diag_pages = sorted({d["page"] for d in hl_info.get("diagram_pages", [])})

        merged_terms: list[str] = []
        seen_local: set[str] = set()

        def add_term(term: str) -> None:
            t = clean_heading(term)
            if not t:
                return
            k = t.lower()
            if k not in seen_local:
                seen_local.add(k)
                merged_terms.append(t)

        hl_named_terms: set[str] = set()
        for h in hl_info.get("highlights", []):
            for nr in extract_named_results(h.get("text", "")):
                hl_named_terms.add(nr.lower())
                add_term(nr)

        add_term(s["title"])
        for h in s["slide_headings"]:
            add_term(h)
        for nt in notes_terms.get(ch_num, []):
            add_term(nt)

        chapters_dict[ch_code] = {
            "title": s["title"],
            "non_examinable": s["non_examinable"],
            "pdf_path": s["pdf_path"],
            "extracted_path": s["extracted_path"],
            "highlight_pages": hl_pages,
            "diagram_pages": diag_pages,
            "canonical_terms": merged_terms,
        }

        for term in merged_terms:
            cid = slugify(term)
            if not cid:
                continue
            if cid in global_seen_ids:
                cid = f"{cid}-{ch_code.lower()}"
            global_seen_ids.add(cid)
            flat_concepts.append({
                "id": cid,
                "name": term,
                "chapter": ch_code,
                "non_examinable": s["non_examinable"],
                "slide_highlight": (term.lower() in hl_slide_titles) or (term.lower() in hl_named_terms),
            })

    glossary = {
        "course": paths.course_code,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "in_syllabus_chapters": in_syllabus_chapters,
        "non_examinable_chapters": non_examinable_chapters,
        "skipped_or_missing_chapters": skipped_chapters,
        "chapter_count": len(slides_meta),
        "concept_count": len(flat_concepts),
        "chapters": chapters_dict,
        "flat_canonical_concepts": flat_concepts,
    }

    out_path = paths.dossiers_dir / "canonical_glossary.json"
    out_path.write_text(json.dumps(glossary, indent=2, ensure_ascii=False), encoding="utf-8")

    print(
        f"[Stage 0C] Built canonical glossary for {paths.course_code}: "
        f"{len(in_syllabus_chapters)} active units "
        f"(non-examinable: {non_examinable_chapters}, skipped/missing: {skipped_chapters}), "
        f"{len(flat_concepts)} canonical concepts."
    )
    print(f"[Stage 0C] Wrote {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
