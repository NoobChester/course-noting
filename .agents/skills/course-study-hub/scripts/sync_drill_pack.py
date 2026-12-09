#!/usr/bin/env python3
"""
Deterministic Converter: exam_guide/proof_drill_pack.md -> questions/extra-drill-*.md
Converts Layer B3 active-recall proof/derivation drills (course-exam-guide)
into Layer B1 interactive SM-2 Q&A cards under courses/<CODE>/questions/
with zero LLM tokens.
"""

import argparse
import glob
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _study_hub_paths import add_course_cli_args, load_bundle_packs, resolve_course_dir
from maintain_questions import do_renumber


STOPWORDS = {
    "the", "and", "for", "with", "via", "from", "into", "that", "this", "proof",
    "theorem", "lemma", "corollary", "proposition", "derivation", "property",
    "properties", "part", "functions", "function", "using", "non", "all",
}


def slugify(text, max_len=36):
    # Strip LaTeX macro names like \mathbb, \operatorname before slugifying
    cleaned = re.sub(r"\\(?:mathbb|mathbf|mathcal|operatorname|text|mathrm)\b", " ", text)
    s = re.sub(r"[^a-z0-9]+", "-", cleaned.lower()).strip("-")
    if len(s) > max_len:
        s = s[:max_len].rstrip("-")
    return s or "item"


def tokenize(text):
    words = re.findall(r"[a-z0-9]{3,}", text.lower())
    return {w for w in words if w not in STOPWORDS}


def load_concepts(cdir, bp):
    concepts = []
    conc_dir = os.path.join(cdir, "concepts")
    if not os.path.isdir(conc_dir):
        return concepts
    for p in sorted(glob.glob(os.path.join(conc_dir, "*.md"))):
        meta, body = bp.parse_markdown_with_frontmatter(p)
        slug = meta.get("slug") or os.path.basename(p)[:-3]
        ch = meta.get("chapter")
        wk = meta.get("week")
        concepts.append({
            "slug": slug,
            "title": str(meta.get("title") or slug),
            "week": int(wk) if isinstance(wk, int) else 1,
            "chapter": int(ch) if isinstance(ch, int) else None,
            "slug_tokens": tokenize(slug.replace("-", " ")),
            "title_tokens": tokenize(str(meta.get("title") or "")),
            "body_tokens": tokenize(str(meta.get("summary") or "") + " " + body[:500]),
        })
    return concepts


def parse_drill_items(md_text):
    parts = re.split(r"^##\s+Proof\s+#(\d+):\s+(.+)$", md_text, flags=re.M)
    items = []
    for i in range(1, len(parts), 3):
        pnum = int(parts[i])
        ptitle = parts[i + 1].strip()
        raw_block = parts[i + 2]
        # Stop before next Tier heading (`## Tier ...`) or trailing horizontal rule before Tier
        raw_block = re.split(r"\n##\s+Tier\b", raw_block, maxsplit=1)[0]
        raw_block = re.sub(r"(?:\n---\s*)+$", "", raw_block).strip()

        # Metadata line right after Proof header
        meta_line = ""
        first_line = raw_block.splitlines()[0].strip() if raw_block else ""
        if first_line.startswith("**"):
            meta_line = first_line

        # Extract unit/chapter, past exams, and tier priority
        unit_m = re.search(r"\*\*(?:Chapter|Unit)s?:\*\*\s*([^·\n]+)", meta_line, re.I)
        exams_m = re.search(r"\*\*Past Exams?:\*\*\s*([^·\n]+)", meta_line, re.I)
        prio_m = re.search(r"\*\*Priority:\*\*\s*([^·\n]+)", meta_line, re.I)

        unit_raw = re.sub(r"`", "", unit_m.group(1)).strip() if unit_m else ""
        exams_raw = re.sub(r"`", "", exams_m.group(1)).strip() if exams_m else ""
        prio_raw = re.sub(r"`", "", prio_m.group(1)).strip() if prio_m else "Tier 2"

        # Extract <details> proof block
        det_m = re.search(
            r"<details\b[^>]*>\s*<summary\b[^>]*>.*?</summary>(.*?)</details>",
            raw_block,
            re.DOTALL | re.IGNORECASE,
        )
        official_body = det_m.group(1).strip() if det_m else ""
        pre_det = raw_block[: det_m.start()].strip() if det_m else raw_block

        # Extract subheadings: Exact Exam-Ready Statement(s), Battle Plan, Hypotheses & Traps
        stmt_m = re.search(
            r"###\s+Exact Exam-Ready Statements?[^\n]*\n(.*?)(?=\n###\s+|\Z)",
            pre_det,
            re.DOTALL | re.I,
        )
        bp_m = re.search(
            r"###\s+(?:\d+-Sentence\s+)?Battle Plan[^\n]*\n(.*?)(?=\n###\s+|\Z)",
            pre_det,
            re.DOTALL | re.I,
        )
        traps_m = re.search(
            r"###\s+Mandatory Hypotheses[^\n]*\n(.*?)(?=\n###\s+|\Z)",
            pre_det,
            re.DOTALL | re.I,
        )

        prompt_body = stmt_m.group(1).strip() if stmt_m else pre_det
        battle_plan = bp_m.group(1).strip() if bp_m else ""
        hyp_traps = traps_m.group(1).strip() if traps_m else ""

        items.append({
            "proof_number": pnum,
            "title": ptitle,
            "unit_raw": unit_raw,
            "exams_raw": exams_raw,
            "priority": prio_raw,
            "prompt": prompt_body,
            "battle_plan": battle_plan,
            "hyp_traps": hyp_traps,
            "official": official_body,
        })
    return items


