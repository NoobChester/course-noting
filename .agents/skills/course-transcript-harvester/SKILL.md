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

### Canonical Layer A File Structure (`courses/<CODE>/`)

Never drop loose PDFs in `raw_files/` root or mutate raw source subfolders. Keep generated Layer A outputs strictly in their designated folders:

```text
courses/<CODE>/
├── raw_files/
│   ├── slides/  course_notes/  problem_sheets/  past_papers/  other/  audio/  transcripts/   # Read-only raw inputs
│   ├── transcripts_clean/            # [Stage 0A generated] Cleaned transcripts + _index.md
│   └── _extracted/                   # [Stage 0A/0B generated] Cached PDF page text extracts
└── dossiers/
    ├── canonical_glossary.json       # [Stage 0C final] Canonical terms & in_syllabus_chapters
    ├── slide_highlights.json         # [Stage 0B final] Machine-readable highlights & diagram pages
    ├── slide_highlights.md           # [Stage 0B final] Human-readable callout index
    ├── lecture_order.json            # [M1 human-locked] Verified L01..LN stems & UUIDs
    ├── packets/                      # [Stage 0D regenerable] L<NN>_P<1..3>.in.md (<46 KB) + _manifest.json
    ├── denoised/
    │   ├── halves/                   # [Pass 1 regenerable] <stem>_P<1..3>.md subagent drafts
    │   ├── L<NN>_<unit>.md           # [Stage 0E final] Hydrated official lecture dossiers
    │   └── S<NN>_<slug>.md           # [Optional final] Supplementary seminars (overrides_current_logistics: false)
    └── index/
        ├── master_index.md           # [Stage 0E Pass 2 final] 7-section cross-lecture master index
        └── concept_graph.json        # [Stage 0E Pass 2 final] Concept DAG, exam hits & logistics JSON
```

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
   Supports `--target-color {auto,purple,red,blue,green,orange,none}` or `--rgb R,G,B`. Automatically distinguishes **Beamer/typeset decks** from **handwritten tablet-ink PDFs** (GoodNotes / iPad notes: detects dense stroke-path pages, filters background grid/frame strokes, and extracts colored ink callouts + diagram density). Outputs `dossiers/slide_highlights.json` and `dossiers/slide_highlights.md`.

3. **Stage 0C — Canonical Concept Glossary & Active Syllabus Boundary:**
   ```bash
   .venv/bin/python .agents/skills/course-transcript-harvester/scripts/build_concept_glossary.py --course <CODE>
   ```
   Outputs `dossiers/canonical_glossary.json` with `in_syllabus_chapters` and canonical theorem/algorithm/concept names so all Pass 1 parts share consistent terminology.

### Human Checkpoint Gate (Mandatory Before Stage 0D / Pass 1)

Present `transcripts_clean/_index.md` (and a brief sample of `slide_highlights.md` if generated) to the user for a **30-second sanity check** of the proposed `L01`–`LN` chronological order (plus any `S01..SK` supplementary sessions) and matched units. Cross-check against any course outline/syllabus digest when heuristic TF-IDF swaps consecutive lectures. Once confirmed, write `dossiers/lecture_order.json` locking each source to its canonical output stem (`L<NN>_<unit>`).

4. **Stage 0D — Zero-Exploration Input Packets *(Mandatory for 4+ lectures)*:**
   ```bash
   .venv/bin/python .agents/skills/course-transcript-harvester/scripts/prepare_m2a_packets.py --course <CODE>
   ```
   Deterministic stdlib-only preprocessor (zero LLM tokens) that compiles one self-contained packet per balanced part (`dossiers/packets/L<NN>_P1.in.md`..`P3.in.md`, automatically switching from 2-part to 3-part when needed so **100% of packets stay strictly `< 46,080 B`** — the `read_file` single-read ceiling):
   - Applies lossless phonetic STEM ASR normalization and pure filler/stutter stripping (100% of timestamps, proofs, examples, Q&A, and logistics preserved).
   - Inserts pre-computed `[SLIDE ChXX p.YY ★📊]` anchors via local TF-IDF alignment with monotonic continuity prior.
   - Injects *only* the lecture's sliced glossary terms, filtered slide callouts, diagram pages, active `concepts/*.md` slugs, and a terse Pass 1 checklist.

