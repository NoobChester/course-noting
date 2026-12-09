#!/usr/bin/env python3
"""
Deterministic Layer 2 Lecture Companion Distiller (Zero LLM Tokens).
Generates courses/<CODE>/lectures/L<NN>_<unit>.md from verified Layer A dossiers
(dossiers/denoised/L*.md + dossiers/lecture_order.json), preserving sourceAudio
seek links, canonical concepts, structured insights[], and optional curated
questionHints[] JSON overlays.
"""

import argparse
import glob
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _study_hub_paths import add_course_cli_args, load_bundle_packs, resolve_course_dir, split_frontmatter_raw


NOISE_PHRASES = (
    "bright pink ink",
    "visual remark",
    "not to swear",
    "stayed slightly late",
    "break was called",
    "timetable clash",
    "office hours",
)


def strip_dossier_tags(text):
    text = re.sub(r"`?\[(?:SLIDE|📊|Diagram)[^\]]*\]`?", "", text)

    def _replace_verify(m):
        inner = m.group(1)
        lm = re.search(r"\(likely ([^)]+)\)", inner)
        return lm.group(1).strip() if lm else ""

    text = re.sub(r"`?\[\?\s*verify audio([^\]]*)\]`?", _replace_verify, text)
    text = re.sub(r"\[\[(\w+[^\]#|]*)#[^\]]*\]\]", "", text)
    text = re.sub(r"^(?:`?\[\d+:\d+(?::\d+)?\]`?[\s,;:\-–—]*)+", "", text)
    text = re.sub(r"\s{2,}", " ", text).strip()
    text = re.sub(r"^[,;:\s\-–—]+", "", text)
    return text


def clean_bullet(line):
    line = re.sub(r"^[-*]\s+", "", line).strip()
    ts_m = re.match(r"^`?\[(\d+:\d+(?::\d+)?)\]`?[\s,;:\-–—]*(.+)$", line)
    inline_ts = None
    if ts_m:
        inline_ts = ts_m.group(1)
        line = ts_m.group(2)
    line = strip_dossier_tags(line)
    if line.endswith(":**") or line.endswith(":"):
        return inline_ts, ""
    return inline_ts, line


def extract_sections(body):
    parts = re.split(r"^##\s+\[([^\]]+)\]\s+(.+)$", body, flags=re.M)
    sections = []
    for i in range(1, len(parts), 3):
        sections.append((parts[i].strip(), parts[i + 1].strip(), parts[i + 2].strip()))
    return sections


def pick_first_slug(sec_body, valid_concepts, fallback_slug):
    m = re.search(r"\*\*Concept Slugs:\*\*\s*\[([^\]]+)\]", sec_body)
    if m:
        for s in m.group(1).split(","):
            s = s.strip().strip('"').strip("'")
            if s in valid_concepts:
                return s
    return fallback_slug


def infer_week(lid, slot, chapters, dossier_meta):
    if isinstance(dossier_meta.get("week"), int):
        return dossier_meta["week"]
    if slot:
        m = re.search(r"\bW(?:k|eek)?\s*0*(\d+)\b", slot, re.IGNORECASE)
        if m:
            # Prefer chapter week when a lecture is pre-taught in an adjacent week (e.g. L05_wk04 taught W3)
            if chapters and len(chapters) == 1:
                cm = re.search(r"(\d+)", str(chapters[0]))
                if cm and abs(int(cm.group(1)) - int(m.group(1))) <= 1 and int(cm.group(1)) > int(m.group(1)):
                    return int(cm.group(1))
            return int(m.group(1))
    if chapters:
        cm = re.search(r"(\d+)", str(chapters[0]))
        if cm:
            return int(cm.group(1))
    return 1


def resolve_audio_path(cdir, source_uuid):
    if not source_uuid:
        return ""
    audio_dir = os.path.join(cdir, "raw_files", "audio")
    if not os.path.isdir(audio_dir):
        return ""
    for ext in ("m4a", "mp3", "wav", "ogg", "webm", "mp4"):
        cand = f"raw_files/audio/lecture_{source_uuid}.{ext}"
        if os.path.exists(os.path.join(cdir, cand)):
            return cand
    matches = sorted(glob.glob(os.path.join(audio_dir, f"*{source_uuid}*")))
    if matches:
        return "raw_files/audio/" + os.path.basename(matches[0])
    return ""