def match_concepts_and_week(item, concepts, override_map):
    pnum_str = str(item["proof_number"])
    ch_nums = [int(n) for n in re.findall(r"(?:Ch|Wk|Week)\s*0*(\d+)", item["unit_raw"], re.I)]
    bare_nums = [int(n) for n in re.findall(r"\b(\d+)\b", item["unit_raw"])] if not ch_nums else []
    target_nums = set(ch_nums or bare_nums)

    if pnum_str in override_map:
        chosen_slugs = list(override_map[pnum_str])
    elif concepts:
        q_tokens = tokenize(item["title"] + " " + item["prompt"][:300])
        scored = []
        for c in concepts:
            s_hits = len(q_tokens & c["slug_tokens"]) * 4
            t_hits = len(q_tokens & c["title_tokens"]) * 3
            b_hits = len(q_tokens & c["body_tokens"])
            ch_bonus = 3 if ((c["chapter"] in target_nums) or (c["week"] in target_nums)) else 0
            total = s_hits + t_hits + b_hits + ch_bonus
            scored.append((total, s_hits + t_hits, ch_bonus, c))
        scored.sort(key=lambda x: (-x[0], -x[1], -x[2], x[3]["slug"]))
        best_score = scored[0][0]
        chosen_slugs = [
            row[3]["slug"]
            for row in scored[:2]
            if row[0] > 0 and row[0] >= best_score * 0.55
        ]
        if not chosen_slugs:
            chosen_slugs = [scored[0][3]["slug"]]
    else:
        chosen_slugs = ["general"]

    matched_objs = [c for c in concepts if c["slug"] in chosen_slugs]
    if matched_objs and matched_objs[0]["week"] > 0:
        week = matched_objs[0]["week"]
    elif ch_nums and re.search(r"\b(?:Wk|Week)\b", item["unit_raw"], re.I):
        week = ch_nums[0]
    elif target_nums:
        week = min(target_nums)
    else:
        week = 1

    return chosen_slugs, week


