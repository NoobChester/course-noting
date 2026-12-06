---
name: course-transcript-harvester
description: Transform raw university mathematics and quantitative STEM lecture transcripts (.txt, .vtt, .srt, .json) and supporting PDFs or notes (slides, course notes, supplementary seminars, problem sheets, past exams) into lossless, LaTeX-repaired study dossiers and a validated cross-lecture master index.
---

# Course Transcript Harvester (Math & Quantitative STEM Edition)

Use this skill to process raw lecture transcripts for theorem-, derivation-, and formula-heavy quantitative STEM courses (**Mathematics, Physics, Computer Science / Algorithms, Statistics, Engineering**) into:
1. **Lossless denoised dossiers** (`dossiers/denoised/L<NN>_<unit>.md` plus optional supplementary dossiers `S<NN>_<slug>.md`) with repaired LaTeX, Proof Tiers, Lecturer Delta, Mark Traps, Logistics & Errata, and diagram flags.
2. **A cross-lecture & past-exam master index** (`dossiers/index/master_index.md` + `dossiers/index/concept_graph.json`) with syllabus-drift guardrails.

This skill owns **Layer A (Transcript Harvesting & Indexing)** only. Hand off downstream outputs cleanly:
- **Interactive Q&A Web Hub (Layer B1):** `course-study-hub`
- **Multi-Chapter LaTeX Textbook (Layer B2):** `course-textbook-hub`
- **2-Page Cheat Sheet & Proof/Derivation Drill Pack (Layer B3):** `course-exam-guide`

---

## Workspace Modes & Auto-Detection

All scripts accept **either** `--course <CODE>` (standard `course-noting` layout under `courses/<CODE>/raw_files/...`) **or** `--course-dir <PATH>` (any standalone course folder, auto-detecting `raw_files/<subname>` first and falling back cleanly to flat `<subname>/`).

Before starting, inspect the target course folder:
- **Required:** `transcripts/` containing `.txt`, `.vtt`, `.srt`, or `.json` files (strictly **read-only** — never modify raw files).
- **Optional (auto-detected):**
  - `slides/*.pdf` (enables Stage 0B highlight/diagram extraction, TF-IDF matching without `course_content.json`, and visual PDF verification in Pass 1)
  - `course_notes/*.pdf` (enables glossary heading seeding in Stage 0C)
  - `past_papers/*.pdf` and pre-transcribed `past_papers/*.md` (past exam papers or official walkthrough transcripts for Pass 2 Heat Maps)
  - `other/` (supplementary revision seminars, PASS/tutor review transcripts & slides -> denoised separately as `S<NN>_<slug>.md` with `overrides_current_logistics: false`)
  - `course_content.json` + `_extracted/*.txt` (optional metadata/extracts when managed by `course-noting`)
- **Graceful skips:** Skip Stage 0B if `slides/` has no PDFs (or use `--target-color none` for diagram-page indexing only). Skip the Past-Exam Heat Map in Pass 2 if `past_papers/` is empty.
- **Idempotent mid-semester runs:** Track processed lecture UUIDs in `dossiers/lecture_order.json` and `dossiers/denoised/` frontmatter (`source_uuid`). On re-runs, only denoise unprocessed lectures and regenerate Pass 2 across all `L*.md` and `S*.md` dossiers.

---

## Execution Pipeline

Run scripts from the workspace `.venv` (`.venv/bin/python` on POSIX, `& ".\.venv\Scripts\python.exe"` on Windows PowerShell; replace `--course <CODE>` with `--course-dir <PATH>` when running standalone). Ensure `pymupdf` is installed in `.venv` for Stage 0B and PDF-text fallbacks; Stage 0A and validation use Python's standard library only.

### Stage 0: Deterministic Prep (`scripts/`)

1. **Stage 0A — Multi-Format Transcript Cleanup & Chronology Proposal:**
   ```bash
   # POSIX
   .venv/bin/python .agents/skills/course-transcript-harvester/scripts/format_transcripts.py --course <CODE> --window 75 --break-gap 120
   ```
   ```powershell
   # Windows PowerShell
   & ".\.venv\Scripts\python.exe" ".agents/skills/course-transcript-harvester/scripts/format_transcripts.py" --course <CODE> --window 75 --break-gap 120
   ```
   Cleans `.txt`, `.vtt` (rolling-caption dedup), `.srt`, and Whisper/cue `.json` files to `transcripts_clean/` and writes `transcripts_clean/_index.md` (keeping `other/` transcripts separate as `S01..SK`).

2. **Stage 0B — Visual Slide Highlights & Diagram Index *(if `slides/*.pdf` exist)*:**
   ```bash
   .venv/bin/python .agents/skills/course-transcript-harvester/scripts/extract_slide_highlights.py --course <CODE> --target-color auto
   ```
   Supports `--target-color {auto,purple,red,blue,green,orange,none}` or `--rgb R,G,B`. Outputs `dossiers/slide_highlights.json` and `dossiers/slide_highlights.md`. (Override `auto` with an explicit color preset if the lecturer uses a consistent semantic highlight color.)

3. **Stage 0C — Canonical Concept Glossary & Active Syllabus Boundary:**
   ```bash
   .venv/bin/python .agents/skills/course-transcript-harvester/scripts/build_concept_glossary.py --course <CODE>
   ```
   Outputs `dossiers/canonical_glossary.json` with `in_syllabus_chapters` and canonical theorem/algorithm/concept names so all Pass 1 halves share consistent terminology.

### Human Checkpoint Gate (Mandatory Before Pass 1)

Present `transcripts_clean/_index.md` (and a brief sample of `slide_highlights.md` if generated) to the user for a **30-second sanity check** of the proposed `L01`–`LN` chronological order (plus any `S01..SK` supplementary sessions) and matched units. Once confirmed, write `dossiers/lecture_order.json` locking each source to its canonical output stem (`L<NN>_<unit>`).

### Pass 1: Two-Half Lossless Denoising

**Read `references/pass1_spec.md` in full before executing Pass 1.**

- **Adaptive Execution:**
  - **1–3 unprocessed lectures:** Run directly or via parallel subagents (`2` calls per lecture: Part 1 + Part 2).
  - **4+ unprocessed lectures:** Run a **2-lecture Pilot Gate** first (e.g., 1 proof/theory-heavy + 1 derivation/computation-heavy lecture), confirm format quality, then run remaining lectures in parallel subagent batches.
- **Direct-to-Visual PDF & Truncation Guard:** Subagents read scoped `slides/*.pdf` visually via `read_file` up front (avoiding plain-text `_extracted/*.txt` notation corruption) and check `ByteOffset=46080` on dense half-transcripts.
- **Automated Pass 1 Verification:**
  ```bash
  .venv/bin/python .agents/skills/course-transcript-harvester/scripts/validate_dossiers.py --course <CODE> --stage pass1
  ```

### Pass 2: Cross-Lecture & Past-Exam Master Index

**Read `references/pass2_spec.md` in full before executing Pass 2.**

- Synthesize all `dossiers/denoised/L*.md` (and optional `S*.md`) alongside `canonical_glossary.json`, `slide_highlights.json`, and `past_papers/` (`.pdf` + `.md`) into:
  - `dossiers/index/master_index.md`
  - `dossiers/index/concept_graph.json`
- **Automated Pass 2 Verification (Mandatory Exit Code `0`):**
  ```bash
  .venv/bin/python .agents/skills/course-transcript-harvester/scripts/validate_dossiers.py --course <CODE> --stage all
  ```