def load_existing_hints(lectures_dir):
    preserved = {}
    if not os.path.isdir(lectures_dir):
        return preserved
    for p in glob.glob(os.path.join(lectures_dir, "*.md")):
        raw = open(p, encoding="utf-8", errors="ignore").read()
        fm_raw, _ = split_frontmatter_raw(raw)
        if not fm_raw or not fm_raw.strip().startswith("{"):
            continue
        try:
            meta = json.loads(fm_raw)
        except Exception:
            continue
        stem = meta.get("id") or os.path.basename(p)[:-3]
        lid_m = re.match(r"^(L\d+)", stem)
        hints = meta.get("questionHints") or []
        if hints:
            preserved[stem] = hints
            if lid_m:
                preserved[lid_m.group(1)] = hints
    return preserved


def main():
    parser = argparse.ArgumentParser(description="Deterministically distill Layer 2 lectures from Layer A dossiers.")
    add_course_cli_args(parser)
    parser.add_argument("--hints-json", default=None, help="Optional JSON mapping L<NN> or <stem> -> questionHints[]")
    parser.add_argument("--preserve-hints", action="store_true", help="Preserve existing questionHints[] from courses/<CODE>/lectures/*.md")
    parser.add_argument("--clean-placeholders", action="store_true", help="Remove empty lecture-w*-outline-*.md placeholder files")
    parser.add_argument("--max-insights", type=int, default=5, help="Max curated insights per lecture (default: 5)")
    parser.add_argument("--dry-run", action="store_true", help="Preview summary without writing files")
    args = parser.parse_args()

    repo_root, code, cdir = resolve_course_dir(args)
    bp = load_bundle_packs(repo_root)
    course_id = code.lower()
    cfg_path = os.path.join(cdir, "course.json")
    if os.path.exists(cfg_path):
        try:
            course_id = json.load(open(cfg_path, encoding="utf-8")).get("id", course_id).lower()
        except Exception:
            pass

    dossiers_dir = os.path.join(cdir, "dossiers", "denoised")
    if not os.path.isdir(dossiers_dir):
        print(f"ERROR: No dossiers/denoised directory found at {dossiers_dir}", file=sys.stderr)
        return 1

    # Load canonical concept slugs from courses/<CODE>/concepts/ (fallback to canonical_glossary if none)
    concepts_dir = os.path.join(cdir, "concepts")
    valid_concepts = set()
    if os.path.isdir(concepts_dir):
        for p in glob.glob(os.path.join(concepts_dir, "*.md")):
            cm, _ = bp.parse_markdown_with_frontmatter(p)
            valid_concepts.add(cm.get("slug") or os.path.basename(p)[:-3])

    # Load existing questions for concept/week linking
    questions = {}
    questions_dir = os.path.join(cdir, "questions")
    if os.path.isdir(questions_dir):
        for p in sorted(glob.glob(os.path.join(questions_dir, "*.md"))):
            qm, _ = bp.parse_markdown_with_frontmatter(p)
            qid = qm.get("id") or os.path.basename(p)[:-3]
            questions[qid] = qm

    # Load lecture_order.json if present
    order_map = {}
    order_list = []
    lo_path = os.path.join(cdir, "dossiers", "lecture_order.json")
    if os.path.exists(lo_path):
        lo_data = json.load(open(lo_path, encoding="utf-8"))
        for item in lo_data.get("lectures", []):
            order_map[item["stem"]] = item
            order_list.append(item)

    dossier_files = sorted(glob.glob(os.path.join(dossiers_dir, "L*.md")))
    if not dossier_files:
        print(f"ERROR: No denoised L*.md dossiers found in {dossiers_dir}", file=sys.stderr)
        return 1

    hints_overlay = {}
    lectures_dir = os.path.join(cdir, "lectures")
    if args.preserve_hints:
        hints_overlay.update(load_existing_hints(lectures_dir))
    if args.hints_json:
        with open(args.hints_json, encoding="utf-8") as hf:
            hints_overlay.update(json.load(hf))

    if not args.dry_run:
        os.makedirs(lectures_dir, exist_ok=True)
        if args.clean_placeholders:
            for old in glob.glob(os.path.join(lectures_dir, "lecture-w*-outline-*.md")):
                os.remove(old)

    created = 0
    for dpath in dossier_files:
        stem = os.path.basename(dpath)[:-3]
        raw = open(dpath, encoding="utf-8").read()
        dmeta, dbody = bp.parse_markdown_with_frontmatter(dpath)
        linfo = order_map.get(stem, {})

        lid = str(linfo.get("lecture_id") or dmeta.get("lecture_id") or stem.split("_")[0]).upper()
        lnum_m = re.search(r"(\d+)", lid)
        lnum = int(lnum_m.group(1)) if lnum_m else created + 1
        chapters = linfo.get("chapters") or dmeta.get("chapters") or []
        term_slot = linfo.get("term_slot") or dmeta.get("date") or f"L{lnum:02d}"
        week = infer_week(lid, term_slot, chapters, dmeta)
        title = linfo.get("title") or dmeta.get("title") or stem
        if not str(title).startswith(f"{lid}:"):
            title = f"{lid}: {title}"

        source_uuid = linfo.get("source_uuid") or dmeta.get("source_uuid") or ""
        slides_pdf = ""
        if linfo.get("slides_pdf"):
            slides_pdf = linfo["slides_pdf"][0]
        elif isinstance(dmeta.get("slides_used"), list):
            for s in dmeta["slides_used"]:
                if ".pdf" in str(s):
                    slides_pdf = str(s)
                    break

        source_transcript = linfo.get("clean_transcript") or ""
        if not source_transcript and source_uuid:
            cand_tr = f"raw_files/transcripts_clean/lecture_{source_uuid}.md"
            if os.path.exists(os.path.join(cdir, cand_tr)):
                source_transcript = cand_tr

        source_audio = resolve_audio_path(cdir, source_uuid)
        dossier_concepts = [c for c in (dmeta.get("concepts") or []) if not valid_concepts or c in valid_concepts]
        default_slug = dossier_concepts[0] if dossier_concepts else (sorted(valid_concepts)[0] if valid_concepts else "general")

        sections = extract_sections(dbody)
        content_secs = [
            (ts, t, sb)
            for ts, t, sb in sections
            if not any(k in t.lower() for k in ("logistics", "errata", "break", "wrap-up", "wrap up"))
        ]
        topics = [t for _, t, _ in content_secs][:10]

        insights = []
        seen_titles = set()

        # 1. Extract high-signal exam/scope announcements from Logistics & Errata
        log_sec = next((s for s in sections if "logistics" in s[1].lower() or "errata" in s[1].lower()), None)
        if log_sec:
            for line in log_sec[2].splitlines():
                if not line.strip().startswith("-"):
                    continue
                low = line.lower()
                if any(k in low for k in ("exam", "formula sheet", "scope", "blueprint", "not assessed", "not examined", "excluded")):
                    its, cleaned = clean_bullet(line)
                    if len(cleaned) < 40 or len(insights) >= 2:
                        continue
                    if any(n in cleaned.lower() for n in NOISE_PHRASES):
                        continue
                    ititle = "Assessment & Exam Scope Note"
                    if "no formula sheet" in low:
                        ititle = "No Formula Sheet Policy"
                    elif "exponential map" in low:
                        ititle = "Exponential Map Excluded from Exam"
                    elif "final exam structure" in low or "blueprint" in low:
                        ititle = "Final Exam Structure & Blueprint"
                    elif "not examined" in low or "not directly examined" in low:
                        ititle = "Non-Examinable Syllabus Boundary"
                    if ititle in seen_titles:
                        continue
                    seen_titles.add(ititle)
                    insights.append({
                        "id": f"{lid}-ins-{len(insights)+1}",
                        "conceptSlug": default_slug,
                        "type": "exam_warning",
                        "title": ititle,
                        "timestamp": its or "00:00",
                        "content": cleaned,
                    })

        # 2. Balanced round-robin sampling across section Lecturer Delta (intuition) and Mark Traps (exam_warning)
        step = max(1, len(content_secs) // max(1, args.max_insights - 1))
        for s_i in range(0, len(content_secs), step):
            if len(insights) >= args.max_insights:
                break
            ts, t, sb = content_secs[s_i]
            c_slug = pick_first_slug(sb, valid_concepts or {default_slug}, default_slug)
            n_int = sum(1 for x in insights if x["type"] == "intuition")
            n_wrn = sum(1 for x in insights if x["type"] == "exam_warning")
            want_type = "intuition" if n_int <= n_wrn else "exam_warning"
            sub_hdr = "### Lecturer Delta" if want_type == "intuition" else "### Required Hypotheses & Mark Traps"
            bm = re.search(rf"{re.escape(sub_hdr)}\s*\n(.*?)(?=\n### |\n---|\Z)", sb, re.DOTALL)
            if not bm:
                continue
            chosen = None
            chosen_ts = ts
            for b in bm.group(1).splitlines():
                if not b.strip().startswith("-"):
                    continue
                its, cl = clean_bullet(b)
                if 40 <= len(cl) <= 360 and not cl.startswith("None ") and not any(n in cl.lower() for n in NOISE_PHRASES):
                    chosen = cl
                    if its:
                        chosen_ts = its
                    break
            if not chosen:
                continue
            clean_t = re.sub(r"\s*\([^)]*\)$", "", t).strip()
            if clean_t in seen_titles:
                clean_t = f"{clean_t} ({'Trap' if want_type == 'exam_warning' else 'Intuition'})"
            seen_titles.add(clean_t)
            insights.append({
                "id": f"{lid}-ins-{len(insights)+1}",
                "conceptSlug": c_slug,
                "type": want_type,
                "title": clean_t,
                "timestamp": chosen_ts,
                "content": chosen,
            })

        for idx_i, ins in enumerate(insights, 1):
            ins["id"] = f"{lid}-ins-{idx_i}"

        linked_concepts = []
        for c in dossier_concepts + [i["conceptSlug"] for i in insights]:
            if c and (not valid_concepts or c in valid_concepts) and c not in linked_concepts:
                linked_concepts.append(c)

        # Merge preserved / explicit questionHints[], filtered to valid question IDs when questions/ exists
        raw_qhints = hints_overlay.get(stem) or hints_overlay.get(lid) or []
        qhints = [qh for qh in raw_qhints if not questions or qh.get("questionId") in questions]
        linked_qs = [qh["questionId"] for qh in qhints if qh.get("questionId")]
        for qid, qm in questions.items():
            if len(linked_qs) >= 12:
                break
            if qid not in linked_qs and any(c in linked_concepts for c in (qm.get("concepts") or [])):
                if abs(int(qm.get("week") or 0) - week) <= 1 or qid.startswith("exam-"):
                    linked_qs.append(qid)

        frontmatter = {
            "id": stem,
            "week": week,
            "lectureNumber": lnum,
            "title": title,
            "courseId": course_id,
            "date": term_slot,
            "topics": topics,
            "sourceSlides": slides_pdf,
            "sourceTranscript": source_transcript,
            "sourceAudio": source_audio,
            "linkedConcepts": linked_concepts,
            "linkedQuestions": linked_qs,
            "insights": insights,
            "questionHints": qhints,
            "createdAt": "2026-12-10T00:00:00.000Z",
            "updatedAt": "2026-12-10T00:00:00.000Z",
        }

        exec_m = re.search(r">\s*\*\*Executive Summary:\*\*\s*(.+)", dbody)
        exec_sum = exec_m.group(1).strip() if exec_m else ""
        outline_lines = [f"{i}. **{t}** (`[{ts}]`)" for i, (ts, t, _) in enumerate(content_secs[:8], 1)]
        int_lines = [f"* **{i['title']} `[{i['timestamp']}]`:** {i['content']}" for i in insights if i["type"] == "intuition"]
        wrn_lines = [f"* **{i['title']} `[{i['timestamp']}]`:** {i['content']}" for i in insights if i["type"] == "exam_warning"]

        body_parts = [
            "### 🎯 Slide & Topic Outline",
            exec_sum,
            "",
            *outline_lines,
            "",
            "### 🎙️ Spoken Intuition & Lecture Highlights",
            *(int_lines or [f"* See `{source_transcript or stem}` and linked concept guides for worked intuition."]),
            "",
            "### ⚠️ Exam Scope & Mark Traps",
            *(wrn_lines or ["* Review mandatory hypotheses on linked concept guides before attempting problem sets."]),
            "",
        ]

        out_path = os.path.join(lectures_dir, f"{stem}.md")
        if not args.dry_run:
            with open(out_path, "w", encoding="utf-8") as f:
                f.write("---\n" + json.dumps(frontmatter, indent=2, ensure_ascii=False) + "\n---\n\n" + "\n".join(body_parts))
        created += 1

    action = "Previewed" if args.dry_run else "Generated"
    print(f"[OK] {action} {created} Layer 2 lecture companion overlays in {lectures_dir} (0 LLM tokens).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
