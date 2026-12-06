# Active-Recall Proof & Derivation Drill Pack Specification (`exam_guide/proof_drill_pack.md`)

This specification governs **Step 2** of `course-exam-guide`. It builds `exam_guide/proof_drill_pack.md` — a ranked active-recall workbook targeting every high-yield theorem proof, physical/engineering derivation, algorithmic correctness argument, or statistical derivation that the student must reproduce cleanly under exam conditions.

---

## 1. Candidate Harvesting & Syllabus Enforcement

1. **Harvest All Eligible In-Syllabus Candidates:**
   - Extract every concept in `dossiers/index/concept_graph.json` (and `master_index.md` Section 2 & Section 5) where `in_current_syllabus: true` AND `proof_tier` is `[Must-Know Proof]` or `[Must-Know Proof / Derivation]`.
   - Also capture any recurring proof/derivation question archetype in `past_exam_questions[]` (`in_current_syllabus: true`) that combines multiple lemmas or applies a standard template (e.g., continuity/uniqueness proofs, induction/loop-invariant proofs, transform derivations, or estimator derivations).
   - **Hard Exclusion:** Never include `in_current_syllabus: false` or `[† Non-Examinable]` proofs in the drill queue.
2. **Selective Progressive Reading:**
   - Use `concept_graph.json` (`lectures[]`, `mark_traps[]`, `highlight_pages[]`) to identify the exact `dossiers/denoised/L*.md` (and verified `S*.md`) sections to open on demand.
   - Pull the lecturer's exact notation, conventions, permitted shortcuts, and penalized edge cases directly from those sections — never invent alternate conventions that clash with the course's definitions.
   - Group closely linked variants (e.g., a core theorem plus its 1-paragraph exam corollary) into one multi-part drill item when exams routinely test them together or sequentially.

---

## 2. Three-Tier Priority Ranking Rubric

Rank all harvested items from highest to lowest exam return into three explicit tiers:

| Tier | Inclusion Criteria | Study Role |
| :--- | :--- | :--- |
| **Tier 1 — Core Exam Staples** | Appears in `>= 2` past exams OR headline proof in the most recent exam term; OR slide-highlighted cornerstone theorem/derivation explicitly flagged by the lecturer as examinable; OR flagged as a top user priority topic in Step 0. | Must be reproducible cold from blank paper with zero hypothesis omissions. |
| **Tier 2 — High-Probability Derivations & Secondary Proofs** | Appears once in past exams, represents a major method derivation emphasized in lectures, or forms the key structural lemma behind Tier 1 results. | Drill until the 2-Sentence Battle Plan and key step transitions are automatic. |
| **Tier 3 — Foundational & Synthesis Drills** | Essential prerequisite proofs, clean short-answer derivations, or multi-unit synthesis problems that lock down conceptual mastery and edge cases. | Complete after Tier 1–2 mastery to eliminate surprise exam-day sub-parts. |

Within each tier, order items by **recent-term exam recency**, then **total past-exam hit count**, then **course unit chronology**.

---

## 3. Adapting Across Quantitative STEM Disciplines

Keep the exact same 5-part item structure across every STEM subject while matching domain rigor:

- **Pure & Applied Mathematics:** Formal theorem statements, exact topological/analytic/algebraic hypotheses (open, compact, simply connected, symmetric, uniform convergence), explicit quantifier order, and complete step-by-step proofs.
- **Physics & Engineering:** Governing assumptions (incompressible, quasi-static, linear time-invariant, boundary/initial conditions), coordinate/sign conventions, dimensional sanity checks, and clean step-by-step derivations from first principles (Euler–Lagrange, Maxwell, conservation laws, transfer functions).
- **Computer Science & Algorithms:** Exact problem/invariant statement, base case + inductive/exchange-argument step + termination, explicit optimality/correctness contradiction, and tight asymptotic time/space recurrence proofs (Master Theorem, amortized potential method, reduction bounds).
- **Probability & Statistics:** Explicit regularity/independence/moment assumptions, exact likelihood/score/Fisher-information definitions, convergence modes (a.s., in probability, in distribution), and complete derivations (unbiasedness, Cramér–Rao, Neyman–Pearson, CLT/Delta Method).

