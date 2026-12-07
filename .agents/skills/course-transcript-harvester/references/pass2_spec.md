# Pass 2 Specification: Cross-Lecture & Syllabus-Aware Master Index

Pass 2 aggregates all denoised lecture dossiers (`dossiers/denoised/L*.md`) and optional supplementary dossiers (`dossiers/denoised/S*.md`) alongside `dossiers/canonical_glossary.json`, `dossiers/slide_highlights.json`, optional `concepts/*.md` prerequisite DAGs, and past exams (`questions/exam-*.md` or `past_papers/`) into two artifacts:
1. `dossiers/index/master_index.md`
2. `dossiers/index/concept_graph.json`

> **Default Execution Mode — Zero-Credit Deterministic Compiler (`compile_pass2.py`):**
> Do **not** load 15–20 full denoised dossiers into an LLM context window to synthesize Pass 2. Run the bundled stdlib-only compiler instead:
> ```bash
> .venv/bin/python .agents/skills/course-transcript-harvester/scripts/compile_pass2.py --course <CODE>
> ```
> It deterministically parses all `L*.md`/`S*.md` headings, Proof Tiers, `Concept Slugs`, `Mark Traps`, `Logistics & Errata`, `[📊 ...]` diagram flags, `concepts/*.md` acyclic prerequisites, and `questions/exam-*.md` past/practice exams to emit schema-compliant `concept_graph.json` and `master_index.md` (with 100% exact verified `[[file#heading]]` wikilinks). Reserve an optional LLM enrichment pass *only* when unstructured `past_papers/*.pdf` exams exist without `questions/exam-*.md` files and need manual archetype extraction.

---

## 1. Syllabus-Drift & Logistics Precedence Guardrails