---

### Pass 1: Token-Optimized Lossless Denoising (2-Turn Subagent Cap)

**Read `references/pass1_spec.md` in full before executing Pass 1.**

- **Zero-Exploration 2-Turn Cap:** Each Pass 1 subagent performs **strictly 1 `read_file`** (its single `< 46 KB` packet `dossiers/packets/L<NN>_P<k>.in.md`) and **1 `write_file`** (`dossiers/denoised/halves/<stem>_P<k>.md`). Never let subagents re-read `pass1_spec.md`, `lecture_order.json`, full glossaries, or run `validate_dossiers.py` inside their own loop (avoids 5–8× multi-turn context re-billing).
- **Verified-Concept Pointer Option (Never Hydrate Raw OCR):** When `courses/<CODE>/concepts/*.md` already contains verified clean LaTeX for a standard theorem/definition, subagents may emit `{{CONCEPT:<slug>#<Heading>}}` and focus output tokens on live proof steps, lecturer delta, worked examples, and mark traps. **NEVER** hydrate raw handwritten/tablet OCR from `slide_highlights.json` into dossiers.
- **Visual Slide Spot-Checks:** For typeset Beamer decks with dense notation or whenever a tablet-ink equation is ambiguous, open only the specific slide PDF pages visually via `read_file` (or defer to the targeted repair pass) rather than attaching whole PDFs to every wave worker.
- **A/B Pilot Gate & Model Tiering (for 4+ unprocessed lectures):**
  1. **Pilot Gate (2 lectures):** Pick 1 proof/theory-heavy + 1 applied/PDE/derivation-heavy lecture. Optionally A/B test a fast/mid-tier model vs a frontier reasoning model on 1 pilot lecture against `validate_dossiers.py --stage pass1` and human spot-check before launching bulk waves.
  2. **Bulk Waves:** Run remaining packets in parallel waves on the cheapest model that cleared the Pilot Gate, prioritized by exam weight / recency (e.g., exam-heavy later chapters first).
  3. **Targeted Repair Pass:** Reserve top-tier reasoning models *only* for specific failing sections/timestamps extracted by batch QA or unscripted dense proofs.
- **Harness Hygiene:** Before launching 20+ subagent waves, temporarily disable unused MCP servers and avoid bloated workspace rules so static system-prompt overhead is not multiplied across every worker turn.
- **Externalized Batch QA & Stage 0E Hydration:** After each wave finishes, merge parts, expand verified `{{CONCEPT:...}}` pointers, and validate in one local command:
  ```bash
  .venv/bin/python .agents/skills/course-transcript-harvester/scripts/hydrate_dossiers.py --course <CODE>
  .venv/bin/python .agents/skills/course-transcript-harvester/scripts/validate_dossiers.py --course <CODE> --stage pass1
  ```
  If any errors occur, extract *only* the failing sections with Python and route them to a single targeted repair pass.

---

### Stage 0E / Pass 2: Deterministic Cross-Lecture & Past-Exam Master Index (Zero Credits)

**Read `references/pass2_spec.md` in full before executing Pass 2.**

- **Default Deterministic Compiler (Zero LLM Credits):** Compile `dossiers/index/concept_graph.json` and `dossiers/index/master_index.md` locally from all hydrated `dossiers/denoised/L*.md` (and optional `S*.md`), `canonical_glossary.json`, `slide_highlights.json`, `concepts/*.md` DAGs, and structured `questions/exam-*.md` files:
  ```bash
  .venv/bin/python .agents/skills/course-transcript-harvester/scripts/compile_pass2.py --course <CODE>
  ```
  Use an LLM pass *only* as an optional targeted supplement if unstructured `past_papers/*.pdf` exams need visual archetype extraction beyond `questions/exam-*.md`.
- **Automated End-to-End Verification (Mandatory Exit Code `0`):**
  ```bash
  .venv/bin/python .agents/skills/course-transcript-harvester/scripts/validate_dossiers.py --course <CODE> --stage all
  ```
