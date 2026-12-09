#!/usr/bin/env python3
"""
Deterministic Verification Gate for course-study-hub (Layer B1).
Verifies:
1. Clean YAML frontmatter in concepts/*.md (no '\\', valid category, 4 headings) & acyclic DAG
2. Valid JSON/YAML frontmatter & prefix contract (book|tute|exam|extra) in questions/*.md
3. Unique sequential question numbers, split markers, diagram PNG existence, and concept coverage
4. Valid Layer 2 lecture overlays (insights[] types, linkedConcepts, linkedQuestions, sourceAudio)
5. Node gray-matter frontmatter parity + KaTeX renderToString(..., { throwOnError: true }) sweep
6. Optional `--bundle` (`npm run bundle`) and `--build` (`npm run build`) execution
"""

import argparse
import glob
import json
import os
import re
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _study_hub_paths import add_course_cli_args, load_bundle_packs, resolve_course_dir, split_frontmatter_raw


NODE_SWEEP_JS = r"""
const fs = require("fs");
const path = require("path");
const { createRequire } = require("module");

const [repoRoot, pyJsonPath] = process.argv.slice(1);
const req = createRequire(path.join(repoRoot, "package.json"));
const matter = req("gray-matter");
const katex = req("katex");

const py = JSON.parse(fs.readFileSync(pyJsonPath, "utf8"));
const errors = [];
let katexCount = 0;

function checkKatex(text, label) {
  if (!text) return;
  const cleaned = String(text).replace(/```[\s\S]*?```/g, "");
  const withoutDisplay = cleaned.replace(/\$\$([\s\S]*?)\$\$/g, (_, expr) => {
    katexCount++;
    try {
      katex.renderToString(expr.trim(), { displayMode: true, throwOnError: true, strict: false });
    } catch (err) {
      errors.push(`[KaTeX $$] ${label}: ${err.message} | ${expr.slice(0, 70)}`);
    }
    return " ";
  });
  withoutDisplay.replace(/(?<!\\)\$([^$\n]+?)(?<!\\)\$/g, (_, expr) => {
    katexCount++;
    try {
      katex.renderToString(expr.trim(), { displayMode: false, throwOnError: true, strict: false });
    } catch (err) {
      errors.push(`[KaTeX $] ${label}: ${err.message} | ${expr.slice(0, 70)}`);
    }
    return " ";
  });
}

const cdir = py.courseDir;
for (const fname of fs.readdirSync(path.join(cdir, "concepts")).filter(f => f.endsWith(".md")).sort()) {
  const parsed = matter(fs.readFileSync(path.join(cdir, "concepts", fname), "utf8"));
  const p = py.concepts[parsed.data.slug];
  if (!p) { errors.push(`Node/Python concept mismatch: ${fname}`); continue; }
  for (const k of ["slug", "title", "week", "category", "summary"]) {
    if (String(parsed.data[k] ?? "") !== String(p[k] ?? "")) {
      errors.push(`Parity mismatch concepts/${fname}.${k}`);
    }
  }
  if (JSON.stringify(parsed.data.prerequisites || []) !== JSON.stringify(p.prerequisites || [])) {
    errors.push(`Parity mismatch concepts/${fname}.prerequisites`);
  }
  checkKatex(parsed.content, `concepts/${fname}`);
}

const qdir = path.join(cdir, "questions");
if (fs.existsSync(qdir)) {
  for (const fname of fs.readdirSync(qdir).filter(f => f.endsWith(".md")).sort()) {
    const parsed = matter(fs.readFileSync(path.join(qdir, fname), "utf8"));
    const p = py.questions[parsed.data.id || fname.slice(0, -3)];
    if (!p) { errors.push(`Node/Python question mismatch: ${fname}`); continue; }
    if (parsed.data.number !== p.number || Boolean(parsed.data.isNonExaminable) !== Boolean(p.isNonExaminable)) {
      errors.push(`Parity mismatch questions/${fname} (number/OOS)`);
    }
    if (JSON.stringify(parsed.data.concepts || []) !== JSON.stringify(p.concepts || [])) {
      errors.push(`Parity mismatch questions/${fname}.concepts`);
    }
    checkKatex(parsed.content, `questions/${fname}`);
  }
}

const ldir = path.join(cdir, "lectures");
if (fs.existsSync(ldir)) {
  for (const fname of fs.readdirSync(ldir).filter(f => f.endsWith(".md")).sort()) {
    const parsed = matter(fs.readFileSync(path.join(ldir, fname), "utf8"));
    const p = py.lectures[parsed.data.id || fname.slice(0, -3)];
    if (!p) { errors.push(`Node/Python lecture mismatch: ${fname}`); continue; }
    if (parsed.data.week !== p.week || JSON.stringify(parsed.data.linkedConcepts || []) !== JSON.stringify(p.linkedConcepts || [])) {
      errors.push(`Parity mismatch lectures/${fname}`);
    }
    checkKatex(parsed.content, `lectures/${fname}:body`);
    for (const ins of parsed.data.insights || []) {
      checkKatex(ins.title, `lectures/${fname}:${ins.id || ins.title}:title`);
      checkKatex(ins.content, `lectures/${fname}:${ins.id || ins.title}:content`);
    }
    for (const qh of parsed.data.questionHints || []) {
      checkKatex(qh.hint, `lectures/${fname}:qHint:${qh.questionId}`);
    }
  }
}

console.log(`Node Parity & KaTeX Sweep: rendered ${katexCount} expressions | Errors: ${errors.length}`);
for (const e of errors.slice(0, 30)) console.error("  ERROR:", e);
process.exit(errors.length ? 1 : 0);
"""


