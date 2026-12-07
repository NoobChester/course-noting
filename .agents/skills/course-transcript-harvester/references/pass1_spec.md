# Pass 1 Specification: Two-Half Lossless STEM Lecture Denoising

Pass 1 converts each cleaned lecture transcript in `transcripts_clean/` into a rich, exam-oriented study dossier at `dossiers/denoised/L<NN>_<unit>.md` (e.g., `L01_ch01-02.md` or `L01_wk01.md`) — plus optional supplementary dossiers `S<NN>_<slug>.md` for recordings in `other/` (see Section 7).

---

## 1. Inputs Scoped Per Lecture

### Mode A (Default for 4+ Lectures): Zero-Exploration Pre-Built Packets (Stage 0D)
Run `prepare_m2a_packets.py --course <CODE>` once after locking `dossiers/lecture_order.json`. It emits self-contained packets `dossiers/packets/L<NN>_P1.in.md`..`P3.in.md`, each guaranteed `< 46,080 B` (automatically splitting dense 2-hour transcripts into 3 balanced parts when a 2-part packet would exceed 45 KB).
- **Strict 2-Turn Subagent Cap:** Each Pass 1 worker performs **exactly 1 `read_file`** (its packet) and **exactly 1 `write_file`** to `dossiers/denoised/halves/<stem>_P<k>.md`.
- **Zero Extra Exploration / Zero In-Loop Validation:** Do **not** read `pass1_spec.md`, `lecture_order.json`, `canonical_glossary.json`, `slide_highlights.md`, or run `validate_dossiers.py` inside the Pass 1 subagent. All scoped glossary terms, slide anchors (`[SLIDE ChXX p.YY ★📊]`), filtered callouts, diagram pages, active concept slugs, and schema rules are already bundled inside the packet.
- **Verified-Concept Pointer Option (Output Token Savings):** When `courses/<CODE>/concepts/*.md` holds verified clean LaTeX for a standard definition/theorem stated verbatim in lecture, the worker may emit `{{CONCEPT:<slug>#<Heading>}}` (e.g., `{{CONCEPT:sobolev-spaces-weak-derivatives#Core Formulae & Theorems}}`) and spend output tokens on live proof steps, spoken deltas, worked examples, student Q&A, and mark traps. `hydrate_dossiers.py` expands pointers locally from verified concept markdown. **NEVER** hydrate raw handwritten/tablet OCR from `slide_highlights.json`.

### Mode B (1–3 Lectures or Targeted Visual Repair): Direct Scoped Inputs
When running standalone without Stage 0D packets or executing a targeted visual repair pass, provide **only** the scoped inputs for the target lecture:
1. Cleaned transcript file (`transcripts_clean/<clean_file>.md`), split into **Part 1** and **Part 2** at the `--- [Mid-Lecture Break] ---` marker (or the frontmatter `midpoint_sec` for lectures >= 70 min with no break).
   - **Byte-Truncation Guardrail:** `read_file` caps single reads at **46,080 bytes**. Dense 2-hour half-transcripts can exceed 46 KB; ALWAYS check the tool response for a truncation notice and issue a follow-up `read_file` with `ByteOffset=46080` so the final minutes of a half are never silently dropped.
2. `dossiers/canonical_glossary.json` (canonical concept/theorem names & `in_syllabus_chapters`).
3. Matching chapter/unit entries from `dossiers/slide_highlights.md`.
4. **Direct-to-Visual Slide PDFs (Primary Ground Truth):** Original slide PDF paths (`matched_slides_pdf` in frontmatter — plus any spillover chapter/unit opened live by the lecturer). Because `read_file` on slide PDFs returns crisp page screenshots alongside OCR, read scoped slide PDF pages visually rather than trusting raw `_extracted/*.txt` OCR.

For lectures shorter than 60 minutes, a single pass is permitted; for lectures >= 60 minutes (standard 2-hour lectures), **always split into 2 or 3 balanced parts** (`P1..P2` or `P1..P3`) and merge them deterministically via `hydrate_dossiers.py` to eliminate second-half compression.

