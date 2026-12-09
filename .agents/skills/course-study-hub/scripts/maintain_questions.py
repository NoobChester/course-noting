#!/usr/bin/env python3
"""
Deterministic Question Maintenance CLI (Zero LLM Tokens) for course-study-hub:
1. --renumber: Assign globally unique sequential `number` across questions/*.md
   (ordered book- -> tute- -> extra- -> exam-) so bundle_packs.py never interleaves.
2. --retag-map <mapping.json>: Bulk semantic re-tagging of questions/*.md and
   optional textbook_exercises.json / extra_questions.json without LLM credits.
3. --extract-diagrams <pdf_path>: Extract embedded raster diagrams from a PDF
   into public/courses/<code_lower>/diagrams/ and print Markdown image links.
"""

import argparse
import glob
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _study_hub_paths import add_course_cli_args, load_bundle_packs, resolve_course_dir, split_frontmatter_raw


PREFIX_PRIORITY = {"book": 0, "tute": 1, "extra": 2, "exam": 3}


def sort_key(path):
    bn = os.path.basename(path)
    prefix = bn.split("-", 1)[0]
    return (PREFIX_PRIORITY.get(prefix, 9), bn)


def write_json_frontmatter(path, meta, body):
    text = "---\n" + json.dumps(meta, indent=2, ensure_ascii=False) + "\n---\n" + body.lstrip("\n")
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def do_renumber(cdir, bp, dry_run=False):
    qdir = os.path.join(cdir, "questions")
    if not os.path.isdir(qdir):
        print(f"ERROR: Missing questions directory: {qdir}", file=sys.stderr)
        return 1
    files = sorted(glob.glob(os.path.join(qdir, "*.md")), key=sort_key)
    changed = 0
    for idx, p in enumerate(files, 1):
        raw = open(p, encoding="utf-8", errors="ignore").read()
        fm_raw, body = split_frontmatter_raw(raw)
        if fm_raw is None:
            print(f"SKIP (no frontmatter): {os.path.basename(p)}", file=sys.stderr)
            continue
        meta, parsed_body = bp.parse_markdown_with_frontmatter(p)
        if meta.get("number") != idx or not fm_raw.strip().startswith("{"):
            meta["number"] = idx
            if not dry_run:
                write_json_frontmatter(p, meta, body)
            changed += 1
    print(f"[OK] Renumbered {len(files)} question cards (updated {changed}; range 1..{len(files)}).")
    return 0


def do_retag(cdir, bp, map_path, dry_run=False):
    with open(map_path, encoding="utf-8") as mf:
        cfg = json.load(mf)
    id_map = cfg.get("byId", {})
    old_to_new = cfg.get("replaceSlugs", {})
    keyword_rules = cfg.get("keywordRules", [])  # [{"pattern": "...", "concepts": [...]}]

    qdir = os.path.join(cdir, "questions")
    updated = 0
    slug_map_for_json = {}

    for p in sorted(glob.glob(os.path.join(qdir, "*.md"))):
        raw = open(p, encoding="utf-8", errors="ignore").read()
        _, body = split_frontmatter_raw(raw)
        meta, _ = bp.parse_markdown_with_frontmatter(p)
        qid = meta.get("id") or os.path.basename(p)[:-3]
        orig = list(meta.get("concepts") or [])
        new_c = list(orig)

        if qid in id_map:
            new_c = list(id_map[qid])
        else:
            if old_to_new:
                mapped = []
                for s in new_c:
                    repl = old_to_new.get(s, s)
                    if isinstance(repl, list):
                        mapped.extend(repl)
                    else:
                        mapped.append(repl)
                new_c = mapped
            for rule in keyword_rules:
                pat = rule.get("pattern", "")
                if pat and re.search(pat, (meta.get("title", "") + "\n" + body), re.IGNORECASE):
                    for s in rule.get("concepts", []):
                        if s not in new_c:
                            new_c.append(s)

        # Deduplicate preserving order
        dedup = []
        for s in new_c:
            if s and s not in dedup:
                dedup.append(s)
        slug_map_for_json[qid] = dedup

        if dedup != orig:
            meta["concepts"] = dedup
            if not dry_run:
                write_json_frontmatter(p, meta, body)
            updated += 1

    # Sync companion JSON datasets if present
    json_updated = 0
    for jf_name in ("textbook_exercises.json", "extra_questions.json"):
        jf_path = os.path.join(cdir, jf_name)
        if not os.path.exists(jf_path):
            continue
        data = json.load(open(jf_path, encoding="utf-8"))
        items = data if isinstance(data, list) else data.get("exercises") or data.get("questions") or []
        dirty = False
        for item in items:
            iid = item.get("id")
            if iid in slug_map_for_json and item.get("concepts") != slug_map_for_json[iid]:
                item["concepts"] = slug_map_for_json[iid]
                dirty = True
                json_updated += 1
        if dirty and not dry_run:
            with open(jf_path, "w", encoding="utf-8") as out:
                json.dump(data, out, indent=2, ensure_ascii=False)

    print(f"[OK] Re-tagged {updated} Markdown questions and synced {json_updated} companion JSON entries (0 LLM tokens).")
    return 0


