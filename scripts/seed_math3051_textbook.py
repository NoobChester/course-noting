#!/usr/bin/env python3
"""
seed_math3051_textbook.py
Deterministically generates all MATH3051 textbook exercises (Chapters 2 through 11,
Exercises 2.1 to 11.3, Q130 to Q287) from the verified local dataset:
  courses/MATH3051/textbook_exercises.json

Preserves any existing user-written notes inside `<!-- split:solution -->`
and keeps all university exercise data gitignored under `courses/MATH3051/`.
"""

import json
import os
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
COURSE_DIR = REPO_ROOT / "courses" / "MATH3051"
DATASET_PATH = COURSE_DIR / "textbook_exercises.json"
QUESTIONS_DIR = COURSE_DIR / "questions"


def extract_existing_user_solution(filepath: Path) -> str:
    """Preserve any non-empty user solution already written in an existing question file."""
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
    if not m:
        return ""
    return m.group(1).strip()


def extract_existing_section(filepath: Path, section_name: str) -> str:
    """Extract an existing hints or official section if already customized."""
    if not filepath.exists():
        return ""
    try:
        text = filepath.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    if section_name == "hints":
        m = re.search(
            r"<!--\s*split:hints\s*-->(.*?)<!--\s*split:solution\s*-->",
            text,
            re.DOTALL | re.IGNORECASE,
        )
    else:
        m = re.search(
            r"<!--\s*split:official\s*-->(.*)$",
            text,
            re.DOTALL | re.IGNORECASE,
        )
    return m.group(1).strip() if m else ""


def main() -> int:
    if not DATASET_PATH.exists():
        print(
            f"ERROR: Canonical exercise dataset not found at:\n  {DATASET_PATH}\n"
            "This file is local/gitignored under courses/MATH3051/ to keep university IP out of Git.",
            file=sys.stderr,
        )
        return 1

    with DATASET_PATH.open("r", encoding="utf-8") as f:
        raw = json.load(f)

    exercises = raw["exercises"] if isinstance(raw, dict) and "exercises" in raw else raw
    if not isinstance(exercises, list) or not exercises:
        print("ERROR: textbook_exercises.json must contain a non-empty list of exercises.", file=sys.stderr)
        return 1

    QUESTIONS_DIR.mkdir(parents=True, exist_ok=True)
    written = 0
    preserved_solutions = 0

    for item in sorted(exercises, key=lambda x: x["number"]):
        ex_id = item["id"]
        filepath = QUESTIONS_DIR / f"{ex_id}.md"

        existing_user_sol = extract_existing_user_solution(filepath)
        if existing_user_sol:
            preserved_solutions += 1

        ch = item["chapter"]
        ex_str = item["ex"]
        section = item.get("section", f"{ch}.x")
        concepts = item["concepts"]
        primary_concept = concepts[0] if concepts else "metric-topological-foundations"

        # Preserve customized hints/official if present, otherwise use standard placeholders
        existing_hints = extract_existing_section(filepath, "hints")
        hints_text = (
            item.get("hints")
            or existing_hints
            or f"*Refer to Section {section} and the relevant definitions/theorems in Chapter {ch} of the Lecture Notes.*"
        )

        existing_official = extract_existing_section(filepath, "official")
        chapter_title = item.get("chapterTitle") or item["topic"].split(":", 1)[-1].strip()
        official_text = (
            item.get("official")
            or existing_official
            or f"*Exercise {ex_str} from Section {section} (Chapter {ch}: {chapter_title}). Check the corresponding domain concept cheat sheet `{primary_concept}` for full theory references.*"
        )

        frontmatter = {
            "id": ex_id,
            "number": item["number"],
            "title": item["title"],
            "week": item["week"],
            "topic": item["topic"],
            "tier": item["tier"],
            "difficulty": item["difficulty"],
            "isDifficult": bool(item["isDifficult"]),
            "isNonExaminable": bool(item.get("isNonExaminable", False)),
            "status": item.get("status", "Unattempted"),
            "concepts": concepts,
            "source": item["source"],
            "starred": bool(item.get("starred", False)),
            "createdAt": item.get("createdAt", "2026-11-07T00:00:00.000Z"),
            "updatedAt": item.get("updatedAt", "2026-11-28T00:00:00.000Z"),
        }

        sol_block = f"{existing_user_sol}\n\n" if existing_user_sol else "\n\n"
        content = (
            "---\n"
            f"{json.dumps(frontmatter, indent=2, ensure_ascii=False)}\n"
            "---\n\n"
            f"{item['prompt'].strip()}\n\n"
            "<!-- split:hints -->\n"
            f"{hints_text}\n\n"
            "<!-- split:solution -->\n"
            f"{sol_block}"
            "<!-- split:official -->\n"
            f"{official_text}\n"
        )

        filepath.write_text(content, encoding="utf-8", newline="\n")
        written += 1

    print("==========================================")
    print(f"SUCCESS: Wrote {written} clean MATH3051 textbook exercises!")
    print(f"Preserved {preserved_solutions} existing user solution(s).")
    print("==========================================")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
