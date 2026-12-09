---
name: course-exam-guide
description: >-
  Distill university mathematics and quantitative STEM lecture dossiers, concept graphs, and past-exam heat maps into an exam-rule-compliant LaTeX/PDF/Markdown cheat sheet (e.g., 2-page Landscape A4) and a tiered active-recall proof/derivation drill pack, verified deterministically with Tectonic and PyMuPDF. Use when the user asks for an exam cheat sheet, formula sheet, summary sheet, or proof/derivation drill pack.
---

# Course Exam Guide (Math & Quantitative STEM Edition)

Use this skill to distill quantitative STEM course material (**Mathematics, Physics, Computer Science / Algorithms, Statistics, Engineering**) into exam-hall-ready revision deliverables inside `exam_guide/`:
1. **Exam Cheat Sheet** (`exam_guide/<N>page_exam_sheet.tex`, compiled `.pdf`, and Markdown mirror `.md` — default `2page_exam_sheet.*` for 1 double-sided A4 sheet).
2. **Tiered Active-Recall Proof / Derivation Drill Pack** (`exam_guide/proof_drill_pack.md`) ranking high-yield proofs and derivations with collapsible `<details><summary>` solutions.

This skill owns **Layer B3 (Exam Cheat Sheet & Proof/Derivation Drill Pack)** only. Hand off other layers cleanly:
- **Upstream Transcript Harvesting & Indexing (Layer A):** `course-transcript-harvester`
- **Interactive Q&A Web Hub (Layer B1):** `course-study-hub`
- **Multi-Chapter LaTeX Textbook (Layer B2):** `course-textbook-hub`

---

## Workspace Modes, Inputs & Fallbacks

Target courses via `--course <CODE>` (`courses/<CODE>/exam_guide/`), `--course-dir <PATH>` (`<PATH>/exam_guide/`), or `--exam-guide-dir <PATH>` when invoking [scripts/verify_exam_guide.py](./scripts/verify_exam_guide.py).

- **Preferred Mode (Layer A Dossiers Present):**
  - Read `dossiers/index/master_index.md` (Sections 2–7) and `dossiers/index/concept_graph.json` first to determine syllabus scope, past-exam hit frequency, Mark Traps, logistics, and proof tiers.
  - Read `dossiers/slide_highlights.md` (if present) and open `dossiers/denoised/L*.md` / `S*.md` **selectively on demand** for exact theorem statements, full proofs/derivations, and lecturer edge cases (do not bulk-load all lecture dossiers at once).
- **Standalone Fallback Mode (No `dossiers/`):**
  - If raw lecture transcripts exist under `transcripts/`, recommend running `course-transcript-harvester` first for lossless notation repair and syllabus-drift protection.
  - If the user wants to proceed directly from slides, course notes, or past papers, read scoped `slides/*.pdf` and `past_papers/*.pdf` **visually via `read_file`** (never trust raw OCR for bars, vectors, exponents, or bounds) and still enforce Step 0 and Step 3 strictly.
- **Read-Only Guardrail:** Never modify raw course files or Layer A `dossiers/`. Write outputs exclusively inside `exam_guide/`.

### Canonical Layer B3 File Structure (`courses/<CODE>/exam_guide/`)

Keep `exam_guide/` tidy and predictable—never leave duplicate renamed copies of the same compiled PDF (e.g., `main.pdf` + `course-final-exam-guide.pdf`), temporary preview PNGs (`*_page_*.png`), or ad-hoc per-course audit scripts (always use the shared [scripts/verify_exam_guide.py](./scripts/verify_exam_guide.py)):

```text
courses/<CODE>/exam_guide/
├── <N>page_exam_sheet.tex            # Primary exam-rule-compliant LaTeX source (default: 2page_exam_sheet.tex)
├── <N>page_exam_sheet.pdf            # Compiled exact-<N>-page PDF
├── <N>page_exam_sheet.md             # Synchronized KaTeX Markdown mirror
├── proof_drill_pack.md               # Tiered active-recall proof/derivation drill pack
├── <topic>_playbook.{tex,pdf}        # Optional targeted late-term crash sheet / playbook
└── sections/                         # Optional modular .tex includes when a multi-page guide is split
```

---

## Execution Pipeline

### Step 0: Exam-Rule Intake & Deliverable Confirmation (Mandatory Gate)

Before writing any `.tex` or `.md` deliverable, inspect `dossiers/index/master_index.md` Section 6 (*Consolidated Logistics & Errata Log*) and `concept_graph.json` (`logistics`, `in_syllabus_chapters`, `non_examinable_chapters`). Always enforce **Current-Term Logistics Precedence**: official lecture announcements (`L01–LN`) supersede older past-exam cover sheets and supplementary recordings (`S*.md` where `overrides_current_logistics: false`). Flag any unresolved rule conflict explicitly.

Confirm these **5 parameters** with the user before authoring:
1. **Deliverables:** Both Cheat Sheet + Drill Pack *(default)*, Cheat Sheet only, or Drill Pack only (e.g., closed-book exams with zero permitted notes).
2. **Page & Paper Allowance:** Exact permitted page count `<N>` (e.g., `2` for 1 double-sided sheet, `1` for single-sided, `4` for 2 double-sided), paper size (`a4paper` vs. `letterpaper`), and orientation (`landscape` 3-column default vs. `portrait` 2-column).
3. **Allowed / Banned Aids:** Calculator policy (include a compact exact-values/algebra survival strip when calculators are banned), whether an official formula sheet is provided (never waste space duplicating provided tables), and handwritten vs. typeset/diagram rules.
4. **Examinable Scope:** Confirm active units/chapters and verify every `[† Non-Examinable]` / `in_current_syllabus: false` topic will be excluded.
5. **Priority Focus / Weak Topics:** Specific units, proofs, derivations, or problem archetypes to allocate extra sheet space and Tier 1 drill priority.