def do_extract_diagrams(repo_root, code, pdf_path, pages_arg, prefix):
    try:
        import pymupdf  # type: ignore
    except ImportError:
        import fitz as pymupdf  # type: ignore

    out_dir = os.path.join(repo_root, "public", "courses", code.lower(), "diagrams")
    os.makedirs(out_dir, exist_ok=True)
    doc = pymupdf.open(pdf_path)
    if pages_arg:
        page_indices = [int(x.strip()) - 1 for x in pages_arg.split(",") if x.strip()]
    else:
        page_indices = list(range(len(doc)))

    saved = 0
    for pi in page_indices:
        if pi < 0 or pi >= len(doc):
            continue
        page = doc[pi]
        imgs = page.get_images(full=True)
        for k, img in enumerate(imgs):
            xref = img[0]
            pix = pymupdf.Pixmap(doc, xref)
            if pix.n - pix.alpha > 3:
                pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
            fname = f"{prefix}_p{pi+1}_{k}.png"
            out_path = os.path.join(out_dir, fname)
            pix.save(out_path)
            saved += 1
            print(f"![Diagram {fname}](/courses/{code.lower()}/diagrams/{fname})  ({pix.width}x{pix.height})")
    print(f"[OK] Extracted {saved} diagram image(s) into {out_dir}")
    return 0


def main():
    parser = argparse.ArgumentParser(description="Deterministic question maintenance utilities for course-study-hub.")
    add_course_cli_args(parser)
    parser.add_argument("--renumber", action="store_true", help="Assign unique sequential question numbers 1..N")
    parser.add_argument("--retag-map", default=None, help="JSON mapping file for bulk concept re-tagging")
    parser.add_argument("--extract-diagrams", default=None, help="Extract embedded images from a PDF into public/courses/<code>/diagrams/")
    parser.add_argument("--pages", default=None, help="1-indexed comma-separated PDF page numbers for --extract-diagrams")
    parser.add_argument("--prefix", default="fig", help="Output filename prefix for --extract-diagrams (default: fig)")
    parser.add_argument("--dry-run", action="store_true", help="Report changes without writing")
    args = parser.parse_args()

    if not (args.renumber or args.retag_map or args.extract_diagrams):
        parser.error("Specify at least one action: --renumber, --retag-map, or --extract-diagrams")

    repo_root, code, cdir = resolve_course_dir(args)
    bp = load_bundle_packs(repo_root)

    rc = 0
    if args.extract_diagrams:
        rc |= do_extract_diagrams(repo_root, code, args.extract_diagrams, args.pages, args.prefix)
    if args.retag_map:
        rc |= do_retag(cdir, bp, args.retag_map, dry_run=args.dry_run)
    if args.renumber:
        rc |= do_renumber(cdir, bp, dry_run=args.dry_run)
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