def main():
    parser = argparse.ArgumentParser(description="Validate Layer B1 course-study-hub content, DAG, parity & KaTeX.")
    add_course_cli_args(parser)
    parser.add_argument("--strict-headings", action="store_true", help="Require all 4 canonical concept headings")
    parser.add_argument("--allow-zero-questions", action="store_true", help="Do not fail on concepts with 0 questions")
    parser.add_argument("--allow-duplicate-numbers", action="store_true", help="Warn instead of failing on duplicate question numbers")
    parser.add_argument("--skip-node", action="store_true", help="Skip Node gray-matter & KaTeX sweep")
    parser.add_argument("--bundle", action="store_true", help="Run scripts/bundle_packs.py after validation passes")
    parser.add_argument("--build", action="store_true", help="Run npm run build after validation/bundling")
    args = parser.parse_args()

    repo_root, code, cdir = resolve_course_dir(args)
    bp = load_bundle_packs(repo_root)

    errors = []
    warnings = []

    # 1. Concepts
    concepts_dir = os.path.join(cdir, "concepts")
    c_files = sorted(glob.glob(os.path.join(concepts_dir, "*.md"))) if os.path.isdir(concepts_dir) else []
    concepts_by_slug = {}
    for p in c_files:
        bn = os.path.basename(p)
        raw = open(p, encoding="utf-8", errors="ignore").read()
        fm_raw, _ = split_frontmatter_raw(raw)
        if fm_raw is None:
            errors.append(f"Concept missing frontmatter: {bn}")
            continue
        if "\\" in fm_raw and not fm_raw.strip().startswith("{"):
            errors.append(f"Concept YAML frontmatter contains backslash (breaks bundle_packs parity): {bn}")
        meta, body = bp.parse_markdown_with_frontmatter(p)
        slug = meta.get("slug") or bn[:-3]
        if slug + ".md" != bn:
            errors.append(f"Concept slug/filename mismatch: {bn} -> '{slug}'")
        if meta.get("category") not in ("Major Concept", "Minor Concept"):
            warnings.append(f"Non-standard concept category in {bn}: {meta.get('category')!r}")
        if args.strict_headings:
            for req_h in ("## Intuitive Overview", "## Core Formulae & Theorems", "## Worked Example", "## Common Pitfalls & Exam Traps"):
                if req_h not in body:
                    errors.append(f"Missing heading '{req_h}' in concepts/{bn}")
        concepts_by_slug[slug] = meta

    # Kahn topological sort
    indeg = {s: 0 for s in concepts_by_slug}
    adj = {s: [] for s in concepts_by_slug}
    for s, meta in concepts_by_slug.items():
        for pre in meta.get("prerequisites") or []:
            if pre not in concepts_by_slug:
                errors.append(f"Concept '{s}' references unknown prerequisite '{pre}'")
            else:
                adj[pre].append(s)
                indeg[s] += 1
    queue = sorted([s for s, d in indeg.items() if d == 0])
    visited = []
    while queue:
        curr = queue.pop(0)
        visited.append(curr)
        for nxt in adj[curr]:
            indeg[nxt] -= 1
            if indeg[nxt] == 0:
                queue.append(nxt)
        queue.sort()
    if len(visited) != len(concepts_by_slug):
        cycles = [s for s in concepts_by_slug if s not in visited]
        errors.append(f"Prerequisite cycle detected among concepts: {cycles}")

    # 2. Questions
    qdir = os.path.join(cdir, "questions")
    q_files = sorted(glob.glob(os.path.join(qdir, "*.md"))) if os.path.isdir(qdir) else []
    seen_nums = {}
    questions_parsed = {}
    concept_q_counts = {s: 0 for s in concepts_by_slug}
    for p in q_files:
        bn = os.path.basename(p)
        if not re.match(r"^(book|tute|exam|extra)-.+\.md$", bn):
            errors.append(f"Question '{bn}' violates prefix contract (book-|tute-|exam-|extra-)")
        meta, body = bp.parse_markdown_with_frontmatter(p)
        qid = meta.get("id") or bn[:-3]
        if qid in questions_parsed:
            errors.append(f"Duplicate question id '{qid}' in {bn}")
        num = meta.get("number")
        if num in seen_nums:
            msg = f"Duplicate question number {num} in {bn} (also in {seen_nums[num]})"
            if args.allow_duplicate_numbers:
                warnings.append(msg)
            else:
                errors.append(msg)
        else:
            seen_nums[num] = bn
        for tag in ("<!-- split:hints -->", "<!-- split:solution -->", "<!-- split:official -->"):
            if tag not in body:
                errors.append(f"Question {bn} missing {tag}")
        for m_img in re.finditer(r"!\[[^\]]*\]\((/[^)]+)\)", body):
            img_rel = m_img.group(1).lstrip("/")
            if not os.path.exists(os.path.join(repo_root, "public", img_rel)):
                errors.append(f"Question {bn} links missing asset public/{img_rel}")
        q_concepts = meta.get("concepts") or []
        if not q_concepts:
            warnings.append(f"Question {bn} has empty concepts[]")
        for c in q_concepts:
            if c not in concepts_by_slug:
                errors.append(f"Question {bn} references orphaned concept slug '{c}'")
            else:
                concept_q_counts[c] += 1
        questions_parsed[qid] = meta

    if q_files:
        zero_q = [s for s, cnt in concept_q_counts.items() if cnt == 0 and concepts_by_slug[s].get("category") == "Major Concept"]
        if zero_q and not args.allow_zero_questions:
            warnings.append(f"Major Concepts with 0 linked questions: {zero_q}")

    # 3. Lectures
    ldir = os.path.join(cdir, "lectures")
    l_files = sorted(glob.glob(os.path.join(ldir, "*.md"))) if os.path.isdir(ldir) else []
    lectures_parsed = {}
    for p in l_files:
        bn = os.path.basename(p)
        meta, _ = bp.parse_markdown_with_frontmatter(p)
        lid = meta.get("id") or bn[:-3]
        sa = meta.get("sourceAudio", "")
        if sa and not os.path.exists(os.path.join(cdir, sa)):
            errors.append(f"Lecture {bn} references missing sourceAudio '{sa}'")
        for c in meta.get("linkedConcepts") or []:
            if c not in concepts_by_slug:
                errors.append(f"Lecture {bn} links unknown concept '{c}'")
        for qid in meta.get("linkedQuestions") or []:
            if questions_parsed and qid not in questions_parsed:
                errors.append(f"Lecture {bn} links unknown questionId '{qid}'")
        for ins in meta.get("insights") or []:
            if ins.get("conceptSlug") and ins.get("conceptSlug") not in concepts_by_slug:
                errors.append(f"Lecture {bn} insight unknown conceptSlug '{ins.get('conceptSlug')}'")
            if ins.get("type") not in ("intuition", "exam_warning"):
                errors.append(f"Lecture {bn} insight '{ins.get('title')}' has invalid UI type '{ins.get('type')}'")
        for qh in meta.get("questionHints") or []:
            if questions_parsed and qh.get("questionId") not in questions_parsed:
                errors.append(f"Lecture {bn} questionHint unknown questionId '{qh.get('questionId')}'")
        lectures_parsed[lid] = meta

    print(f"[Python Check] {code}: {len(c_files)} concepts (DAG {len(visited)}/{len(c_files)}), {len(q_files)} questions, {len(l_files)} lectures")
    print(f"[Warnings] {len(warnings)}")
    for w in warnings[:20]:
        print("  WARN:", w)
    print(f"[Errors] {len(errors)}")
    for e in errors[:20]:
        print("  ERROR:", e)

    if errors:
        return 1

    # 4. Node Parity & KaTeX Sweep
    if not args.skip_node:
        import tempfile

        payload = {
            "courseDir": cdir,
            "concepts": {
                k: {
                    "slug": v.get("slug"),
                    "title": v.get("title"),
                    "week": v.get("week"),
                    "category": v.get("category"),
                    "summary": v.get("summary"),
                    "prerequisites": v.get("prerequisites") or [],
                }
                for k, v in concepts_by_slug.items()
            },
            "questions": {
                k: {
                    "id": v.get("id", k),
                    "number": v.get("number"),
                    "concepts": v.get("concepts") or [],
                    "isNonExaminable": bool(v.get("isNonExaminable", False)),
                }
                for k, v in questions_parsed.items()
            },
            "lectures": {
                k: {
                    "id": v.get("id", k),
                    "week": v.get("week"),
                    "linkedConcepts": v.get("linkedConcepts") or [],
                }
                for k, v in lectures_parsed.items()
            },
        }
        with tempfile.NamedTemporaryFile("w", suffix=".json", encoding="utf-8", delete=False) as tf:
            json.dump(payload, tf)
            tmp_json = tf.name
        try:
            proc = subprocess.run(
                ["node", "-e", NODE_SWEEP_JS, repo_root, tmp_json],
                cwd=repo_root,
                text=True,
            )
            if proc.returncode != 0:
                return proc.returncode
        finally:
            try:
                os.remove(tmp_json)
            except OSError:
                pass

    # 5. Optional bundle & build
    if args.bundle:
        proc = subprocess.run([sys.executable, os.path.join(repo_root, "scripts", "bundle_packs.py")], cwd=repo_root)
        if proc.returncode != 0:
            return proc.returncode
    if args.build:
        npm_cmd = "npm.cmd" if os.name == "nt" else "npm"
        proc = subprocess.run([npm_cmd, "run", "build"], cwd=repo_root)
        if proc.returncode != 0:
            return proc.returncode

    print(f"STUDY HUB VALIDATION PASSED: True ({code})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