---

## 2. Core Denoising Principles

- **Lossless on technical content, ruthless on noise:**
  - **Preserve 100%** of mathematical/quantitative reasoning, definitions, theorem/law statements, full proofs/derivations, algorithms & complexity analyses, live worked examples, counterexamples, intuition/analogies, student Q&A corrections, problem-sheet references (`Q26(b)`), and lecturer emphasis.
  - **Strip** microphone/projector checks, attendance chatter, repetitive conversational fillers, and false starts that add no conceptual content.
  - **Keep actionable admin/logistics** (exam cutoffs, allowed exam materials/cheat sheets, test dates, deadlines, LMS/Moodle resources/videos, slide or course-note errata) in a dedicated `## [MM:SS] Logistics & Errata` section.
- **Canonical Naming:** Always use the exact theorem/algorithm/concept names from `dossiers/canonical_glossary.json` so Pass 2 cross-linking is consistent across all lectures.
- **No Hallucinated Audio Recovery:** If ASR speech is genuinely garbled and cannot be unambiguously verified from the slides or domain math, insert an inline tag:
  `[? verify audio MM:SS — <brief note on ambiguity>]`
  Never fabricate an equation or claim the lecturer did not make.

---

## 3. Direct-to-Visual PDF Ground Truth & Corruption Safeguard

> **CRITICAL RULE:** Plain-text PDF extracts (`_extracted/*.txt`) and OCR routinely corrupt STEM typography! Common silent corruptions include:
> - **Dropped overbars, closure bars, vectors, hats, and tildes:** $\bar{z}$, $\overline{\Omega}$, $\vec{v}$, $\hat{\theta}$, $\tilde{x}$, or $\overline{\mathrm{T}}_n$ flatten silently into bare characters (`z`, `v`, `theta`, `Omega`).
> - **Flattened exponents, subscripts, norms, and asymptotic bounds:** $\|x\|_2^2$ renders as `|x|2 2`; $O(n^2 \log n)$ renders as `O(n2 log n)`; matrix transposes/indices $A_{ij}^T$ or states $x_0^2$ split across lines as `x2\n0`.
> - **Detached negation slashes & quantifiers:** $\neq$ renders as `̸ =`; $\notin$ splits into `̸ ∈`.
> - **Split multi-line fractions, piecewise cases, matrices/determinants, summations, and integral/limit bounds.**