---

## 4. Required File & Per-Item Schema (`exam_guide/proof_drill_pack.md`)

### Document Header
Open `proof_drill_pack.md` with a concise title and 2-line active-recall instructions:

```markdown
# <COURSE_CODE> High-Yield Proof & Derivation Drill Pack (Ranked Active-Recall Workbook)

> **Purpose:** Master every in-syllabus `[Must-Know Proof / Derivation]` theorem and recurring exam derivation ranked by past-exam frequency, slide highlights, and lecturer emphasis.
> **How to Drill:** Read the **Exact Exam-Ready Statement**, write or recite the **2-Sentence Battle Plan**, check off every **Mandatory Hypothesis**, and write the full solution from scratch before expanding `<details>`.
```

### Mandatory 5-Part Item Structure (Repeat Under Each Tier Heading)

Every drill item MUST contain all 5 elements in this exact order:

```markdown
## Proof #<k>: <Canonical Theorem / Derivation Name>
**Unit:** `<Unit Code(s)>` · **Past Exams:** `<Paper Q#, ... or Lecture Staple>` · **Slide Highlight:** `<Unit p.Y or None>` · **Priority:** `<Tier 1 — Core Exam Staple | Tier 2 — High-Probability | Tier 3 — Foundational>`

### Exact Exam-Ready Statement(s)
1. State the exact theorem, derivation prompt, or multi-part exam formulation precisely as tested (including any explicitly permitted assumptions such as *"you may assume Lemma X without proof"*).

### 2-Sentence Battle Plan
Summarize the high-level strategic move in 2 crisp sentences so the student can reconstruct the entire proof/derivation from memory without memorizing lines verbatim.

### Mandatory Hypotheses & Mark Traps
- **Hypothesis / Boundary Check:** Explicitly list every prerequisite condition that costs rubric marks if omitted.
- **Classic Sign / Index / Logic Trap:** Highlight the exact point where students lose marks (pulled from `master_index.md` Section 4 and lecturer post-mortems).
- **Exam Scope Guardrail:** Note whether a prompt says *"using Theorem X"* so the student does not waste time re-proving an assumed lemma.

<details><summary>Reveal Full Rigorous Exam-Ready Proof / Derivation</summary>

Write the complete, self-contained, full-marks solution here in clean numbered steps or paragraphs:
- State all assumptions and variable domains up front.
- Justify every non-trivial equality, inequality, limit interchange, or theorem invocation by name.
- Keep every display equation cleanly formatted in `$$...$$` and every inline symbol in `$...$`.

</details>
```

---

## 5. KaTeX & HTML Cleanliness Contract (Enforced by `verify_exam_guide.py`)

Before finishing Step 2, verify that `exam_guide/proof_drill_pack.md` satisfies every deterministic rule checked by [../scripts/verify_exam_guide.py](../scripts/verify_exam_guide.py):

1. **Balanced Inline Math (`$`):** Every non-code line MUST contain an **even** number of unescaped `$` characters. Escape literal currency/prose dollar signs as `\$` (never write a stray unescaped `$` in prose).
2. **Balanced Display Math (`$$`):** Every opening `$$` MUST have a matching closing `$$`, with clean blank lines around multi-line display blocks inside `<details>`.
3. **Balanced Collapsible Tags:** Every `<details>` tag MUST have a matching `</details>` and a paired `<summary>...</summary>` (outside fenced code blocks and inline backticks). Always leave a blank line right after `<details><summary>...</summary>` and right before `</details>` so Markdown/KaTeX renders reliably across GitHub, VS Code, Obsidian, and Next.js.
4. **Zero Raw-PDF Typography Corruption:** Verify every overbar ($\bar{z}, \overline{\Omega}$), vector ($\vec{v}$), hat ($\hat{\theta}$), norm ($\|x\|_2^2$), negation ($\neq, \notin$), exponent, subscript, and integral/sum bound mathematically before finalizing.
