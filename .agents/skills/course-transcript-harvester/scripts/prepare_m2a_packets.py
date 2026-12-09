#!/usr/bin/env python3
"""
Stage 0D: Deterministic Zero-Exploration M2A Packet Builder for `course-transcript-harvester`.

Compiles `dossiers/lecture_order.json`, `transcripts_clean/*.md`, `dossiers/canonical_glossary.json`,
`dossiers/slide_highlights.json`, `raw_files/_extracted/*.txt`, and optional `concepts/*.md` into
self-contained half-lecture input packets (`dossiers/packets/L<NN>_P1.in.md`, `L<NN>_P2.in.md`).

Design goals (stdlib-only, zero LLM tokens):
  1. Eliminate multi-turn subagent re-billing (2-turn cap: 1 read + 1 write, every packet < 46,080 B).
  2. Lossless pre-denoising: phonetic STEM ASR normalization + pure filler/stutter stripping while
     preserving 100% of `[MM:SS]` timestamps, proofs, examples, Q&A, analogies, and logistics.
  3. Pre-computed `[SLIDE ChXX p.YY]` anchors via local TF-IDF alignment against slide page extracts.
  4. Per-lecture context slicing (glossary, slide highlights, diagram pages, and verified concept slugs).
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from _course_paths import add_course_cli_args, resolve_course_paths

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

READ_FILE_BYTE_LIMIT = 46080

TS_LINE_RE = re.compile(r"^\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*(.*)$")
PAGE_SPLIT_RE = re.compile(r"^---\s*Page\s+(\d+)\s*/\s*(\d+)\s*---\s*$", re.MULTILINE)
TOKEN_RE = re.compile(r"[a-zA-Z][a-zA-Z0-9]{2,}")

STOPWORDS = {
    "the", "and", "for", "that", "this", "with", "from", "are", "was", "were", "have", "has",
    "had", "not", "but", "you", "your", "they", "their", "them", "what", "which", "when",
    "where", "who", "how", "why", "all", "any", "can", "will", "just", "now", "then", "than",
    "into", "onto", "about", "there", "here", "some", "more", "very", "also", "only", "one",
    "two", "three", "let", "say", "said", "going", "want", "know", "think", "see", "look",
    "like", "well", "okay", "right", "yeah", "yes", "good", "thing", "things", "something",
    "because", "actually", "basically", "really", "kind", "sort", "mean", "means", "call",
    "called", "take", "make", "give", "given", "does", "doesn", "don", "didn", "won", "can't",
    "cannot", "could", "would", "should", "may", "might", "must", "such", "each", "every",
    "other", "another", "same", "first", "second", "last", "next", "way", "point", "points",
    "slide", "slides", "page", "chapter", "lecture", "course", "example", "examples", "note",
    "notes", "definition", "theorem", "proposition", "lemma", "proof", "remark", "remarks",
}

# Curated phonetic ASR fixes for Real & Functional Analysis / Quantitative STEM transcripts
ASR_REPLACEMENTS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\b(?:MAT|MAC|MA|math)\s*30515215\b", re.I), "MATH3051/5215"),
    (re.compile(r"\bUpanhu\s+Sharma\b", re.I), "Upanshu Sharma"),
    (re.compile(r"\bLebeg(?:ue)?\b", re.I), "Lebesgue"),
    (re.compile(r"\bSobier\b|\bSoboler\b|\bcircle of spaces\b", re.I), "Sobolev"),
    (re.compile(r"\binframum\b|\binfamum\b|\binfamy\b", re.I), "infimum"),
    (re.compile(r"\bsupremium\b|\bsupremum\b", re.I), "supremum"),
    (re.compile(r"\bBanach[- ]Alaoughy\b|\bBanach[- ]Aladglu\b|\bBanach[- ]Alaoglu\b", re.I), "Banach-Alaoglu"),
    (re.compile(r"\bMahn[- ]?Banach\b|\bHahn[- ]?Banach\b", re.I), "Hahn-Banach"),
    (re.compile(r"\bBanach[- ]?Steinhaus\b", re.I), "Banach-Steinhaus"),
    (re.compile(r"\bLax[- ]?Milgram\b", re.I), "Lax-Milgram"),
    (re.compile(r"\bCea'?s?\s+lemma\b|\bLea\s+lemma\b", re.I), "Cea's lemma"),
    (re.compile(r"\bRayman\s+(?:integr|sum)", re.I), lambda m: "Riemann " + m.group(0).split()[-1]),
    (re.compile(r"\bFrayshay\b|\bFrechet\b", re.I), "Frechet"),
    (re.compile(r"\bGato\b|\bGateaux\b", re.I), "Gateaux"),
    (re.compile(r"\bPoincare\b", re.I), "Poincare"),
    (re.compile(r"\bHolder(?:'s)?\b", re.I), lambda m: "Holder's" if m.group(0).lower().endswith("'s") else "Holder"),
    (re.compile(r"\bArzela[- ]?Ascoli\b", re.I), "Arzela-Ascoli"),
    (re.compile(r"\bLauchy\b|\bCauchys?\b", re.I), "Cauchy"),
    (re.compile(r"\bBoltzano[- ]?Weierstrass\b", re.I), "Bolzano-Weierstrass"),
    (re.compile(r"\bArchimidean\b", re.I), "Archimedean"),
    (re.compile(r"\bNavia\s+Stokes\b", re.I), "Navier-Stokes"),
    (re.compile(r"\b(?:Galarkin|Gillarkin|Galeruin|Galerkins?)\b", re.I), "Galerkin"),
    (re.compile(r"\b(?:cushy|koshi|kushi|cauchy)[- ]+schwart?z\b", re.I), "Cauchy-Schwarz"),
    (re.compile(r"\bintegration\s+(?:by|web)\s+paths\b", re.I), "integration by parts"),
    (re.compile(r"\b91\s+boundary\s+condition\b", re.I), "Neumann boundary condition"),
    (re.compile(r"\bbig\s+derivatives?\b", re.I), lambda m: "weak " + m.group(0).split()[-1]),
    (re.compile(r"\bDiridlet\b|\bDirichlet\b", re.I), "Dirichlet"),
    (re.compile(r"\bNeumann\b|\bNewmann\b", re.I), "Neumann"),
    (re.compile(r"\bRiesz\b|\bReisz\b", re.I), "Riesz"),
    (re.compile(r"\bBaire\b", re.I), "Baire"),
    (re.compile(r"\bBorel\b", re.I), "Borel"),
    (re.compile(r"\bHeaviside\b", re.I), "Heaviside"),
    (re.compile(r"\bMinkowski\b", re.I), "Minkowski"),
    (re.compile(r"\bParseval\b", re.I), "Parseval"),
    (re.compile(r"\bHausdorff\b", re.I), "Hausdorff"),
    (re.compile(r"\bPicard\b", re.I), "Picard"),
    (re.compile(r"\bBeppo\s+Levi\b", re.I), "Beppo Levi"),
    (re.compile(r"\bCaratheodory\b", re.I), "Caratheodory"),
    (re.compile(r"\bFredholm\b", re.I), "Fredholm"),
    (re.compile(r"\bBrouwer\b", re.I), "Brouwer"),
    (re.compile(r"\bKakutani\b", re.I), "Kakutani"),
    (re.compile(r"\bStampacchia\b", re.I), "Stampacchia"),
    (re.compile(r"\brealls\b|\breels\b", re.I), "reals"),
    (re.compile(r"\beplison\b", re.I), "epsilon"),
    (re.compile(r"\bUFX\b"), "u(x)"),
    # Differential Geometry & Topology ASR fixes (MATH3701-safe)
    (re.compile(r"\bgas\s+(curvature|map|curvature's)\b", re.I), lambda m: "Gauss " + m.group(1)),
    (re.compile(r"\bgaus\s+beneath\b", re.I), "Gauss-Bonnet"),
    (re.compile(r"\bgaus\b", re.I), "Gauss"),
    (re.compile(r"\boiler\b", re.I), "Euler"),
    (re.compile(r"\bchristopher(\s+symbols?)\b", re.I), r"Christoffel\1"),
    (re.compile(r"\buniverse\s+function\b", re.I), "inverse function"),
    (re.compile(r"\bfrene\b", re.I), "Frenet"),
    (re.compile(r"\bwine\s+garden\b", re.I), "Weingarten"),
]

# Pure spoken stutters and zero-information comprehension checks (lossless on all math/Q&A/logistics)
STUTTER_WORD_RE = re.compile(
    r"\b(the|a|an|is|are|to|of|in|on|that|this|we|you|I|so|and|if|it's|for|like|what|which)\s+\1\b",
    re.IGNORECASE,
)
VOCAL_FILLER_RE = re.compile(r"(?:^|\s)(?:uh+|um+|erm+)(?:[,.])?(?=\s|$)", re.IGNORECASE)
RHETORICAL_CHECKS_RE = re.compile(
    r"(?:^|(?<=[.?!]\s))(?:"
    r"(?:Is\s+)?[Ee]verybody(?:'s|\s+is)?\s+(?:OK|okay|good|with me|happy|clear|fine|on the same page)(?:\s+(?:with\s+this|so\s+far|about\s+this))?[.?]*"
    r"|[Ss]o\s+far,?\s+so\s+good[.?]*"
    r"|[Ee]verybody\s+(?:agrees|sees\s+this|believes\s+this|understands)(?:\s+with\s+this)?[.?]*"
    r"|[Aa]re\s+we\s+all\s+on\s+the\s+same\s+page[.?]*"
    r"|[Mm]akes\s+sense[.?]*"
    r"|[Aa]ny\s+questions(?:\s+about\s+this)?[.?]*"
    r"|(?:OK|Okay|Right|Yeah|Yes|Alright|Good)[.,?!]+"
    r")(?=\s|$)",
    re.IGNORECASE,
)

NOISY_GLOSSARY_RE = re.compile(
    r"^(?:[A-Z]{4}\s*\d{4}|SHOW\s+Up|OUTLINE|REVISION|Wa\s+first|If\s+\[|©|\d+\s*/\s*\d+|page\s+\d+)",
    re.IGNORECASE,
)


MID_FILLERS_RE = re.compile(
    r"(?:,\s*|\s+)(?:you know|sort of|kind of|I mean|basically|actually)(?=[,.\s?!])",
    re.IGNORECASE,
)


def pre_denoise_text(text: str) -> str:
    """Apply lossless phonetic ASR repair and strip pure stutters/empty filler sentences."""
    out = text
    for pat, repl in ASR_REPLACEMENTS:
        out = pat.sub(repl, out)
    out = VOCAL_FILLER_RE.sub(" ", out)
    out = MID_FILLERS_RE.sub("", out)
    # Run stutter collapse twice to catch triple stutters ("the the the")
    out = STUTTER_WORD_RE.sub(r"\1", out)
    out = STUTTER_WORD_RE.sub(r"\1", out)
    out = RHETORICAL_CHECKS_RE.sub(" ", out)
    out = re.sub(r"\s{2,}", " ", out)
    out = re.sub(r",\s*,+", ",", out)
    out = re.sub(r"\s+([,.;:?!])", r"\1", out)
    return out.strip()


def tokenize_for_tfidf(text: str) -> list[str]:
    return [t.lower() for t in TOKEN_RE.findall(text) if t.lower() not in STOPWORDS]


def load_slide_pages(course_dir: Path, chapters: list[str], slides_extracted: list[str]) -> list[dict[str, Any]]:
    """Parse per-page OCR text from each matched `_extracted/*.txt` file."""
    pages: list[dict[str, Any]] = []
    for ch, rel in zip(chapters, slides_extracted):
        p = course_dir / rel
        if not p.exists():
            continue
        raw = p.read_text(encoding="utf-8", errors="replace")
        matches = list(PAGE_SPLIT_RE.finditer(raw))
        for idx, m in enumerate(matches):
            pno = int(m.group(1))
            start = m.end()
            end = matches[idx + 1].start() if idx + 1 < len(matches) else len(raw)
            body = raw[start:end].strip()
            toks = tokenize_for_tfidf(body)
            pages.append({
                "chapter": ch,
                "page": pno,
                "tokens": Counter(toks),
                "raw_len": len(body),
            })
    return pages


def build_tfidf_index(pages: list[dict[str, Any]]) -> tuple[dict[str, float], list[dict[str, float]]]:
    """Build IDF weights and L2-normalized TF-IDF vectors for slide pages."""
    n_docs = max(len(pages), 1)
    df: Counter[str] = Counter()
    for pg in pages:
        for tok in pg["tokens"]:
            df[tok] += 1
    idf = {tok: math.log((n_docs + 1) / (cnt + 1)) + 1.0 for tok, cnt in df.items()}

    vecs: list[dict[str, float]] = []
    for pg in pages:
        v = {tok: (1.0 + math.log(cnt)) * idf.get(tok, 1.0) for tok, cnt in pg["tokens"].items()}
        norm = math.sqrt(sum(val * val for val in v.values())) or 1.0
        vecs.append({tok: val / norm for tok, val in v.items()})
    return idf, vecs


def match_paragraph_to_slide(
    text: str,
    pages: list[dict[str, Any]],
    idf: dict[str, float],
    page_vecs: list[dict[str, float]],
    prev_idx: int | None,
) -> tuple[int | None, float]:
    """Return best matching slide page index with a gentle monotonic continuity prior."""
    if not pages:
        return None, 0.0
    toks = Counter(tokenize_for_tfidf(text))
    if not toks:
        return None, 0.0
    qvec = {tok: (1.0 + math.log(cnt)) * idf.get(tok, 1.0) for tok, cnt in toks.items() if tok in idf}
    if not qvec:
        return None, 0.0
    qnorm = math.sqrt(sum(v * v for v in qvec.values())) or 1.0
    qvec = {tok: v / qnorm for tok, v in qvec.items()}

    best_idx = None
    best_score = 0.0
    for idx, pvec in enumerate(page_vecs):
        sim = sum(qvec[t] * pvec[t] for t in qvec if t in pvec)
        if sim <= 0.0:
            continue
        # Gentle continuity bonus within [-2, +8] pages of previous anchor
        bonus = 0.0
        if prev_idx is not None:
            delta = idx - prev_idx
            if 0 <= delta <= 6:
                bonus = 0.035
            elif -2 <= delta < 0:
                bonus = 0.015
        total = sim + bonus
        if total > best_score:
            best_score = total
            best_idx = idx

    if best_score < 0.11:
        return None, 0.0
    return best_idx, best_score


def load_course_concepts(course_dir: Path) -> list[dict[str, Any]]:
    """Read optional `concepts/*.md` metadata so packets expose verified concept slugs & headings."""
    cdir = course_dir / "concepts"
    if not cdir.exists():
        return []
    out: list[dict[str, Any]] = []
    for p in sorted(cdir.glob("*.md")):
        txt = p.read_text(encoding="utf-8", errors="replace")
        m = re.match(r"^---\s*\n(.*?)\n---\s*\n(.*)$", txt, re.S)
        if not m:
            continue
        fm, body = m.group(1), m.group(2)
        slug_m = re.search(r'slug:\s*"([^"]+)"', fm)
        title_m = re.search(r'title:\s*"([^"]+)"', fm)
        week_m = re.search(r"week:\s*(\d+)", fm)
        cat_m = re.search(r'category:\s*"([^"]+)"', fm)
        headings = [ln.lstrip("# ").strip() for ln in body.splitlines() if ln.startswith("## ")]
        out.append({
            "slug": slug_m.group(1) if slug_m else p.stem,
            "title": title_m.group(1) if title_m else p.stem,
            "week": int(week_m.group(1)) if week_m else 0,
            "category": cat_m.group(1) if cat_m else "Concept",
            "headings": headings,
            "search_blob": (p.stem + " " + (title_m.group(1) if title_m else "") + " " + body[:500]).lower(),
        })
    return out


def filter_concepts_for_chapters(
    concepts: list[dict[str, Any]],
    chapters: list[str],
    slot: str,
    glossary_by_ch: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Select only the concept guides relevant to this lecture's chapters/week (course-agnostic)."""
    if not concepts:
        return []

    # 1. Build a chapter-token profile from chapter labels, glossary chapter titles, and top clean terms
    ch_tokens: set[str] = set()
    ch_nums: set[int] = set()
    for ch in chapters:
        m = re.search(r"(\d+)", ch)
        if m:
            ch_nums.add(int(m.group(1)))
        if glossary_by_ch and ch in glossary_by_ch:
            ch_data = glossary_by_ch[ch]
            ch_tokens.update(tokenize_for_tfidf(str(ch_data.get("title", ""))))
            for term in ch_data.get("canonical_terms", [])[:25]:
                ch_tokens.update(tokenize_for_tfidf(str(term)))

    wm = re.search(r"W(\d+)", slot or "")
    lec_week = int(wm.group(1)) if wm else None

    scored: list[tuple[float, dict[str, Any]]] = []
    for c in concepts:
        c_blob = c["search_blob"]
        c_tokens = set(tokenize_for_tfidf(c["slug"].replace("-", " ") + " " + c["title"] + " " + c_blob))
        overlap = len(ch_tokens & c_tokens)
        score = float(overlap)
        # Explicit chapter mention in concept text (e.g. "Chapter 5", "Ch 5", "Ch05")
        for cn in ch_nums:
            if re.search(rf"\b(?:chapter|ch\.?)\s*0?{cn}\b", c_blob, re.I):
                score += 6.0
        # Proximity to lecture week if available
        if lec_week is not None and c["week"]:
            dist = abs(c["week"] - lec_week)
            if dist == 0:
                score += 4.5
            elif dist == 1:
                score += 2.0
        if score >= 3.0:
            scored.append((score, c))

    if scored:
        scored.sort(key=lambda pair: (-pair[0], pair[1]["week"], pair[1]["slug"]))
        # Keep top matches (up to 4) within 45% of best score so packets stay tightly scoped
        top_score = scored[0][0]
        picked = [c for sc, c in scored if sc >= max(3.0, top_score * 0.45)][:4]
        return picked

    # Fallback by week number from term_slot (e.g. "W3 Mon")
    if lec_week is not None:
        wk_matched = [c for c in concepts if c["week"] and abs(c["week"] - lec_week) <= 1]
        if wk_matched:
            return wk_matched[:4]
    return concepts[:4]


