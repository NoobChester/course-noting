# Course Noting Workspace Skills

This directory contains four modular skills organized as a two-tier pipeline: **Layer A** turns raw university recordings and PDFs into a lossless, verified knowledge base, and **Layers B1–B3** project that knowledge base into interactive web study hubs, LaTeX textbooks, and exam-hall cheat sheets.

## How the Skills Fit Together

```mermaid
flowchart LR
  Raw["raw_files/ (Read-Only Inputs)"] --> A["Layer A: course-transcript-harvester (dossiers/)"]
  A --> B1["Layer B1: course-study-hub (concepts, questions, lectures, public/data)"]
  A --> B2["Layer B2: course-textbook-hub (textbook/)"]
  A --> B3["Layer B3: course-exam-guide (exam_guide/)"]
  B1 -. "Optional verified concepts & exam-*.md" .-> A
```

## Skill Directory

| Layer | Skill | Responsibility | Primary Outputs |
|---|---|---|---|
| **Layer A** | [`course-transcript-harvester`](./course-transcript-harvester/SKILL.md) | Lossless transcript cleanup, tablet/Beamer slide highlight extraction, `<46 KB` zero-exploration packets, 2-turn Pass 1 denoising, verified pointer hydration, and zero-credit deterministic Pass 2 indexing | `raw_files/{transcripts_clean,_extracted}/`, `dossiers/{canonical_glossary.json,slide_highlights.*,lecture_order.json,packets/,denoised/,index/}` |
| **Layer B1** | [`course-study-hub`](./course-study-hub/SKILL.md) | Interactive Course Noting web app content: granular concept guides (acyclic DAG), semantically tagged question packs (`isNonExaminable` flags), Layer 2 spoken lecture overlays, KaTeX/parser parity, and pack bundling | `courses/<CODE>/{course.json,concepts/,questions/,lectures/,*.json}`, `public/data/<code_lower>_{base,lectures}.json`, `public/data/catalog.local.json` |
| **Layer B2** | [`course-textbook-hub`](./course-textbook-hub/SKILL.md) | Multi-chapter pedagogical LaTeX textbook synthesis (7-element chapter anatomy, Tectonic XeTeX compilation, and web PDF staging) | `courses/<CODE>/textbook/{main.tex,chapters/,standalone/,output/}`, `public/courses/<code_lower>/` |
| **Layer B3** | [`course-exam-guide`](./course-exam-guide/SKILL.md) | Exam-rule-compliant LaTeX/PDF/Markdown cheat sheets (e.g., 2-page Landscape A4) and tiered active-recall proof/derivation drill packs, verified with Tectonic + PyMuPDF visual inspection | `courses/<CODE>/exam_guide/{<N>page_exam_sheet.*,proof_drill_pack.md,*_playbook.*,sections/}` |

## Canonical Course Layout (`courses/<CODE>/`)

```text
courses/<CODE>/
├── course.json                       # [B1] Course metadata
├── course_content.json               # [A/B1] Optional LMS / Echo360 manifest
├── textbook_exercises.json           # [B1, optional] Synced with questions/book-*.md
├── extra_questions.json              # [B1, optional] Synced with questions/extra-*.md
├── raw_files/
│   ├── slides/ course_notes/ problem_sheets/ past_papers/ other/ audio/ transcripts/   # Read-only raw inputs
│   ├── transcripts_clean/            # [A — Stage 0A generated]
│   └── _extracted/                   # [A — Stage 0A/0B generated]
├── dossiers/                         # [A] canonical_glossary.json, slide_highlights.*, lecture_order.json,
│                                     #     packets/ (regenerable), denoised/{halves/,L*.md,S*.md}, index/
├── concepts/<slug>.md                # [B1] 12–20 granular guides (Major/Minor Concept)
├── questions/                        # [B1] Prefixes: book-*, tute-*, exam-*, extra-*
├── lectures/L<NN>_<unit>.md          # [B1] Layer 2 spoken overlays (served via /api/lectures)
├── textbook/                         # [B2, optional] LaTeX textbook sources & PDFs
└── exam_guide/                       # [B3, optional] Cheat sheets, playbooks & proof drill pack
```

## Typical Workflow for a Course

1. **Ingest & Harvest (Layer A):** Drop raw slides, transcripts, notes, and past papers into `courses/<CODE>/raw_files/<subfolder>/`, run `course-transcript-harvester` Stage 0A–0C, lock `dossiers/lecture_order.json`, generate `<46 KB` Stage 0D packets, run 2-turn Pass 1 waves + `hydrate_dossiers.py`, and compile `dossiers/index/` deterministically with `compile_pass2.py`.
2. **Build the Web Hub (Layer B1):** Use `course-study-hub` to author granular `concepts/*.md`, extract diagrams & ingest/tag/renumber `questions/*.md` (`scripts/maintain_questions.py`), deterministically distill `dossiers/denoised/` into Layer 2 `lectures/L<NN>_<unit>.md` (`scripts/distill_lectures_layer2.py`, 0 LLM tokens), and run the combined parity/KaTeX/bundle/build gate (`scripts/validate_study_hub.py`).
3. **Generate Study Deliverables (Layers B2 & B3, Optional):** Run `course-exam-guide` for an exam-hall cheat sheet + proof drill pack, and/or `course-textbook-hub` for a compiled LaTeX textbook—both reading from Layer A's verified `dossiers/` without modifying raw inputs.