Before indexing past exams, enforce these two strict rules:
1. **Active Syllabus Boundary (`in_syllabus_chapters`):**
   - Read `in_syllabus_chapters` from `dossiers/canonical_glossary.json` (derived from the current term's uploaded slides and covered lectures).
   - If a past-exam question tests a topic/chapter **not** present in `in_syllabus_chapters` (e.g., a unit omitted in the current term) or marked `[† Non-Examinable]` in current-term slides/lectures:
     - Tag it explicitly as **`[Out of Current Syllabus?]`** in `master_index.md`.
     - Set `"in_current_syllabus": false` in `concept_graph.json`.
     - Exclude it from "Core Exam Staples" priority rankings (keep it listed transparently under a clearly separated note so the student is aware without wasting study time).
2. **Current-Term Logistics Precedence:**
   - Past exam cover sheets and older/student supplementary recordings (`S<NN>`, `overrides_current_logistics: false`) often reflect different term rules (cheat-sheet limits, calculator policies, question counts, duration, or syllabus scope).
   - **Always prioritize current-term official lecturer announcements** captured in `## [MM:SS] Logistics & Errata` across `L01–LN` over older past-exam cover sheets and `S<NN>` recordings.
   - If a conflict exists between a past exam cover sheet (or `S<NN>`) and a current-term lecture announcement, explicitly flag it:
     `⚠️ Conflict: <past paper / S01> states X, but current-term lecture L<NN> [MM:SS] states Y — follow Y (verify on course LMS).`

---

## 2. Output 1: `dossiers/index/master_index.md`

Structure `master_index.md` with these exact sections:

### Section 1: Course Coverage Map
Table mapping `Lecture ID` -> `Units/Chapters` -> `Core Topics` -> `Duration` -> `Slide Highlights Count` -> `Exam Relevance` (followed by a brief note/sub-table for any `S01..SK` supplementary dossiers).

### Section 2: Concept & Theorem Matrix
Grouped by unit/chapter. Every entry MUST use clickable Obsidian-style wikilinks matching the exact file stem and heading text (`[[L<NN>_<unit>#Exact Heading]]`):
- Columns: `Canonical Concept / Theorem` | `Unit` | `Proof Tier` | `Slide Highlight` | `Lectures` | `Problem Sheet Refs` | `Past Exam Hits`

### Section 3: Prerequisite & Proof Dependency Chain
- Directed prerequisite map across the course's core conceptual arc (for example, `Inner Product & Orthogonality -> Spectral Theorem -> Quadratic Forms` in Linear Algebra, `Conservation Laws -> Euler-Lagrange Equations -> Hamiltonian Mechanics` in Physics, or `Greedy Choice Property -> Optimal Substructure -> Dijkstra/MST Correctness` in Algorithms), plus a Mermaid `flowchart TD` diagram showing key theorem/method dependencies.

### Section 4: Mark-Protection Checklist (Hypotheses & Traps)
- Consolidated high-yield checklist of every recurring hypothesis trap, boundary/initial condition check, edge case, sign/unit trap, and common mark-loss warning harvested from all lectures (`L*.md` and verified `S*.md`), tagged with `[[L<NN>_<unit>#Heading]]`.

### Section 5: Syllabus-Aware Past-Exam Heat Map *(skip only if `past_papers/` is empty)*
Ingest both `past_papers/*.pdf` (read visually/extracted) and any pre-transcribed `past_papers/*.md` solutions or walkthrough transcripts:
- **Frequency Matrix:** Ranks tested topics/question archetypes by appearance count across all past papers, clearly distinguishing **In-Syllabus High-Yield Staples** from **`[Out of Current Syllabus?]`** items.
- **Question-by-Question Mapping Table:** `Paper & Q#` | `Topic / Archetype` | `In Current Syllabus?` | `Mapped Concepts` | `Relevant Lectures` | `Key Technique / Trap`.
- **Must-Know Proof / Derivation Candidates:** All `[Must-Know Proof]` / `[Must-Know Proof / Derivation]` items cross-referenced with slide highlights and past-exam appearances.

### Section 6: Consolidated Logistics & Errata Log
- Chronological ledger of every assessment rule, test/exam cutoff, allowed aid, deadline, LMS resource, and confirmed slide/notes erratum across all official lectures (applying Current-Term Logistics Precedence over `past_papers/` and `S*.md`).

### Section 7: Diagram & Visual Queue
- Consolidated table of every `[📊 see slide <Unit> p.Y / draw ...]` flag from Pass 1, grouped by unit/chapter, ready for downstream Study Hub, LaTeX Textbook (`course-textbook-hub`), or Exam Cheat Sheet (`course-exam-guide`) rendering.

---

## 3. Output 2: `dossiers/index/concept_graph.json`

Write valid UTF-8 JSON matching this schema:

```json
{
  "course": "<CODE>",
  "generated_at": "<ISO-8601 UTC>",
  "in_syllabus_chapters": ["Ch01", "Ch02", "Ch04"],
  "non_examinable_chapters": ["Ch03"],
  "skipped_or_missing_chapters": ["Ch12"],
  "lectures": [
    {
      "lecture_id": "L01",
      "file": "L01_ch01-02.md",
      "source_uuid": "<uuid>",
      "chapters": ["Ch01", "Ch02"],
      "duration": "01:52:40"
    }
  ],
  "supplementary_sources": [
    {
      "source_id": "S01",
      "file": "S01_revision_seminar.md",
      "title": "Term Revision Seminar (Supplementary Walkthrough)",
      "overrides_current_logistics": false,
      "chapters": ["Ch01", "Ch02", "Ch04"]
    }
  ],
  "concepts": [
    {
      "id": "spectral-theorem",
      "name": "Spectral Theorem",
      "chapter": "Ch04",
      "in_current_syllabus": true,
      "proof_tier": "Must-Know Proof",
      "slide_highlight": true,
      "highlight_pages": ["Ch04 p.5", "Ch04 p.7"],
      "lectures": ["L05_ch04#Spectral Theorem"],
      "prerequisites": ["inner-product-space", "orthogonal-diagonalization"],
      "problem_refs": ["Q12", "Q15"],
      "exam_hits": [
        { "paper": "COURSE_exam_2024", "question": "Q3(b)", "in_current_syllabus": true }
      ],
      "mark_traps": [
        "Verify symmetry (A = A^T over R) or normality/Hermiticity over C before claiming an orthonormal eigenbasis."
      ]
    }
  ],
  "past_exam_questions": [
    {
      "paper": "COURSE_exam_2024",
      "question": "Q3(b)",
      "chapters": ["Ch04"],
      "in_current_syllabus": true,
      "concepts": ["spectral-theorem"],
      "archetype": "Orthogonal diagonalization and quadratic form extremization"
    }
  ],
  "logistics": [
    {
      "lecture_id": "L05",
      "timestamp": "00:28",
      "category": "assessment",
      "summary": "Mid-term covers Ch01-Ch04; two-sided A4 summary sheet permitted.",
      "supersedes_past_cover_sheet": false
    }
  ]
}
```

---

## 4. Validation Checklist (Mandatory Before Finishing Pass 2)

Run the bundled validator script and require **exit code `0`** before marking Pass 2 complete:

```bash
# POSIX
.venv/bin/python .agents/skills/course-transcript-harvester/scripts/validate_dossiers.py --course <CODE> --stage pass2
```
```powershell
# Windows PowerShell
& ".\.venv\Scripts\python.exe" ".agents/skills/course-transcript-harvester/scripts/validate_dossiers.py" --course <CODE> --stage pass2
```

Use `--stage all` (or add `--course-dir <PATH>`) to verify Pass 1 coverage, `$` / `$$` parity, `concept_graph.json` required keys, every `[[file#heading]]` wikilink in `master_index.md`, and `[Out of Current Syllabus?]` flagging together.