def is_readable_ocr_snippet(text: str) -> bool:
    """Filter out garbled handwritten OCR fragments that add noise rather than signal."""
    words = re.findall(r"[A-Za-z]{3,}", text)
    if len(words) < 3:
        return False
    alpha = sum(c.isalpha() or c.isspace() for c in text)
    return (alpha / max(len(text), 1)) >= 0.62


def clean_glossary_terms(terms: list[str], limit: int = 24) -> list[str]:
    """Filter OCR boilerplate and return up to `limit` clean canonical terms."""
    out: list[str] = []
    seen: set[str] = set()
    for t in terms:
        s = re.sub(r"\s{2,}", " ", t).strip(" -:;,.")
        if len(s) < 5 or len(s) > 80:
            continue
        if NOISY_GLOSSARY_RE.search(s) or not is_readable_ocr_snippet(s):
            continue
        key = s.lower()
        if key not in seen:
            seen.add(key)
            out.append(s)
        if len(out) >= limit:
            break
    return out


TERSE_PASS1_CHECKLIST = """## Compact Pass 1 Instructions (2-Turn Cap: 1 Read -> 1 Write)
- **Strict Turn Budget:** You have ALREADY received all required context in this single file. Do **NOT** read `pass1_spec.md`, `lecture_order.json`, `canonical_glossary.json`, `slide_highlights.md`, or full PDFs. Write your output directly to the `output_target` path below in one `write_file` call. Do **NOT** run `validate_dossiers.py` inside this subagent.
- **Lossless on Technical Content:** Preserve 100% of definitions, theorem statements, proofs/derivations, live worked examples, counterexamples, intuition/analogies, student Q&A, problem-sheet refs (`Q##`), and lecturer emphasis. Strip pure small talk.
- **Verified Pointer Option:** When the lecturer states a standard theorem/definition verbatim that already lives in an Active Concept Slug below, you may emit `{{CONCEPT:<slug>#Core Formulae & Theorems}}` (hydrated locally from verified LaTeX) and focus output tokens on the lecturer's live proof steps, spoken delta, worked examples, and exam warnings. Never copy garbled OCR verbatim—always repair math into clean KaTeX (`$...$` inline, `$$...$$` display, balanced delimiters).
- **Output Schema (`L<NN>_P<1|2|3>.md`):**
  1. YAML frontmatter: `lecture_id`, `half`, `chapters`, `title`, `source_uuid`, `duration`, `break_timestamp`, `slides_used`, `problem_refs`, `concepts` (use exact canonical slugs + theorem names), `logistics_present`.
  2. `> **Executive Summary:**` (2–3 sentences).
  3. `## [MM:SS] Logistics & Errata` (only if actionable announcements/cutoffs/errata appear in this half).
  4. Sequential `## [MM:SS] <Canonical Topic / Theorem>` sections covering up to the final timestamp of this half, each with:
     - `- **Proof Tier:** [Must-Know Proof] | [Apply Only / Sketch] | [† Non-Examinable]`
     - `- **Slide Highlight:** ★ Highlighted on slide ChXX p.Y` *(if matched)*
     - `- **Concept Slugs:** [slug-1]`
     - `### Core Statement & Mathematics`
     - `### Lecturer Delta` *(worked examples, intuition, Q&A, `[📊 see slide ChXX p.Y / draw ...]`)*
     - `### Required Hypotheses & Mark Traps`
  5. If audio is genuinely unrecoverable, tag `[? verify audio MM:SS — <note>]`; never fabricate math."""