**Mandatory Visual Verification Protocol:**
1. **Read scoped `slides/*.pdf` visually via `read_file` up front** as your primary formula and diagram ground truth (since `read_file` renders crisp full-page PDF screenshots directly). Only fall back to `_extracted/*.txt` if a slide PDF is unavailable — and always mathematically verify every identity, sign, exponent, bound, matrix index, vector/hat/bar accent, and convergence hypothesis.
2. **Spillover Unit Check:** If the lecturer finishes the scheduled slide deck mid-lecture and begins a new chapter/unit (including jumping over skipped units), open that spillover PDF visually via `read_file` as well and record the added unit in frontmatter/metadata.
3. **Flag Diagrams Explicitly (Verify Exact Page Visually):** Whenever the lecture relies on a visual figure, contour, phase portrait, circuit/free-body diagram, state graph, or geometric sketch, insert an explicit tag:
   `[📊 see slide <Unit> p.<Y> / draw <brief description, e.g., phase-plane trajectory with saddle equilibria>]`
   Confirm the exact page number `<Y>` visually from the PDF (treat `slide_highlights.json`'s `diagram_pages` as an index hint, not infallible ground truth).

---

## 4. Required Output Schema (`dossiers/denoised/L<NN>_<unit>.md`)

Every denoised lecture file MUST follow this exact structure:

```markdown
---
lecture_id: L01
chapters: ["Ch01", "Ch02"]
title: "<Concise Lecture Title>"
source_uuid: "<uuid>"
duration: "01:52:40"
break_timestamp: "54:12"
slides_used: ["Ch01", "Ch02"]
problem_refs: ["Q14", "Q26(b)"]
concepts: ["Cauchy-Schwarz Inequality", "Eigenvalue Decomposition", "Spectral Radius"]
logistics_present: true
---

# L01: <Concise Lecture Title> (Ch01–Ch02)

> **Executive Summary:** 2–4 sentences summarizing the lecture's core conceptual arc and exam relevance.

## [MM:SS] Logistics & Errata
*(Omit section only if the lecture has zero actionable announcements or errata.)*
- **[MM:SS] Assessment / Syllabus:** ...
- **[MM:SS] Resources / Problem Sheet:** ...
- **[MM:SS] Slide / Notes Errata:** ...

## [MM:SS] <Canonical Topic / Theorem Heading>
*(Repeat sequentially across the entire lecture from start to end.)*

- **Proof Tier:** `[Must-Know Proof]` (or `[Must-Know Proof / Derivation]`) | `[Apply Only / Sketch]` | `[† Non-Examinable]`
- **Slide Highlight:** *(If present in `slide_highlights.md`, note `★ Highlighted on slide <Unit> p.Y`)*
- **Concept Slugs:** `[<canonical-slug-1>, <canonical-slug-2>]` *(optional when `concepts/*.md` exists; powers deterministic Pass 2 linking)*

### Core Statement & Mathematics
Clean, verified LaTeX (`$...$` inline, `$$...$$` display) for definitions, theorems/laws, and full proofs, derivations, or algorithmic correctness arguments presented in the lecture.

### Lecturer Delta
High-value insights spoken live that go beyond raw slides/notes:
- Worked examples, filled-in blanks, and step-by-step calculation tricks
- Decision heuristics ("when you see X structure, try method/invariant Y first")
- Geometric or physical intuition (`[📊 see slide <Unit> p.Y / draw ...]`)
- Student Q&A clarifications & Problem-Sheet cross-links (`Q##`)

### Required Hypotheses & Mark Traps
- Exact hypotheses or boundary conditions students forget (e.g., *compact convex domain*, *positive-definite symmetric matrix*, *non-negative edge weights*, *conservation in absence of external non-conservative work*, *independent identically distributed sample*).
- Common exam pitfalls, sign/unit errors, or lecturer warnings ("students lose marks here because...").
```

---

## 5. Proof Tier Tagging Rubric & Skipped-Slide Rules

Assign exactly one Proof Tier to every major theorem, law, proposition, algorithm, or derivation section (`[Must-Know Proof]` and `[Must-Know Proof / Derivation]` are both valid):
- **`[Must-Know Proof]` / `[Must-Know Proof / Derivation]`** — Lecturer proves or derives it in full, flags it as examinable / highlighted on slides, or emphasizes the derivation/correctness argument as reproducible on exams.
- **`[Apply Only / Sketch]`** — Lecturer explicitly omits the proof/derivation, only sketches intuition, or explicitly states *"I will not ask you to prove/derive this in an exam — just apply it"*.
- **`[† Non-Examinable]`** — Marked with `†` (or "optional / enrichment") on slides/notes or explicitly declared non-examinable by the lecturer.

**Edge-Case Standardization:**
- **Examinable Statement with Non-Examinable Proof:** When a theorem/formula statement is examinable (e.g., slide-highlighted) while its full proof is explicitly declared non-examinable or marked `†` (such as a technical measure/topology lemma, a tedious PDE existence proof, or a Master-Theorem case proof marked `†`):
  - Either preserve the full live proof under `[Apply Only / Sketch]` with an explicit exam-policy note, **or** split the skipped `†` proof into its own concise `[† Non-Examinable]` subsection clearly labeled `*(Skipped Live)*`.
- **Skipped Slides vs. Unreached Slides:**
  - If the lecturer explicitly skips a slide mid-unit (e.g., optional formal $\varepsilon$–$\delta$ step, historical sidebar, or `†` proof), summarize its takeaway clearly tagged `*(skipped live)*` so students know it was intentionally bypassed.
  - If the lecture ends mid-unit (slides deferred to the next lecture), do **not** fabricate coverage of unreached slides — log the stopping page in `Logistics & Errata` instead.
- **Wrap-Up / Podium Q&A Headings:** When a lecture finishes with a long final derivation (> 8 min) followed by non-mathematical wrap-up or podium Q&A, add a concise closing heading (e.g., `## [1:50:26] Post-Lecture Wrap-Up (Non-Mathematical)` or `## [1:51:39] Post-Lecture Podium Q&A`) so end-timestamp coverage verification stays accurate without false flags.

---

## 6. Stage 0E Hydration & Externalized Batch QA

Do **not** run validation loops inside individual Pass 1 subagents. After a wave of `dossiers/denoised/halves/<stem>_P*.md` drafts finishes, execute hydration and QA in one local terminal batch:
1. **Merge & Hydrate Deterministically:**
   ```bash
   .venv/bin/python .agents/skills/course-transcript-harvester/scripts/hydrate_dossiers.py --course <CODE>
   ```
   Merges `P1`..`P3` frontmatter and sections cleanly (deduplicating seam headings, consolidating `Logistics & Errata` at the top), expands every verified `{{CONCEPT:<slug>#<Heading>}}` pointer from `courses/<CODE>/concepts/*.md`, writes `dossiers/denoised/<stem>.md`, and marks `denoised_written: true` in `dossiers/lecture_order.json`. (Use `--lecture L05` during the Pilot Gate.)
2. **Validate in One Batch:**
   ```bash
   .venv/bin/python .agents/skills/course-transcript-harvester/scripts/validate_dossiers.py --course <CODE> --stage pass1
   ```
   Ensure **zero errors**: final `## [MM:SS]` / `## [H:MM:SS]` heading within `--max-end-gap` (default `360s`) of `duration`, balanced `$` and `$$` delimiters, zero unresolved `{{CONCEPT:...}}` pointers, and zero `̸ =` raw-PDF glyph artifacts.
3. **Targeted Repair Only:** If any section fails QA or contains `[? verify audio MM:SS]` / subtle slide notation ambiguity, extract *only* the failing slice and visually inspect the exact slide PDF page via `read_file` in a single focused repair pass (using a top-tier reasoning model only for that slice).

---

## 7. Supplementary Sources (`dossiers/denoised/S<NN>_<slug>.md`)

Courses frequently include non-lecture recordings in `other/` (student-society revision seminars, PASS/tutor workshops, guest reviews, or prior-year worked walkthroughs). Process them as **supplementary dossiers** (`S01_<slug>.md`, `S02_<slug>.md`, ...) rather than mixing them into official `L01..LN` chronology:

```yaml
---
lecture_id: S01
source_type: "supplementary_revision_seminar"
overrides_current_logistics: false
chapters: ["Ch01", "Ch02", "Ch04"]
title: "<Concise Supplementary Session Title>"
source_files:
  - "other/revision_seminar.pdf"
  - "other/revision_seminar.vtt"
duration: "02:10:15"   # or duration_part1 / duration_part2 for split recordings
problem_refs: ["2019 Q2(b)", "W10 Tut Q3"]
concepts: ["Canonical Concept A", "Canonical Concept B"]
logistics_present: true
---
```

Rules for `S<NN>` dossiers:
1. **Strict Logistics Deference (`overrides_current_logistics: false`):** Student-run or older-term sessions must **never** override current-term official `L01–LN` rules (syllabus scope, cheat-sheet allowance, assessment weighting). Log any conflicting claim explicitly as superseded by official lectures.
2. **Slide/Transcript Errata Cross-Check:** Because student-society slides and bonus handouts frequently contain typos, cross-verify every derivation against the course textbook/official slides and log verified corrections in an upfront `## [S01] Consolidated Slide/Seminar Errata` section.
3. **Preserve Worked Problems & Heuristics:** Capture solved past-exam questions, exam speed tricks, and presenter heuristics while skipping `L01..LN` end-timestamp rules only when part-based headings (`## [P1 MM:SS]`, `## [P2 MM:SS]`) are used.
