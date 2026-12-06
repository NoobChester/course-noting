# Exam Cheat Sheet Specification (`exam_guide/<N>page_exam_sheet.tex` & `.md`)

This specification governs **Step 1** of `course-exam-guide`. It translates validated Layer A dossiers (`master_index.md`, `concept_graph.json`, `slide_highlights.md`, and selectively read `dossiers/denoised/*.md`) into a dense, rapid-scan, exam-rule-compliant LaTeX/PDF sheet plus a synchronized Markdown companion.

---

## 1. Content Prioritization & Syllabus Boundary Rules

Allocate finite sheet real estate strictly by expected exam return:

1. **Hard Exclusion Gate (Non-Negotiable):**
   - **Never include** any concept, theorem, or past-exam archetype tagged `in_current_syllabus: false`, `[† Non-Examinable]`, or `[Out of Current Syllabus?]` in `concept_graph.json` / `master_index.md`.
   - **Never duplicate** tables or formulas already printed on an officially provided exam formula sheet (confirmed in Step 0). Instead, reserve that space for hypotheses, edge cases, and solution algorithms.
2. **Tiered Space Budget:**
   - **Priority 1 — High-Frequency Exam Staples (~40%):** Top-ranked concepts from `master_index.md` Section 5 (*Past-Exam Heat Map*) and `concept_graph.json` (`exam_hits`), weighted toward recent-term papers.
   - **Priority 2 — Mandatory Hypotheses & Mark Traps (~25%):** High-penalty rubric checks from Section 4 (*Mark-Protection Checklist*) and `mark_traps[]` (e.g., verifying symmetry/Hermiticity before invoking the Spectral Theorem, verifying absolute convergence before swapping limits/integrals, checking base cases & invariant maintenance in algorithm proofs, checking boundary/initial conditions in PDEs, or verifying regularity conditions in MLE/Cramér–Rao bounds).
   - **Priority 3 — Step-by-Step Decision Trees & Algorithms (~20%):** Concise numbered templates for recurring multi-mark computation archetypes (e.g., eigen-decomposition/Jordan chains, Laplace/Fourier transform inversion, dynamic programming recurrence formulation, hypothesis-test decision rules, or Lagrangian/Hamiltonian setup).
   - **Priority 4 — User Priority Focus & Aid-Compensating Strips (~15%):**
     - Boost units or proofs explicitly flagged by the user in Step 0.
     - If calculators are **prohibited**, include a compact **No-Calculator Survival Strip** (exact trig/log/special values, small factorials/powers, standard series/integrals, standard normal/chi-square quantiles if unprovided, or quick mental sanity checks).
     - Include compact **Instant Counterexample** blocks for true/false and "give an example or disprove" questions.

---

## 2. Template Anatomy, Macros & Color Semantics

Copy [../assets/2page_landscape_template.tex](../assets/2page_landscape_template.tex) as your starting point. It compiles cleanly with XeTeX/Tectonic (`tectonic -X compile`) and provides a zero-float, 3-column Landscape A4 grid.

### Semantic Color & Macro Discipline
Use every visual macro consistently so the student's eye locates formulas in under 2 seconds under exam stress:

| Macro / Color | Role | Usage Rules |
| :--- | :--- | :--- |
| `\colorbox{navyHdr}{...}` | Full-width Side Header Banner | Top of every page (`SIDE 1`, `SIDE 2`, ...): states course code, unit span, term/examinable scope, and compact color legend. |
| `\secbar{<color>}{<Title>}{<Units>}` | Column Section Header | Use `purpleHdr` for theorem/definition blocks, `tealHdr` for methods/algorithms/diagrams, `redHdr` for dedicated trap/counterexample strips. Escape `&` as `\&`. |
| `\must{...}` (`purpleHdr`) | Must-Remember Theorem / Core Formula | Works in both text and math mode (`\ifmmode`). Highlight only cornerstone formulas and slide-highlighted results — over-highlighting kills contrast. |
| `\trap{...}` (`redHdr`) | Mark Trap / Missing Hypothesis | Flags rubric deductions, sign flips, domain exclusions, and invalid shortcuts. |
| `\alg{...}` (`tealHdr`) | Method / Decision Heuristic / Verification | Flags step-by-step recipes, quick sanity checks (dimensional analysis, special-case substitution, symmetry checks). |
| `\callout{<bg>}{<border>}{<Body>}` | Framed Box Callout | Pair `redBg`/`redHdr` for Mark Traps, `purpleBg`/`purpleHdr` for Proof Skeletons, `tealBg`/`tealHdr` for Checklists & Templates. |

### Zero-Float & Multi-Column Layout Rules
- **Never use floating environments** (`table`, `figure`) inside `multicols*` — LaTeX drops or misplaces floats inside `multicols*`.
- Use inline `\begin{tabularx}{\linewidth}{...}` with `booktabs` (`\toprule`, `\midrule`, `\bottomrule`) for compact reference tables (transform pairs, distribution moments, complexity bounds, operator identities).
- Put custom course-specific operators (`\DeclareMathOperator{...}{...}`) in the `Course-Specific Math Operators & Shorthands` section of the preamble to keep equations narrow and prevent overfull `\hbox` line overflow.
- Keep `multicols*` (starred) on every page so columns fill sequentially left-to-right without awkward forced balancing gaps, and separate sides explicitly with `\end{multicols*} \newpage` + next side header + `\begin{multicols*}{3}`.