def build_packet(
    lec: dict[str, Any],
    half_label: str,
    raw_lines: list[str],
    slide_pages: list[dict[str, Any]],
    idf: dict[str, float],
    page_vecs: list[dict[str, float]],
    glossary_by_ch: dict[str, Any],
    highlights_by_ch: dict[str, Any],
    matched_concepts: list[dict[str, Any]],
    start_slide_idx: int | None,
) -> tuple[str, dict[str, Any], int | None]:
    """Assemble one self-contained half-lecture packet and return (markdown, stats, last_slide_idx)."""
    chapters = lec["chapters"]
    lid = lec["lecture_id"]
    stem = lec["stem"]
    out_target = f"dossiers/denoised/halves/{stem}_{half_label}.md"

    # Build sets of highlight & diagram pages per chapter for inline badges
    hl_page_set: set[tuple[str, int]] = set()
    diag_page_set: set[tuple[str, int]] = set()
    for ch in chapters:
        ch_hl = highlights_by_ch.get(ch, {})
        for h in ch_hl.get("highlights", []):
            hl_page_set.add((ch, int(h["page"])))
        for d in ch_hl.get("diagram_pages", []):
            diag_page_set.add((ch, int(d["page"])))

    prev_idx = start_slide_idx
    anchored_lines: list[str] = []
    matched_page_nums_by_ch: dict[str, list[int]] = {}
    anchor_hits = 0
    raw_chars = 0
    clean_chars = 0
    first_ts = ""
    last_ts = ""

    for ln in raw_lines:
        stripped = ln.strip()
        if not stripped:
            continue
        m = TS_LINE_RE.match(stripped)
        if not m:
            continue
        ts, body = m.group(1), m.group(2)
        if not first_ts:
            first_ts = ts
        last_ts = ts
        raw_chars += len(body)
        cleaned = pre_denoise_text(body)
        if not cleaned:
            continue
        clean_chars += len(cleaned)

        pidx, score = match_paragraph_to_slide(cleaned, slide_pages, idf, page_vecs, prev_idx)
        anchor_tag = ""
        if pidx is not None:
            prev_idx = pidx
            pg = slide_pages[pidx]
            ch, pno = pg["chapter"], pg["page"]
            matched_page_nums_by_ch.setdefault(ch, []).append(pno)
            badges = ""
            if (ch, pno) in hl_page_set:
                badges += "★"
            if (ch, pno) in diag_page_set:
                badges += "📊"
            badge_str = f" {badges}" if badges else ""
            anchor_tag = f" [SLIDE {ch} p.{pno}{badge_str}]"
            anchor_hits += 1

        anchored_lines.append(f"[{ts}]{anchor_tag} {cleaned}")

    # Compute slide window summary
    window_parts = []
    for ch in chapters:
        pnos = matched_page_nums_by_ch.get(ch, [])
        if pnos:
            window_parts.append(f"{ch} pp.{min(pnos)}-{max(pnos)}")
        else:
            window_parts.append(f"{ch} (unanchored)")
    slide_window = ", ".join(window_parts)

    # Slice glossary terms per active chapter
    glossary_lines = []
    for ch in chapters:
        ch_data = glossary_by_ch.get(ch, {})
        terms = clean_glossary_terms(ch_data.get("canonical_terms", []), limit=28)
        if terms:
            glossary_lines.append(f"- **{ch} ({ch_data.get('title', ch)}):** " + "; ".join(terms))

    # Slice concept references
    concept_lines = []
    for c in matched_concepts:
        concept_lines.append(f"- `{c['slug']}` — **{c['title']}** (W{c['week']}, {c['category']})")

    # Slice slide highlights & diagram pages to this half's slide window (with +/- 3 page margin)
    hl_lines = []
    diag_lines = []
    for ch in chapters:
        ch_hl = highlights_by_ch.get(ch, {})
        pnos = matched_page_nums_by_ch.get(ch, [])
        lo = min(pnos) - 3 if pnos else 1
        hi = max(pnos) + 3 if pnos else 999

        scoped_hls = [
            h for h in ch_hl.get("highlights", [])
            if lo <= int(h["page"]) <= hi and is_readable_ocr_snippet(h["text"])
        ]
        if not scoped_hls:
            scoped_hls = [h for h in ch_hl.get("highlights", []) if is_readable_ocr_snippet(h["text"])][:5]
        for h in scoped_hls[:8]:
            snip = h["text"]
            if len(snip) > 150:
                snip = snip[:149].rsplit(" ", 1)[0] + "…"
            hl_lines.append(f"- **{ch} p.{h['page']}:** {snip}")

        scoped_diags = [int(d["page"]) for d in ch_hl.get("diagram_pages", []) if lo <= int(d["page"]) <= hi]
        if scoped_diags:
            diag_lines.append(f"- **{ch}:** " + ", ".join(f"p.{p}" for p in sorted(set(scoped_diags))))

    packet_sections = [
        f"# Pass 1 Zero-Exploration Packet — {lid} ({half_label})",
        "",
        "```json",
        json.dumps(
            {
                "lecture_id": lid,
                "half": half_label,
                "stem": stem,
                "output_target": out_target,
                "source_uuid": lec["source_uuid"],
                "term_slot": lec.get("term_slot", ""),
                "chapters": chapters,
                "duration": lec["duration"],
                "break_timestamp": lec["break_timestamp"],
                "half_timestamp_range": f"{first_ts} -> {last_ts}",
                "slide_window": slide_window,
                "slides_pdf": lec.get("slides_pdf", []),
            },
            indent=2,
            ensure_ascii=False,
        ),
        "```",
        "",
        TERSE_PASS1_CHECKLIST,
        "",
        "## Scoped Reference Context",
        "",
        "### Active Concept Slugs (for `concepts` & `{{CONCEPT:slug#...}}` pointers)",
        *(concept_lines or ["- *(none matched)*"]),
        "",
        "### Active Canonical Glossary Terms (Chapter Slice)",
        *(glossary_lines or ["- *(none)*"]),
        "",
        "### Active Slide Callouts (`★`) — OCR Snippets (Repair Math Visually/Conceptually)",
        *(hl_lines or ["- *(none in this half)*"]),
        "",
        "### Active Diagram Pages (`📊`) in Window",
        *(diag_lines or ["- *(none in this half)*"]),
        "",
        f"## Pre-Cleaned & Slide-Anchored Transcript ({half_label}: {first_ts} – {last_ts})",
        "",
        "\n\n".join(anchored_lines),
        "",
    ]

    md = "\n".join(packet_sections)
    byte_len = len(md.encode("utf-8"))
    reduction_pct = round((1.0 - (clean_chars / max(raw_chars, 1))) * 100.0, 1)
    stats = {
        "packet": f"{lid}_{half_label}.in.md",
        "lecture_id": lid,
        "half": half_label,
        "output_target": out_target,
        "bytes": byte_len,
        "under_single_read_limit": byte_len < READ_FILE_BYTE_LIMIT,
        "raw_transcript_chars": raw_chars,
        "cleaned_transcript_chars": clean_chars,
        "transcript_reduction_pct": reduction_pct,
        "paragraphs": len(anchored_lines),
        "slide_anchors": anchor_hits,
        "slide_window": slide_window,
        "timestamp_range": f"{first_ts} -> {last_ts}",
    }
    return md, stats, prev_idx


