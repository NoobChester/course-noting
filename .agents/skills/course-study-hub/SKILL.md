---
name: course-study-hub
description: Create, expand, re-tag, and maintain interactive Course Noting web study hubs (Layer B1) under `courses/<CODE>/` — covering granular concept guides, question packs, syllabus flags, Layer 2 lecture companion overlays, parser parity, KaTeX checks, and pack bundling.
---

# Course Study Hub Skill (Layer B1 — Interactive Web Hub)

Use this skill to create or upgrade interactive university study hubs in `courses/<CODE>/` (consumed by `scripts/bundle_packs.py`, `src/lib/pack-loader.ts`, and `src/lib/study-storage.ts`).

This skill owns **Layer B1 (Interactive Q&A Web Hub)** only. Coordinate cleanly with sibling skills:
- **Layer A (Transcript Harvesting & Indexing):** `course-transcript-harvester` (`dossiers/denoised/` & `dossiers/index/`)
- **Layer B2 (LaTeX Textbook):** `course-textbook-hub`
- **Layer B3 (2-Page Exam Cheat Sheet & Drill Pack):** `course-exam-guide`

---

## 1. Canonical Directory Layout (`courses/<CODE>/` & `public/data/`)

Never write to legacy `content/<courseId>/` paths. Keep all Layer B1 source files and bundled outputs strictly in this structure:

```text
courses/<CODE>/
├── course.json                       # Course metadata (id, code, name, term, etc.)
├── course_content.json               # Optional LMS / Echo360 manifest
├── textbook_exercises.json           # Optional structured dataset (synced with questions/book-*.md)
├── extra_questions.json              # Optional structured dataset (synced with questions/extra-*.md)
├── concepts/
│   └── <slug>.md                     # 12–20 granular concept guides (Major/Minor Concept, acyclic DAG)
├── questions/                        # Problem cards with <!-- split:hints|solution|official -->
│   ├── book-ch<NN>-ex<M>-<K>.md      # Textbook / course-notes exercises
│   ├── tute-s<NN>-q<NN>.md           # Tutorial / problem-sheet questions
│   ├── exam-<tag>-q<NN>.md           # Past / practice exam questions (scanned by Layer A compile_pass2.py)
│   └── extra-<slug>.md               # Bonus / revision questions
├── lectures/
│   └── L<NN>_<unit>.md               # Layer 2 spoken overlays (insights[] + questionHints[], served via /api/lectures)
└── raw_files/                        # Strictly read-only source inputs (owned by Layer A)

public/data/                          # Generated deterministically by `npm run bundle`
├── <code_lower>_base.json            # Bundled concepts + questions
├── <code_lower>_lectures.json        # Bundled Layer 2 lecture overlays
└── catalog.local.json                # Local Studio course catalog
```

> **Question Prefix Contract:** Always use `book-`, `tute-`, `exam-`, or `extra-` prefixes in `questions/`. The `exam-*.md` prefix is relied upon by `course-transcript-harvester`'s `compile_pass2.py` to auto-populate Past-Exam Heat Maps without LLM credits.

To scaffold a new course:
```powershell
& ".\.venv\Scripts\python.exe" scripts/course_manager.py create --code <CODE> --name "<COURSE_NAME>" --preset <PRESET>
```
Available presets: `calculus`, `linear_algebra`, `complex_analysis`, `probability_statistics`, `discrete_math_algorithms`, `general`.

---

## 2. Frontmatter & Parser Parity Invariants (CRITICAL)