### Adapting Paper Size, Orientation & Page Budget (From Step 0)
- **Default (`2` pages, Landscape A4, 3 columns):** Keep template `a4paper,landscape` and `\begin{multicols*}{3}` across 2 sides (`2page_exam_sheet.tex`).
- **US Letter:** Replace `a4paper` with `letterpaper` in `\usepackage[...]{geometry}`.
- **Portrait Orientation (2 columns):** Remove `landscape`, adjust margins to `left=5mm,right=5mm,top=5mm,bottom=5mm`, and switch `\begin{multicols*}{3}` to `\begin{multicols*}{2}`.
- **`1`-page single-sided or `N`-page sheets:** Save as `<N>page_exam_sheet.tex` (so `verify_exam_guide.py` auto-discovers `*exam_sheet*.tex`), adjust the number of `\newpage` side blocks to exactly `<N>`, and verify with `--expected-pages <N>`.

---

## 3. Micro-TikZ Diagram Guidelines

Draw high-yield visuals from `master_index.md` Section 7 (*Diagram & Visual Queue*) directly in native TikZ (e.g., contour paths & branch cuts, phase portraits, free-body/circuit schematics, control block diagrams, binary/graph counterexamples, critical-region sketches):

1. **Strict `\linewidth` Containment:** Wrap every diagram alongside compact annotations in side-by-side `\noindent\begin{minipage}[c]{0.34\linewidth} ... \end{minipage}\hfill\begin{minipage}[c]{0.64\linewidth} ... \end{minipage}` (or centered `\resizebox{\linewidth}{!}{...}` if wider). Never allow TikZ coordinates to bleed across `\columnseprule`.
2. **Consistent Styling:** Reuse the template's `axis`, `cpath`, `cutline`, and `pole` styles (adding domain-appropriate styles like dashed asymptotes, shaded regions, or state nodes in `\tikzset{...}`).
3. **High Signal-to-Ink Ratio:** Keep scales around `0.45–0.65`, label critical points/directions cleanly with `\scriptsize` or `\tiny`, and omit decorative artwork that steals space from formulas.

---

## 4. Synchronized Markdown Mirror (`exam_guide/<N>page_exam_sheet.md`)

Always author a Markdown companion file `exam_guide/<N>page_exam_sheet.md` alongside the `.tex` file so students can search formulas digitally, study on tablets/Obsidian, or verify math in KaTeX:

1. **Header Block:** Include a concise blockquote summarizing the Step 0 exam rules (duration, allowed/banned aids, exact examinable units vs. excluded units) and **portable relative links** to sibling files:
   `[2page_exam_sheet.tex](./2page_exam_sheet.tex)` · `[2page_exam_sheet.pdf](./2page_exam_sheet.pdf)` · `[proof_drill_pack.md](./proof_drill_pack.md)`
   *(Never hardcode machine-local `file:///...` absolute paths inside generated deliverables.)*
2. **Section-for-Section Parity:** Mirror every Side (`## SIDE 1`, `## SIDE 2`, ...) and every numbered `\secbar` section (`### 1. ...`) with all core formulas, hypotheses, counterexamples, and Mark Traps preserved.
3. **Diagram Mirroring:** Translate each TikZ micro-diagram into a crisp text sketch, bulleted geometry summary, or simple Mermaid diagram where helpful.
4. **Strict KaTeX Hygiene (Verified by `verify_exam_guide.py`):**
   - Balanced inline `$...$` on every single line (escape literal prose dollar signs as `\$`).
   - Balanced `$$...$$` display math blocks.
   - Zero raw PDF extraction artifacts (e.g., `̸ =`, dropped overbars/vectors/hats).

---

## 5. Post-Compile Visual Audit & Overflow/Underflow Recovery Loop

After running `scripts/verify_exam_guide.py --compile --expected-pages <N> --render-pngs` and inspecting every rendered `*_page_<k>.png` via `read_file`:

### If the Sheet Overflows (`> N` pages) or Clips Right Column Edges
Apply tuning levers in this exact order (preserve readability first, cut fluff before shrinking fonts):
1. **Fix Local Horizontal Overflow First:** Break wide display equations with `aligned` / `multline`, shorten `\tabularx` headers, or scale down an oversized TikZ `scale=...` / `minipage`.
2. **Compress Prose Before Math:** Turn multi-line prose sentences into terse arrow chains (`hypotheses $\implies$ conclusion`) and drop redundant worked algebra steps that already live in `proof_drill_pack.md`.
3. **Tighten Vertical Micro-Spacing:** Reduce `\parskip` (`0.65pt` -> `0.45pt`), `\abovedisplayskip`/`\belowdisplayskip` (`1.3pt` -> `0.9pt`), and `itemsep` (`0.15pt` -> `0.05pt`).
4. **Adjust Base Font Size Carefully:** Step down `\fontsize{8.4}{9.5}` incrementally (`8.0/9.0` -> `7.7/8.7`; **do not drop below `7.4/8.4`** unless the user explicitly accepts ultra-micro print).
5. **Re-Balance Across Sides:** Move 1–2 mid-course sections between Side 1 and Side 2 so both sides end cleanly near the bottom of Column 3.

### If the Sheet Underflows (`< N` pages) or Leaves >25–30% Dead Whitespace on the Final Page
1. **Add High-Yield Density:** Insert instant counterexample callout boxes, concise 2-line proof skeletons for Tier 1 theorems, additional Section 7 TikZ diagrams, or a final-5-minutes **Exam Verification Checklist** (sign checks, dimensions/units, boundary checks, special cases).
2. **Improve Exam-Hall Scan Speed:** Slightly relax `\fontsize` (up to `8.8/10.0`), `\parskip`, and `\secbar` padding so formulas breathe cleanly without spilling onto page `N+1`.

Re-run `verify_exam_guide.py` and re-inspect the newly rendered PNGs after every layout adjustment until exit code `0` AND every page looks crisp, balanced, and unclipped.
