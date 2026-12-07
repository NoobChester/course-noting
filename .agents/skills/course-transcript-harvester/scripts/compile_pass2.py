#!/usr/bin/env python3
"""
Stage 0E (Part 2): Deterministic Pass 2 Compiler for `course-transcript-harvester` (0 LLM Credits).

Compiles all hydrated Pass 1 dossiers (`dossiers/denoised/L*.md`, optional `S*.md`),
`dossiers/canonical_glossary.json`, `dossiers/slide_highlights.json`, optional `concepts/*.md`
(for verified prerequisite DAGs), and optional exam question banks (`extra_questions.json` /
`questions/exam-*.md`) into:
  1. `dossiers/index/concept_graph.json` (with prerequisite cycle check)
  2. `dossiers/index/master_index.md` (Sections 1–7 with 100% verified `[[file#heading]]` wikilinks)

Guaranteed compatible with `validate_dossiers.py --stage all`.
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

from _course_paths import add_course_cli_args, resolve_course_paths, unique_preserve_order
from validate_dossiers import parse_frontmatter

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

H2_RE = re.compile(r"^##\s+(.+?)\s*$")
TS_PREFIX_RE = re.compile(r"^\[(?:P\d+\s+)?(\d{1,2}:\d{2}(?::\d{2})?)\]\s*(.*)$")
PROOF_TIER_RE = re.compile(r"\*\*Proof Tier:\*\*\s*(.+)$", re.MULTILINE)
SLIDE_HL_RE = re.compile(r"\*\*Slide Highlight:\*\*\s*(.+)$", re.MULTILINE)
CONCEPT_SLUGS_RE = re.compile(r"\*\*Concept Slugs:\*\*\s*\[([^\]]+)\]", re.MULTILINE)
DIAGRAM_TAG_RE = re.compile(r"\[📊\s*([^\]]+)\]")
PROB_REF_RE = re.compile(r"\bQ\d+(?:\([a-z0-9]+\))?\b")


def slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s or "concept"


def normalize_proof_tier(raw: str) -> str:
    low = raw.lower()
    if "non-examinable" in low or "†" in raw:
        return "Non-Examinable"
    if "must-know" in low:
        return "Must-Know Proof"
    return "Apply Only / Sketch"


def extract_subsection_bullets(section_text: str, subheading: str) -> list[str]:
    m = re.search(rf"(?m)^###\s+{re.escape(subheading)}\s*$", section_text)
    if not m:
        return []
    rest = section_text[m.end() :]
    next_h = re.search(r"(?m)^###?\s+", rest)
    block = rest[: next_h.start()] if next_h else rest
    bullets = []
    for ln in block.splitlines():
        s = ln.strip()
        if s.startswith("- ") or s.startswith("* "):
            bullets.append(s[2:].strip())
    return bullets


def load_course_concept_dag(course_dir: Path) -> dict[str, dict[str, Any]]:
    """Load verified prerequisite DAG from `courses/<CODE>/concepts/*.md` when available."""
    cdir = course_dir / "concepts"
    dag: dict[str, dict[str, Any]] = {}
    if not cdir.exists():
        return dag
    for p in sorted(cdir.glob("*.md")):
        meta, _ = parse_frontmatter(p.read_text(encoding="utf-8", errors="replace"))
        slug = str(meta.get("slug") or p.stem)
        prereqs = meta.get("prerequisites")
        dag[slug] = {
            "slug": slug,
            "title": str(meta.get("title") or slug),
            "week": int(meta["week"]) if str(meta.get("week", "")).isdigit() else 0,
            "prerequisites": [str(x) for x in prereqs] if isinstance(prereqs, list) else [],
        }
    return dag


def load_exam_questions(course_dir: Path, in_syllabus: set[str]) -> list[dict[str, Any]]:
    """Load structured practice/past exam questions from `questions/exam-*.md` if present."""
    qdir = course_dir / "questions"
    if not qdir.exists():
        return []
    out: list[dict[str, Any]] = []
    for p in sorted(qdir.glob("exam-*.md")):
        raw = p.read_text(encoding="utf-8", errors="replace")
        m = re.match(r"^---\s*\n(.*?)\n---", raw, re.S)
        if not m:
            continue
        fm_raw = m.group(1).strip()
        meta: dict[str, Any] = {}
        if fm_raw.startswith("{"):
            try:
                meta = json.loads(fm_raw)
            except json.JSONDecodeError:
                continue
        else:
            meta, _ = parse_frontmatter(raw)
        qid = str(meta.get("id") or p.stem)
        non_exam = bool(meta.get("isNonExaminable", False))
        c_list = meta.get("concepts", [])
        out.append({
            "paper": str(meta.get("source") or "Practice Final Exam"),
            "question": qid,
            "title": str(meta.get("title") or qid),
            "chapters": [],
            "in_current_syllabus": not non_exam,
            "concepts": [str(x) for x in c_list] if isinstance(c_list, list) else [],
            "archetype": str(meta.get("topic") or "Exam Question"),
        })
    return out


def check_dag_acyclic(nodes: dict[str, list[str]]) -> list[str]:
    """Return any cycle descriptions found in a directed prerequisite graph."""
    state: dict[str, int] = {}
    cycles: list[str] = []

    def dfs(u: str) -> None:
        state[u] = 1
        for v in nodes.get(u, []):
            if v not in nodes:
                continue
            if state.get(v) == 1:
                cycles.append(f"{u} -> {v}")
            elif state.get(v, 0) == 0:
                dfs(v)
        state[u] = 2

    for u in nodes:
        if state.get(u, 0) == 0:
            dfs(u)
    return cycles


def main() -> int:
    parser = argparse.ArgumentParser(description="Stage 0E: Deterministically compile Pass 2 master_index.md & concept_graph.json.")
    add_course_cli_args(parser)
    parser.add_argument(
        "--output-dir",
        default=None,
        help="Optional override output directory (useful for dry-run testing without overwriting dossiers/index/).",
    )
    args = parser.parse_args()

    paths = resolve_course_paths(args.course, args.courses_dir, args.course_dir)
    out_dir = Path(args.output_dir).resolve() if args.output_dir else paths.index_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    if not paths.denoised_dir.exists():
        print(f"ERROR: Missing denoised directory: {paths.denoised_dir}", file=sys.stderr)
        return 1

    dossier_files = sorted(
        p for p in paths.denoised_dir.glob("*.md")
        if re.match(r"^[LS]\d+", p.name, re.IGNORECASE)
    )
    if not dossier_files:
        print(f"ERROR: No L*.md / S*.md files found in {paths.denoised_dir}", file=sys.stderr)
        return 1

    glossary: dict[str, Any] = {}
    g_path = paths.dossiers_dir / "canonical_glossary.json"
    if g_path.exists():
        glossary = json.loads(g_path.read_text(encoding="utf-8"))

    in_syllabus_chapters: list[str] = list(glossary.get("in_syllabus_chapters", []))
    non_examinable_chapters: list[str] = list(glossary.get("non_examinable_chapters", []))
    skipped_chapters: list[str] = list(glossary.get("skipped_or_missing_chapters", []))
    in_syllabus_set = set(in_syllabus_chapters)

    hl_counts_by_ch: dict[str, int] = {}
    hl_path = paths.dossiers_dir / "slide_highlights.json"
    if hl_path.exists():
        for ch_obj in json.loads(hl_path.read_text(encoding="utf-8")).get("chapters", []):
            hl_counts_by_ch[ch_obj["chapter"]] = len(ch_obj.get("highlights", []))

    course_concept_dag = load_course_concept_dag(paths.course_dir)
    exam_questions = load_exam_questions(paths.course_dir, in_syllabus_set)

    lectures_json: list[dict[str, Any]] = []
    supp_json: list[dict[str, Any]] = []
    concepts_by_id: dict[str, dict[str, Any]] = {}
    logistics_log: list[dict[str, Any]] = []
    diagram_queue: list[dict[str, Any]] = []
    mark_trap_rows: list[tuple[str, str, str]] = []  # (chapter, wikilink, trap)

    for df in dossier_files:
        raw = df.read_text(encoding="utf-8", errors="replace")
        meta, body = parse_frontmatter(raw)
        is_supp = df.name.upper().startswith("S")
        lid = str(meta.get("lecture_id") or df.stem.split("_")[0].upper())
        chapters = [str(c) for c in (meta.get("chapters") or meta.get("units") or [])]
        primary_ch = chapters[0] if chapters else "General"
        title = str(meta.get("title") or df.stem)
        dur = str(meta.get("duration") or "")
        src_uuid = str(meta.get("source_uuid") or "")

        if is_supp:
            supp_json.append({
                "source_id": lid,
                "file": df.name,
                "title": title,
                "overrides_current_logistics": False,
                "chapters": chapters,
            })
        else:
            lectures_json.append({
                "lecture_id": lid,
                "file": df.name,
                "source_uuid": src_uuid,
                "title": title,
                "chapters": chapters,
                "duration": dur,
            })

        # Split body into `## ` sections while recording exact heading text for valid wikilinks
        lines = body.splitlines()
        h2_indices = [i for i, ln in enumerate(lines) if H2_RE.match(ln)]
        for pos, start_i in enumerate(h2_indices):
            end_i = h2_indices[pos + 1] if pos + 1 < len(h2_indices) else len(lines)
            exact_heading = H2_RE.match(lines[start_i]).group(1).strip()  # type: ignore[union-attr]
            sec_text = "\n".join(lines[start_i + 1 : end_i])
            wikilink = f"[[{df.stem}#{exact_heading}]]"

            m_ts = TS_PREFIX_RE.match(exact_heading)
            sec_ts = m_ts.group(1) if m_ts else "00:00"
            sec_title = (m_ts.group(2) if m_ts else exact_heading).strip()

            # Diagrams
            for dm in DIAGRAM_TAG_RE.finditer(sec_text):
                diagram_queue.append({
                    "chapter": primary_ch,
                    "lecture_id": lid,
                    "wikilink": wikilink,
                    "detail": dm.group(1).strip(),
                })

            # Logistics section
            if re.search(r"Logistics\s*&\s*Errata", exact_heading, re.IGNORECASE):
                for ln in sec_text.splitlines():
                    s = ln.strip()
                    if s.startswith("- "):
                        note_txt = s[2:].strip()
                        logistics_log.append({
                            "lecture_id": lid,
                            "timestamp": sec_ts,
                            "category": "logistics",
                            "note": note_txt,
                            "wikilink": wikilink,
                            "authoritative": not is_supp,
                        })
                continue

            # Skip pure wrap-up headings from Concept Matrix
            if re.search(r"Wrap-Up|Podium Q&A|Non-Mathematical", sec_title, re.IGNORECASE):
                continue

            m_tier = PROOF_TIER_RE.search(sec_text)
            tier = normalize_proof_tier(m_tier.group(1)) if m_tier else "Apply Only / Sketch"

            m_hl = SLIDE_HL_RE.search(sec_text)
            hl_str = m_hl.group(1).strip() if m_hl else ""
            has_hl = bool(hl_str and "none" not in hl_str.lower() and "★" in hl_str)
            hl_pages = re.findall(r"Ch\d+\s*p\.\d+", hl_str)

            m_slugs = CONCEPT_SLUGS_RE.search(sec_text)
            explicit_slugs = (
                [s.strip().strip('"').strip("'") for s in m_slugs.group(1).split(",") if s.strip()]
                if m_slugs
                else []
            )
            cid = explicit_slugs[0] if explicit_slugs else slugify(sec_title)
            cname = course_concept_dag[cid]["title"] if cid in course_concept_dag else sec_title

            traps = extract_subsection_bullets(sec_text, "Required Hypotheses & Mark Traps")
            for tr in traps[:3]:
                mark_trap_rows.append((primary_ch, wikilink, tr))

            prob_refs = unique_preserve_order(PROB_REF_RE.findall(sec_text))
            in_curr = (primary_ch in in_syllabus_set if in_syllabus_set else True) and (tier != "Non-Examinable")

            if cid not in concepts_by_id:
                concepts_by_id[cid] = {
                    "id": cid,
                    "name": cname,
                    "chapter": primary_ch,
                    "in_current_syllabus": in_curr,
                    "proof_tier": tier,
                    "slide_highlight": has_hl,
                    "highlight_pages": list(hl_pages),
                    "lectures": [f"{df.stem}#{exact_heading}"],
                    "prerequisites": list(course_concept_dag.get(cid, {}).get("prerequisites", [])),
                    "problem_refs": list(prob_refs),
                    "exam_hits": [],
                    "mark_traps": list(traps[:4]),
                }
            else:
                entry = concepts_by_id[cid]
                if f"{df.stem}#{exact_heading}" not in entry["lectures"]:
                    entry["lectures"].append(f"{df.stem}#{exact_heading}")
                if tier == "Must-Know Proof":
                    entry["proof_tier"] = "Must-Know Proof"
                if has_hl:
                    entry["slide_highlight"] = True
                entry["highlight_pages"] = unique_preserve_order(entry["highlight_pages"] + hl_pages)
                entry["problem_refs"] = unique_preserve_order(entry["problem_refs"] + prob_refs)
                entry["mark_traps"] = unique_preserve_order(entry["mark_traps"] + traps)[:6]

    # Attach exam hits to matching concepts
    for eq in exam_questions:
        for cslug in eq["concepts"]:
            if cslug in concepts_by_id:
                concepts_by_id[cslug]["exam_hits"].append({
                    "paper": eq["paper"],
                    "question": eq["question"],
                    "in_current_syllabus": eq["in_current_syllabus"],
                })

    # Cycle check on prerequisites
    prereq_map = {cid: c["prerequisites"] for cid, c in concepts_by_id.items()}
    cycles = check_dag_acyclic(prereq_map)
    if cycles:
        print(f"WARNING: Prerequisite cycles detected: {cycles}", file=sys.stderr)

    concepts_list = sorted(concepts_by_id.values(), key=lambda c: (c["chapter"], c["name"]))

    cg_payload = {
        "course": paths.course_code,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "in_syllabus_chapters": in_syllabus_chapters,
        "non_examinable_chapters": non_examinable_chapters,
        "skipped_or_missing_chapters": skipped_chapters,
        "lectures": lectures_json,
        "supplementary_sources": supp_json,
        "concepts": concepts_list,
        "past_exam_questions": exam_questions,
        "logistics": logistics_log,
    }
    cg_path = out_dir / "concept_graph.json"
    cg_path.write_text(json.dumps(cg_payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")

    # Build master_index.md (Sections 1-7, zero broken wikilinks)
    md: list[str] = [
        f"# {paths.course_code} — Cross-Lecture & Syllabus-Aware Master Index",
        "",
        f"- **Generated deterministically via `compile_pass2.py`** (0 LLM tokens)",
        f"- **Active Syllabus Units:** {', '.join(in_syllabus_chapters) or 'All'}",
        f"- **Skipped / Missing Units:** {', '.join(skipped_chapters) or 'None'}",
        f"- **Official Lectures Indexed:** {len(lectures_json)} | **Concepts:** {len(concepts_list)} | **Exam Questions:** {len(exam_questions)}",
        "",
        "## Section 1: Course Coverage Map",
        "",
        "| Lecture ID | Units | Title | Duration | Slide Highlights | File |",
        "| :--- | :--- | :--- | :--- | ---: | :--- |",
    ]
    for lec in lectures_json:
        ch_str = ", ".join(lec["chapters"])
        hl_cnt = sum(hl_counts_by_ch.get(ch, 0) for ch in lec["chapters"])
        md.append(f"| **{lec['lecture_id']}** | {ch_str} | {lec['title']} | `{lec['duration']}` | {hl_cnt} | `{lec['file']}` |")

    if supp_json:
        md.append("")
        md.append("*Supplementary Sources (`overrides_current_logistics: false`):* " + ", ".join(f"`{s['source_id']}` ({s['title']})" for s in supp_json))

    md.extend([
        "",
        "## Section 2: Concept & Theorem Matrix",
        "",
        "| Canonical Concept / Theorem | Unit | Proof Tier | Slide Highlight | Lectures | Problem Refs | Exam Hits |",
        "| :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
    ])
    for c in concepts_list:
        lec_links = ", ".join(f"[[{ref}]]" for ref in c["lectures"][:4])
        hl_badge = "★ " + ", ".join(c["highlight_pages"][:3]) if c["slide_highlight"] else "—"
        probs = ", ".join(c["problem_refs"][:5]) if c["problem_refs"] else "—"
        hits = ", ".join(h["question"] for h in c["exam_hits"][:4]) if c["exam_hits"] else "—"
        oos_badge = " `[Out of Current Syllabus?]`" if not c["in_current_syllabus"] else ""
        md.append(f"| **{c['name']}**{oos_badge} | {c['chapter']} | `{c['proof_tier']}` | {hl_badge} | {lec_links} | {probs} | {hits} |")

    md.extend([
        "",
        "## Section 3: Prerequisite & Proof Dependency Chain",
        "",
        "```mermaid",
        "flowchart TD",
    ])
    edges_emitted = 0
    for c in concepts_list:
        tgt = re.sub(r"[^a-zA-Z0-9_]", "_", c["id"])
        for pre in c["prerequisites"]:
            if pre in concepts_by_id or pre in course_concept_dag:
                src = re.sub(r"[^a-zA-Z0-9_]", "_", pre)
                md.append(f"  {src} --> {tgt}")
                edges_emitted += 1
    if edges_emitted == 0:
        md.append("  NoEdges[\"No explicit prerequisite edges declared yet\"]")
    md.append("```")

    md.extend([
        "",
        "## Section 4: Mark-Protection Checklist (Hypotheses & Traps)",
        "",
    ])
    if mark_trap_rows:
        by_ch: dict[str, list[tuple[str, str]]] = defaultdict(list)
        for ch, wl, trap in mark_trap_rows:
            by_ch[ch].append((wl, trap))
        for ch in sorted(by_ch):
            md.append(f"### {ch}")
            for wl, trap in by_ch[ch][:25]:
                md.append(f"- {wl}: {trap}")
            md.append("")
    else:
        md.append("*(No mark traps extracted yet.)*")

    md.extend([
        "",
        "## Section 5: Syllabus-Aware Past-Exam Heat Map",
        "",
    ])
    if exam_questions:
        md.extend([
            "| Paper & Q# | Topic / Archetype | In Current Syllabus? | Mapped Concepts |",
            "| :--- | :--- | :--- | :--- |",
        ])
        for eq in exam_questions:
            in_syl = "Yes" if eq["in_current_syllabus"] else "`[Out of Current Syllabus?]`"
            c_refs = ", ".join(f"`{c}`" for c in eq["concepts"]) or "—"
            md.append(f"| `{eq['question']}` ({eq['paper']}) | {eq['archetype']} | {in_syl} | {c_refs} |")
    else:
        md.append("*(No structured exam question files found in `questions/exam-*.md`.)*")

    md.extend([
        "",
        "## Section 6: Consolidated Logistics & Errata Log",
        "",
    ])
    if logistics_log:
        for item in logistics_log:
            tag = "" if item.get("authoritative", True) else " *(supplementary — does not override official lectures)*"
            md.append(f"- **{item['lecture_id']} `[{item['timestamp']}]`** {item['wikilink']}: {item['note']}{tag}")
    else:
        md.append("*(No logistics or errata recorded.)*")

    md.extend([
        "",
        "## Section 7: Diagram & Visual Queue",
        "",
    ])
    if diagram_queue:
        md.extend([
            "| Unit | Lecture | Reference | Diagram / Figure |",
            "| :--- | :--- | :--- | :--- |",
        ])
        for d in diagram_queue:
            md.append(f"| {d['chapter']} | {d['lecture_id']} | {d['wikilink']} | {d['detail']} |")
    else:
        md.append("*(No `[📊 ...]` diagram tags found in Pass 1 dossiers.)*")

    mi_path = out_dir / "master_index.md"
    mi_path.write_text("\n".join(md).rstrip() + "\n", encoding="utf-8", newline="\n")

    print(
        f"[Stage 0E Pass 2] Compiled {cg_path} and {mi_path} "
        f"({len(lectures_json)} lectures, {len(concepts_list)} concepts, {len(exam_questions)} exam Qs, {len(diagram_queue)} diagrams)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