def main():
    parser = argparse.ArgumentParser(
        description="Convert exam_guide/proof_drill_pack.md into questions/extra-drill-*.md cards (0 LLM tokens)."
    )
    add_course_cli_args(parser)
    parser.add_argument("--drill-pack", default=None, help="Explicit path to proof_drill_pack.md")
    parser.add_argument("--prefix", default="extra-drill", help="Output filename/id prefix (default: extra-drill)")
    parser.add_argument("--concept-map", default=None, help="Optional JSON overriding Proof # -> [concept slugs]")
    parser.add_argument("--clean", action="store_true", help="Remove existing <prefix>-*.md files before writing")
    parser.add_argument("--renumber", action="store_true", help="Re-run sequential numbering across questions/*.md after sync")
    parser.add_argument("--dry-run", action="store_true", help="Preview conversion without writing files")
    args = parser.parse_args()

    repo_root, code, cdir = resolve_course_dir(args)
    bp = load_bundle_packs(repo_root)

    drill_path = args.drill_pack or os.path.join(cdir, "exam_guide", "proof_drill_pack.md")
    if not os.path.exists(drill_path):
        print(f"ERROR: Proof drill pack not found: {drill_path}", file=sys.stderr)
        return 1

    override_map = json.load(open(args.concept_map, encoding="utf-8")) if args.concept_map else {}
    concepts = load_concepts(cdir, bp)
    md_text = open(drill_path, encoding="utf-8").read()
    items = parse_drill_items(md_text)
    if not items:
        print(f"ERROR: No '## Proof #N: ...' sections found in {drill_path}", file=sys.stderr)
        return 1

    qdir = os.path.join(cdir, "questions")
    if not args.dry_run:
        os.makedirs(qdir, exist_ok=True)
        if args.clean:
            for old in glob.glob(os.path.join(qdir, f"{args.prefix}-*.md")):
                os.remove(old)

    existing_max_num = 0
    if os.path.isdir(qdir):
        for p in glob.glob(os.path.join(qdir, "*.md")):
            if os.path.basename(p).startswith(args.prefix + "-"):
                continue
            qm, _ = bp.parse_markdown_with_frontmatter(p)
            if isinstance(qm.get("number"), int) and qm["number"] > existing_max_num:
                existing_max_num = qm["number"]

    written = []
    for idx, item in enumerate(items, 1):
        pnum = item["proof_number"]
        slug_part = slugify(item["title"])
        qid = f"{args.prefix}-{pnum:02d}-{slug_part}"
        c_slugs, week = match_concepts_and_week(item, concepts, override_map)

        prio_low = item["priority"].lower()
        tier_label = "Tier 1 Drill" if "tier 1" in prio_low else ("Tier 2 Drill" if "tier 2" in prio_low else "Tier 3 Drill")
        diff = 4 if "tier 1" in prio_low else (3 if "tier 2" in prio_low else 2)
        src_parts = [p for p in (f"Exam Proof Drill #{pnum}", item["unit_raw"], item["exams_raw"]) if p]

        meta = {
            "id": qid,
            "number": existing_max_num + idx,
            "title": f"Proof Drill #{pnum}: {item['title']}",
            "week": week,
            "topic": "Exam Proof Drill",
            "tier": tier_label,
            "difficulty": diff,
            "isDifficult": diff >= 4,
            "isNonExaminable": False,
            "status": "Unattempted",
            "concepts": c_slugs,
            "source": " | ".join(src_parts),
            "createdAt": "2026-12-10T00:00:00.000Z",
            "updatedAt": "2026-12-10T00:00:00.000Z",
        }

        hint_blocks = []
        if item["battle_plan"]:
            hint_blocks.append("### 2-Sentence Battle Plan\n" + item["battle_plan"])
        if item["hyp_traps"]:
            hint_blocks.append("### Mandatory Hypotheses & Mark Traps\n" + item["hyp_traps"])
        hints_md = "\n\n".join(hint_blocks) or "*Recite the core hypotheses and structural steps before revealing the full proof.*"

        official_md = "### Official Proof / Derivation\n" + (item["official"] or "*See `exam_guide/proof_drill_pack.md`.*")

        body_text = "\n".join([
            "### Prompt",
            item["prompt"],
            "",
            "<!-- split:hints -->",
            hints_md,
            "",
            "<!-- split:solution -->",
            "",
            "",
            "<!-- split:official -->",
            official_md,
            "",
        ])

        out_path = os.path.join(qdir, f"{qid}.md")
        if not args.dry_run:
            with open(out_path, "w", encoding="utf-8") as out:
                out.write("---\n" + json.dumps(meta, indent=2, ensure_ascii=False) + "\n---\n\n" + body_text)
        written.append((qid, week, c_slugs, tier_label))
        if args.dry_run:
            print(f"  #{pnum:02d} W{week:02d} [{tier_label}] -> {qid}.md | concepts={c_slugs}")

    if not args.dry_run and args.renumber:
        do_renumber(cdir, bp, dry_run=False)

    action = "Previewed" if args.dry_run else "Synced"
    print(f"[OK] {action} {len(written)} proof drill cards from {drill_path} (0 LLM tokens).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