def main() -> int:
    parser = argparse.ArgumentParser(description="Stage 0D: Build zero-exploration Pass 1 half-lecture packets.")
    add_course_cli_args(parser)
    args = parser.parse_args()

    paths = resolve_course_paths(args.course, args.courses_dir, args.course_dir)
    order_path = paths.dossiers_dir / "lecture_order.json"
    if not order_path.exists():
        print(f"ERROR: Missing {order_path}. Lock M1 lecture chronology first.", file=sys.stderr)
        return 1

    order_data = json.loads(order_path.read_text(encoding="utf-8"))
    lectures = order_data.get("lectures", [])
    if not lectures:
        print("ERROR: No lectures found in lecture_order.json.", file=sys.stderr)
        return 1

    glossary_by_ch: dict[str, Any] = {}
    glossary_path = paths.dossiers_dir / "canonical_glossary.json"
    if glossary_path.exists():
        glossary_by_ch = json.loads(glossary_path.read_text(encoding="utf-8")).get("chapters", {})

    highlights_by_ch: dict[str, Any] = {}
    hl_path = paths.dossiers_dir / "slide_highlights.json"
    if hl_path.exists():
        for ch_obj in json.loads(hl_path.read_text(encoding="utf-8")).get("chapters", []):
            highlights_by_ch[ch_obj["chapter"]] = ch_obj

    concepts = load_course_concepts(paths.course_dir)
    packets_dir = paths.dossiers_dir / "packets"
    packets_dir.mkdir(parents=True, exist_ok=True)

    # Clean stale packets before writing (in case a lecture changes between 2 and 3 parts)
    for old_pkt in packets_dir.glob("L*_P*.in.md"):
        old_pkt.unlink()

    manifest_entries: list[dict[str, Any]] = []
    lecture_part_map: dict[str, list[str]] = {}
    total_raw_chars = 0
    total_clean_chars = 0
    total_packet_bytes = 0
    max_packet_bytes = 0
    over_limit: list[str] = []
    safe_target_bytes = 45000

    for lec in lectures:
        if lec.get("status") in ("empty_recording_skipped", "skipped") or not lec.get("clean_transcript"):
            print(f"[Stage 0D] Skipping {lec.get('lecture_id', '?')} ({lec.get('status', 'no transcript')})")
            continue
        clean_path = paths.course_dir / lec["clean_transcript"]
        if not clean_path.exists():
            print(f"ERROR: Missing clean transcript {clean_path}", file=sys.stderr)
            return 1
        all_lines = clean_path.read_text(encoding="utf-8", errors="replace").splitlines()
        body_start = 0
        if all_lines and all_lines[0].strip() == "---":
            for i in range(1, len(all_lines)):
                if all_lines[i].strip() == "---":
                    body_start = i + 1
                    break

        body_lines = [ln for ln in all_lines[body_start:] if ln.strip()]
        slide_pages = load_slide_pages(paths.course_dir, lec["chapters"], lec.get("slides_extracted", []))
        idf, page_vecs = build_tfidf_index(slide_pages)
        matched_concepts = filter_concepts_for_chapters(
            concepts, lec["chapters"], lec.get("term_slot", ""), glossary_by_ch
        )

        # Try balanced 2-part split first; if either packet exceeds safe_target_bytes, split evenly into 3 parts
        def build_chunks(num_parts: int) -> list[tuple[str, dict[str, Any]]]:
            if num_parts == 2:
                # Use break split only if reasonably balanced (within 40%-60% of body lines)
                raw_split_body = max(1, int(lec["split_line"]) - 1 - body_start)
                # Map original line index to non-empty body_lines index
                non_empty_before = sum(1 for ln in all_lines[body_start : int(lec["split_line"]) - 1] if ln.strip())
                ratio = non_empty_before / max(len(body_lines), 1)
                mid = non_empty_before if 0.42 <= ratio <= 0.58 else len(body_lines) // 2
                chunks = [("P1", body_lines[:mid]), ("P2", body_lines[mid:])]
            else:
                step = math.ceil(len(body_lines) / num_parts)
                chunks = [
                    (f"P{idx + 1}", body_lines[idx * step : (idx + 1) * step])
                    for idx in range(num_parts)
                ]
            built: list[tuple[str, dict[str, Any]]] = []
            prev_slide: int | None = None
            for label, chunk_lines in chunks:
                md_t, st_d, prev_slide = build_packet(
                    lec, label, chunk_lines, slide_pages, idf, page_vecs, glossary_by_ch, highlights_by_ch, matched_concepts, prev_slide
                )
                built.append((md_t, st_d))
            return built

        built_parts = build_chunks(2)
        if any(st["bytes"] > safe_target_bytes for _, st in built_parts):
            built_parts = build_chunks(3)

        lecture_part_map[lec["lecture_id"]] = [st["packet"] for _, st in built_parts]
        for md_text, st in built_parts:
            out_file = packets_dir / st["packet"]
            out_file.write_text(md_text, encoding="utf-8", newline="\n")
            manifest_entries.append(st)
            total_raw_chars += st["raw_transcript_chars"]
            total_clean_chars += st["cleaned_transcript_chars"]
            total_packet_bytes += st["bytes"]
            if st["bytes"] > max_packet_bytes:
                max_packet_bytes = st["bytes"]
            if not st["under_single_read_limit"]:
                over_limit.append(f"{st['packet']} ({st['bytes']} B)")

    manifest = {
        "course": paths.course_code,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "lecture_count": len(lectures),
        "packet_count": len(manifest_entries),
        "lecture_parts": lecture_part_map,
        "read_file_byte_limit": READ_FILE_BYTE_LIMIT,
        "max_packet_bytes": max_packet_bytes,
        "all_under_single_read_limit": len(over_limit) == 0,
        "over_limit_packets": over_limit,
        "total_raw_transcript_chars": total_raw_chars,
        "total_cleaned_transcript_chars": total_clean_chars,
        "overall_transcript_reduction_pct": round((1.0 - (total_clean_chars / max(total_raw_chars, 1))) * 100.0, 1),
        "total_packet_bytes": total_packet_bytes,
        "packets": manifest_entries,
    }
    manifest_path = packets_dir / "_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")

    print(
        f"[Stage 0D] Built {len(manifest_entries)} packets for {paths.course_code} in {packets_dir}\n"
        f"  Transcript pre-denoise: {total_raw_chars:,} -> {total_clean_chars:,} chars (-{manifest['overall_transcript_reduction_pct']}%)\n"
        f"  Total packet volume: {total_packet_bytes/1024:.1f} KB | Max packet: {max_packet_bytes:,} B "
        f"(single-read limit {READ_FILE_BYTE_LIMIT:,} B) | Over-limit: {len(over_limit)}"
    )
    if over_limit:
        print("  WARNING over-limit packets:", ", ".join(over_limit))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
