#!/usr/bin/env python3
"""
seed_math3051_extras.py
Deterministically generates MATH3051 Tutorial Sheets 8–9 and Practice Final Exam
questions (Q288 to Q346, with full official solutions) from the gitignored local dataset:
  courses/MATH3051/extra_questions.json

Preserves any existing user-written notes inside `<!-- split:solution -->`.
"""

import json
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
COURSE_DIR = REPO_ROOT / "courses" / "MATH3051"
DATASET_PATH = COURSE_DIR / "extra_questions.json"
QUESTIONS_DIR = COURSE_DIR / "questions"


def extract_existing_user_solution(filepath: Path) -> str:
    if not filepath.exists():
        return ""
    try:
        text = filepath.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    m = re.search(
        r"<!--\s*split:solution\s*-->(.*?)<!--\s*split:official\s*-->",
        text,
        re.DOTALL | re.IGNORECASE,
    )
    return m.group(1).strip() if m else ""


def main() -> int:
    if not DATASET_PATH.exists():
        print(
            f"ERROR: Local dataset not found at:\n  {DATASET_PATH}\n"
            "This file is gitignored under courses/MATH3051/ to keep university IP out of Git.",
            file=sys.stderr,
        )
        return 1

    raw = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    questions = raw["questions"] if isinstance(raw, dict) and "questions" in raw else raw
    if not isinstance(questions, list) or not questions:
        print("ERROR: extra_questions.json must contain a non-empty list of questions.", file=sys.stderr)
        return 1

    QUESTIONS_DIR.mkdir(parents=True, exist_ok=True)
    written = 0
    preserved = 0

    for q in sorted(questions, key=lambda x: x["number"]):
        qid = q["id"]
        filepath = QUESTIONS_DIR / f"{qid}.md"
        existing_sol = extract_existing_user_solution(filepath)
        if existing_sol:
            preserved += 1

        frontmatter = {
            "id": qid,
            "number": q["number"],
            "title": q["title"],
            "week": q["week"],
            "topic": q["topic"],
            "tier": q["tier"],
            "difficulty": q["difficulty"],
            "isDifficult": bool(q["isDifficult"]),
            "isNonExaminable": bool(q.get("isNonExaminable", False)),
            "status": q.get("status", "Unattempted"),
            "concepts": q["concepts"],
            "source": q["source"],
            "starred": bool(q.get("starred", False)),
            "createdAt": q.get("createdAt", "2026-11-28T00:00:00.000Z"),
            "updatedAt": q.get("updatedAt", "2026-11-28T00:00:00.000Z"),
        }

        hints_text = q.get("hints") or "*Work through the relevant definitions and theorems in the connected Concept guide.*"
        sol_block = f"{existing_sol}\n\n" if existing_sol else "\n\n"
        content = (
            "---\n"
            f"{json.dumps(frontmatter, indent=2, ensure_ascii=False)}\n"
            "---\n\n"
            f"{q['prompt'].strip()}\n\n"
            "<!-- split:hints -->\n"
            f"{hints_text.strip()}\n\n"
            "<!-- split:solution -->\n"
            f"{sol_block}"
            "<!-- split:official -->\n"
            f"{q['official'].strip()}\n"
        )

        filepath.write_text(content, encoding="utf-8", newline="\n")
        written += 1

    print("==========================================")
    print(f"SUCCESS: Wrote {written} MATH3051 Tute 8–9 & Practice Exam questions!")
    print(f"Preserved {preserved} existing user solution(s).")
    print("==========================================")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