### Step 1: Author Exam Cheat Sheet *(skip if Drill-Pack-only)*

**Read [references/cheat_sheet_spec.md](./references/cheat_sheet_spec.md) in full before executing Step 1.**

1. Copy and adapt [assets/2page_landscape_template.tex](./assets/2page_landscape_template.tex) to `exam_guide/<N>page_exam_sheet.tex` (preserving `\secbar`, `\callout`, `\must`, `\trap`, `\alg`, and TikZ styles; adjusting paper size, columns, or `\newpage` count only per Step 0).
2. Weight space strictly by `concept_graph.json` `exam_hits` frequency, `slide_highlight` items, `master_index.md` Section 4 Mark Traps, Section 7 Diagram Queue, and user priority topics — **strictly zero `in_current_syllabus: false` content**.
3. Write the synchronized Markdown companion `exam_guide/<N>page_exam_sheet.md` using clean KaTeX and **portable relative links** (`./<N>page_exam_sheet.tex`, `./proof_drill_pack.md`).

### Step 2: Author Tiered Active-Recall Drill Pack *(skip if Cheat-Sheet-only)*

**Read [references/drill_pack_spec.md](./references/drill_pack_spec.md) in full before executing Step 2.**

1. Harvest every in-syllabus `[Must-Know Proof]` / `[Must-Know Proof / Derivation]` candidate and recurring exam proof/derivation archetype from `master_index.md` and `concept_graph.json`, opening only the relevant `dossiers/denoised/*.md` sections on demand for full rigorous arguments and mandatory hypotheses.
2. Author `exam_guide/proof_drill_pack.md` ranked into Tier 1 / Tier 2 / Tier 3 with Exact Exam-Ready Statements, 2-Sentence Battle Plans, Mandatory Hypotheses & Mark Traps, and collapsible `<details><summary>` exam-ready solutions.

### Step 3: Compile, Verify & Visually Audit (Mandatory Gate)

Run [scripts/verify_exam_guide.py](./scripts/verify_exam_guide.py) from the workspace `.venv` (replace `--course <CODE>` with `--course-dir <PATH>` or `--exam-guide-dir <PATH>` for standalone folders; pass `--tectonic-bin <PATH>` or set `TECTONIC_BIN` if `tectonic` is not on `PATH`):

```bash
# POSIX
.venv/bin/python .agents/skills/course-exam-guide/scripts/verify_exam_guide.py --course <CODE> --compile --expected-pages <N> --render-pngs
```
```powershell
# Windows PowerShell
& ".\.venv\Scripts\python.exe" ".agents/skills/course-exam-guide/scripts/verify_exam_guide.py" --course <CODE> --compile --expected-pages <N> --render-pngs
```

- **Drill-Pack-only or Tectonic-absent environments:** Omit `--compile` and `--render-pngs` (and set `--expected-pages 0` if no PDF exists). The script still validates all Markdown files in `exam_guide/` for `$` / `$$` and `<details>` / `<summary>` parity. If `.tex` was authored without local Tectonic, give the user a one-line `tectonic -X compile` / Overleaf XeLaTeX compile command.
- **Deterministic Pass Gate:** Require **exit code `0`** (`EXAM GUIDE VERIFICATION PASSED: True`), confirming exact `<N>`-page PDF output and zero Markdown math/HTML errors.
- **Mandatory Visual PDF Inspection Loop *(whenever a PDF is compiled)*:**
  1. Open every rendered `exam_guide/<N>page_exam_sheet_page_<k>.png` via `read_file` and inspect all columns top-to-bottom.
  2. Verify zero clipped columns, zero overfull math/TikZ boxes, legible font hierarchy, and balanced density across all `<N>` pages (no page `<N+1>` spill and no >25–30% dead whitespace on the final page).
  3. If overflow, clipping, or severe underfill appears, apply the tuning levers in [references/cheat_sheet_spec.md](./references/cheat_sheet_spec.md) and re-run Step 3 until both deterministic checks and visual inspection pass cleanly.
  4. Remove temporary `*_page_*.png` preview images after visual QA passes (unless the user explicitly asks to keep them) so `exam_guide/` remains tidy.

### Optional Step 4: Sync Proof Drill Pack into Interactive `/questions` Cards (Zero LLM Tokens)

When the course also uses the interactive `course-study-hub` web app (`courses/<CODE>/concepts/`), deterministically mirror `exam_guide/proof_drill_pack.md` into interactive SM-2 practice cards (`questions/extra-drill-NN-*.md`, mapping `Statement` → Prompt, `Battle Plan + Mandatory Hypotheses` → `Hints`, and `<details>` → `Official Proof`):

```powershell
& ".\.venv\Scripts\python.exe" ".agents/skills/course-study-hub/scripts/sync_drill_pack.py" --course <CODE> --clean --renumber
& ".\.venv\Scripts\python.exe" ".agents/skills/course-study-hub/scripts/validate_study_hub.py" --course <CODE> --bundle
```