Every file is read by **both** Python (`scripts/bundle_packs.py`'s minimal `parse_simple_yaml`) and Node (`gray-matter` in `src/lib/pack-loader.ts`). Keep both parsers 100% aligned:

1. **`concepts/*.md` — Clean YAML Frontmatter (No Backslashes / No Inner Double Quotes):**
   - `bundle_packs.py` does **not** unescape `\\` inside double-quoted YAML strings, whereas `gray-matter` does.
   - Use plain text or Unicode math in `title` / `summary` (`L^p`, `ℝ`, `ε–δ`, `Fréchet`), **never** raw LaTeX backslashes inside YAML frontmatter strings. Put full KaTeX (`$...$`, `$$...$$`) in the markdown body (`## Intuitive Overview`, `## Core Formulae & Theorems`, `## Worked Example`, `## Common Pitfalls & Exam Traps`).
   - Required fields: `slug`, `title`, `week`, `category` (`"Major Concept"` or `"Minor Concept"`), `prerequisites` (strictly acyclic slug array), `summary`.
2. **`questions/*.md` and `lectures/*.md` — JSON Frontmatter (`---` + JSON object + `---`):**
   - Both `bundle_packs.py` (`json.loads` fallback) and `gray-matter` (YAML 1.2 superset of JSON) parse JSON frontmatter identically — making it safe for nested arrays/objects (`insights[]`, `questionHints[]`) and LaTeX strings.
   - Mark omitted/non-examinable chapters explicitly with `"isNonExaminable": true` on both `questions/*.md` and any matching JSON dataset entry (`textbook_exercises.json`, `extra_questions.json`).

---

## 3. Concept Expansion, Re-Tagging & Solution Waves

1. **Granular Concept Expansion (Avoid Coarse 4–5 Concept Buckets):**
   - Decompose a full semester course into **12–20 crisp concept guides** (~1–2 per chapter/module) so prerequisite graphs and exam heat maps stay high-signal.
   - Author in parallel subagent batches (3–5 concepts per batch) using the course's verified notes/textbook/dossiers.
   - Verify an **acyclic `prerequisites` DAG** (Kahn topological sort) and **0 KaTeX parse errors** (`katex.renderToString`) before touching questions.
2. **Deterministic Semantic Re-Tagging:**
   - Re-tag every `questions/*.md` file and companion JSON dataset onto the new concept slugs via a deterministic chapter/keyword mapping script (zero LLM tokens for bulk re-tagging).
   - Verify **100% concept coverage** (every concept linked to >= 1 question where applicable), **0 orphaned/legacy slugs**, and **100% slug parity** between `questions/*.md` and `textbook_exercises.json` / `extra_questions.json`.
3. **Exam-Weighted Solution Waves:**
   - Never burn quota authoring all 150+ textbook exercise solutions blindly. Prioritize high-yield exam chapters first (e.g., past-exam heat-map chapters) and skip `"isNonExaminable": true` exercises unless explicitly requested.

---

## 4. Layer 2 Lecture Companion Overlays (`courses/<CODE>/lectures/`)

After `course-transcript-harvester` completes Pass 1 (`dossiers/denoised/L*.md`) and Pass 2 (`dossiers/index/`):
- Distill each official lecture into `courses/<CODE>/lectures/L<NN>_<unit>.md` (JSON frontmatter) containing:
  - `insights[]`: timestamped spoken analogies, mark traps, and intuition linked to canonical concept `slug`s
  - `questionHints[]`: live worked hints/pitfalls mapped to `questionId`s
- Local Studio (`src/lib/study-storage.ts`) loads these via `GET /api/lectures?course=<CODE>` and overlays them idempotently (`applyLectureInsightsToConcepts`, `applyLectureHintsToQuestion`), stripping transient lecture hints via `stripLectureHintsBlock` before persisting user edits to `userdata/`.

---

## 5. Mandatory Verification Pipeline

Before completing any hub update, run all four checks and require zero errors:

1. **Python + Node Frontmatter Parity & Acyclic DAG Check:** Verify every `concepts/*.md`, `questions/*.md`, and `lectures/*.md` parses identically in `scripts/bundle_packs.py` and `gray-matter`, with zero cycles in `prerequisites`.
2. **KaTeX Compilation Sweep:** Render every `$...$` and `$$...$$` expression across modified `concepts/*.md` and `questions/*.md` with `katex.renderToString(..., { throwOnError: true })` (0 errors).
3. **Pack Bundling:**
   ```powershell
   npm run bundle
   ```
4. **Production Next.js Build:**
   ```powershell
   npm run build
   ```
   *(If `src/` TypeScript files were modified, also run `npx eslint <modified-files>` and require 0 errors/warnings.)*
