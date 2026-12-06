#!/usr/bin/env python3
"""
Stage 0A: Deterministic STEM lecture transcript cleaner, break detector,
dual unit/chapter matcher, and chronological index proposer.

Reads raw transcripts from `transcripts/` (`.txt`, `.vtt`, `.srt`, `.json`; read-only),
writes reflowed transcripts to `transcripts_clean/*.md`, and generates
`transcripts_clean/_index.md` for human review.
"""

from __future__ import annotations

import argparse
import html
import json
import math
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

# Ensure UTF-8 stdout on Windows consoles
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from _course_paths import (  # noqa: E402
    CoursePaths,
    add_course_cli_args,
    extract_pdf_text_pages,
    extract_unit_title,
    find_existing_pdfs,
    format_relative_to,
    parse_unit_id,
    resolve_course_paths,
)

TRANSCRIPT_EXTS = (".txt", ".vtt", ".srt", ".json")

TS_RE = re.compile(r"^\s*\[(\d{1,2}):(\d{2})(?::(\d{2}))?\]\s*(.*)$")
BARE_TS_RE = re.compile(r"^\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s+(.*)$")
ARROW_TIMING_RE = re.compile(
    r"^\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)"
)

# Safe hesitation patterns ONLY (never bare "you know", "er", "ah", "so", "like")
FILLER_WORD_RE = re.compile(
    r"(?:^|(?<=[\s,.;:!?(\[]))\b(?:um+|uh+|erm+)\b[,.]?(?=\s|$|[,.;:!?)\]])",
    re.IGNORECASE,
)
COMMA_YOU_KNOW_RE = re.compile(r",\s*you\s+know\s*,", re.IGNORECASE)

NUMBER_WORDS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14,
    "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18,
    "nineteen": 19, "twenty": 20, "twenty-one": 21, "twenty one": 21,
    "twenty-two": 22, "twenty two": 22, "twenty-three": 23, "twenty three": 23,
    "twenty-four": 24, "twenty four": 24, "twenty-five": 25, "twenty five": 25,
    "twenty-six": 26, "twenty six": 26, "twenty-seven": 27, "twenty seven": 27,
    "twenty-eight": 28, "twenty eight": 28, "twenty-nine": 29, "twenty nine": 29,
    "thirty": 30, "thirty-one": 31, "thirty one": 31, "thirty-two": 32, "thirty two": 32,
}
NUM_WORD_PAT = "|".join(sorted(NUMBER_WORDS.keys(), key=len, reverse=True))
UNIT_MENTION_RE = re.compile(
    rf"\b(chapter|ch\.?|week|wk\.?|lecture|lec\.?|module|mod\.?|unit|topic|section|sec\.?)\s+(\d{{1,2}}|{NUM_WORD_PAT})\b",
    re.IGNORECASE,
)

PROBLEM_REF_RE = re.compile(
    r"\b(?:question|problem|q\.?)\s+(\d{1,3})(?:\s*\(?([a-f])\)?)?(?=\b|[\s,.;:!?])",
    re.IGNORECASE,
)

WEEK_MENTION_RE = re.compile(r"\bweek\s+(\d{1,2})\b", re.IGNORECASE)

PREFIX_ORDER = {
    "Ch": 0,
    "Wk": 1,
    "Lec": 2,
    "Mod": 3,
    "Unit": 4,
    "U": 5,
}

STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "into", "about", "some",
    "part", "slides", "slide", "chapter", "lecture", "notes", "higher", "course",
    "week", "module", "unit", "section", "page", "university", "term", "semester",
    "function", "functions", "theorem", "lemma", "definition", "example", "examples",
    "exercise", "exercises", "proof", "answer", "remark", "properties", "applications",
    "related", "sketching", "computing", "variables", "variable", "connections",
    "using", "more", "continued", "summary", "topics", "recall", "suppose",
    "hence", "thus", "where", "when", "then", "also", "have", "will", "which",
    "there", "their", "these", "those", "other", "such", "each", "both", "very",
    "just", "only", "here", "what", "over", "under", "between", "through",
    "given", "since", "because", "therefore", "show", "find", "note", "write",
    "defined", "called", "satisfies", "implies", "following", "all", "any", "not",
    "can", "may", "are", "was", "were", "has", "had", "does", "did", "its", "our",
    "you", "your", "they", "them", "been", "being", "than", "but", "out",
    "one", "two", "three", "four", "first", "second", "case", "form", "point",
    "points", "value", "values", "non",
}


def fmt_ts(sec: int) -> str:
    """Format seconds as MM:SS (<1h) or H:MM:SS (>=1h)."""
    sec = max(0, int(sec))
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    if h > 0:
        return f"{h}:{m:02d}:{s:02d}"
    return f"{m:02d}:{s:02d}"


def fmt_hms(sec: int) -> str:
    sec = max(0, int(sec))
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{s:02d}"


def clean_filler(text: str) -> str:
    """Strip only unambiguous filler tokens without damaging technical prose."""
    out = COMMA_YOU_KNOW_RE.sub(", ", text)
    out = FILLER_WORD_RE.sub(" ", out)
    # Clean spacing and duplicate commas left behind by filler removal
    out = re.sub(r"\s+([,.;:!?])", r"\1", out)
    out = re.sub(r",\s*,+", ",", out)
    out = re.sub(r"^[,;\s]+", "", out)
    out = re.sub(r"\s{2,}", " ", out).strip()
    return out


def list_transcript_files(directory: Path) -> list[Path]:
    """Return sorted supported transcript files in `directory`, ignoring `_`-prefixed files."""
    if not directory.exists():
        return []
    return sorted(
        p for p in directory.iterdir()
        if p.is_file() and not p.name.startswith("_") and p.suffix.lower() in TRANSCRIPT_EXTS
    )


def _parse_ts_seconds(ts_str: str) -> int:
    """Parse `HH:MM:SS(.mmm|,mmm)` or `MM:SS(.mmm|,mmm)` or numeric seconds to int seconds."""
    cleaned = ts_str.strip().replace(",", ".")
    if re.fullmatch(r"\d+(?:\.\d+)?", cleaned):
        return max(0, int(float(cleaned)))
    parts = cleaned.split(":")
    if len(parts) == 3:
        h = int(parts[0])
        m = int(parts[1])
        s = int(float(parts[2]))
        return h * 3600 + m * 60 + s
    if len(parts) == 2:
        m = int(parts[0])
        s = int(float(parts[1]))
        return m * 60 + s
    return 0


def _strip_caption_tags(text: str) -> str:
    """Strip WebVTT/SRT speaker & formatting tags (`<v ...>`, `<c>`, `<i>`, inline timestamps)."""
    out = re.sub(r"</?(?:v|c|i|b|u|lang|ruby|rt)(?:\.[^>\s]*)?(?:\s+[^>]*)?>", " ", text, flags=re.IGNORECASE)
    out = re.sub(r"<\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?>", " ", out)
    out = re.sub(r"<[^>]+>", " ", out)
    out = html.unescape(out)
    return re.sub(r"\s+", " ", out).strip()


def _dedup_rolling_cues(raw_cues: list[tuple[int, str]]) -> list[tuple[int, str]]:
    """Collapse rolling / overlapping live captions from VTT/SRT streams without dropping words."""
    deduped: list[tuple[int, str]] = []
    last_full_clean = ""
    last_sec = -999

    for sec, raw_txt in raw_cues:
        clean = _strip_caption_tags(raw_txt)
        if not clean:
            continue

        if last_full_clean and 0 <= (sec - last_sec) <= 15:
            low_clean = clean.lower()
            low_last = last_full_clean.lower()

            # 1. Exact duplicate or subset of previous caption
            if low_clean == low_last or low_last.startswith(low_clean):
                last_sec = sec
                continue

            # 2. Cumulative prefix extension (previous line + new words appended)
            if len(last_full_clean) >= 6 and low_clean.startswith(low_last):
                next_char_idx = len(last_full_clean)
                if next_char_idx >= len(clean) or not (clean[next_char_idx - 1].isalnum() and clean[next_char_idx].isalnum()):
                    suffix = clean[next_char_idx:].lstrip(" ,.;:-")
                    last_full_clean = clean
                    last_sec = sec
                    if suffix:
                        deduped.append((sec, suffix))
                    continue

            # 3. Word-level rolling suffix/prefix overlap
            prev_words = last_full_clean.split()
            cur_words = clean.split()
            max_k = min(len(prev_words), len(cur_words))
            matched_k = 0
            for k in range(max_k, 1, -1):
                prev_tail = [w.lower().strip(".,;:?!") for w in prev_words[-k:]]
                cur_head = [w.lower().strip(".,;:?!") for w in cur_words[:k]]
                if prev_tail == cur_head:
                    phrase_len = sum(len(w) for w in cur_head) + max(0, k - 1)
                    if k >= 3 or phrase_len >= 10:
                        matched_k = k
                        break

            if matched_k > 0:
                last_full_clean = clean
                last_sec = sec
                rem_words = cur_words[matched_k:]
                if rem_words:
                    deduped.append((sec, " ".join(rem_words)))
                continue

        deduped.append((sec, clean))
        last_full_clean = clean
        last_sec = sec

    return deduped


def _parse_bracketed_txt_lines(lines: list[str]) -> list[tuple[int, str]]:
    cues: list[tuple[int, str]] = []
    for raw_line in lines:
        line = raw_line.strip()
        if not line:
            continue
        m = TS_RE.match(line)
        if m:
            g1, g2, g3, body = m.groups()
            if g3 is not None:
                sec = int(g1) * 3600 + int(g2) * 60 + int(g3)
            else:
                sec = int(g1) * 60 + int(g2)
            cues.append((sec, body.strip()))
        elif cues:
            prev_sec, prev_txt = cues[-1]
            cues[-1] = (prev_sec, (prev_txt + " " + line).strip())
    return cues


def _parse_vtt_or_srt_lines(lines: list[str], is_vtt: bool) -> list[tuple[int, str]]:
    """Parse WebVTT or SubRip (.srt) cue lines and deduplicate rolling captions."""
    raw_cues: list[tuple[int, str]] = []
    n = len(lines)
    i = 0

    if is_vtt:
        # Skip initial WEBVTT header block
        while i < n and lines[i].strip() != "":
            i += 1

    cur_sec: int | None = None
    cur_parts: list[str] = []

    def flush_cue() -> None:
        nonlocal cur_sec, cur_parts
        if cur_sec is not None and cur_parts:
            raw_cues.append((cur_sec, " ".join(cur_parts)))
        cur_sec = None
        cur_parts = []

    while i < n:
        stripped = lines[i].strip()
        if not stripped:
            flush_cue()
            i += 1
            continue

        if is_vtt and re.match(r"^(?:NOTE|STYLE|REGION)\b", stripped):
            flush_cue()
            i += 1
            while i < n and lines[i].strip() != "":
                i += 1
            continue

        m_arrow = ARROW_TIMING_RE.match(stripped)
        if m_arrow:
            flush_cue()
            cur_sec = _parse_ts_seconds(m_arrow.group(1))
            i += 1
            continue

        # Skip pure cue sequence numbers (SRT index or numeric VTT cue ID) before a timing line
        if cur_sec is None:
            if (i + 1 < n and ARROW_TIMING_RE.match(lines[i + 1].strip())) or stripped.isdigit():
                i += 1
                continue

        if cur_sec is not None:
            cur_parts.append(stripped)
        i += 1

    flush_cue()
    return _dedup_rolling_cues(raw_cues)


def _parse_json_transcript(text: str) -> list[tuple[int, str]]:
    """Parse Whisper (`segments`) or cue-list JSON transcripts."""
    try:
        data = json.loads(text)
    except Exception:
        return []

    raw_items: list[Any] = []
    if isinstance(data, list):
        raw_items = data
    elif isinstance(data, dict):
        for key in ("segments", "cues", "utterances", "results"):
            if isinstance(data.get(key), list):
                raw_items = data[key]
                break

    cues: list[tuple[int, str]] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        txt = ""
        for k in ("text", "transcript", "content", "value"):
            val = item.get(k)
            if isinstance(val, str) and val.strip():
                txt = _strip_caption_tags(val)
                break
        if not txt:
            continue

        sec: int | None = None
        if item.get("start_ms") is not None:
            try:
                sec = max(0, int(float(item["start_ms"]) / 1000.0))
            except (TypeError, ValueError):
                sec = None
        if sec is None:
            for k in ("start", "startTime", "offset", "timestamp"):
                val = item.get(k)
                if val is None:
                    continue
                if isinstance(val, (int, float)):
                    sec = max(0, int(val))
                    break
                if isinstance(val, str) and val.strip():
                    sec = _parse_ts_seconds(val)
                    break
        if sec is None:
            sec = cues[-1][0] if cues else 0
        cues.append((sec, txt))
    return cues


def _parse_prose_txt(text: str) -> list[tuple[int, str]]:
    """Chunk un-timestamped plain text into readable synthetic-timestamped blocks."""
    raw_paras = [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\r?\n\s*\r?\n", text) if p.strip()]
    if not raw_paras:
        return []

    chunks: list[str] = []
    for para in raw_paras:
        words = para.split()
        if len(words) <= 180:
            chunks.append(para)
            continue
        sentences = re.split(r"(?<=[.?!])\s+", para)
        cur: list[str] = []
        cur_words = 0
        for sent in sentences:
            sw = len(sent.split())
            if cur and cur_words + sw > 150:
                chunks.append(" ".join(cur))
                cur = [sent]
                cur_words = sw
            else:
                cur.append(sent)
                cur_words += sw
        if cur:
            chunks.append(" ".join(cur))

    cues: list[tuple[int, str]] = []
    cum_sec = 0
    for idx, chunk in enumerate(chunks):
        cues.append((cum_sec, chunk))
        word_count = len(chunk.split())
        cum_sec += max(10, round(word_count * 0.4)) if idx < len(chunks) - 1 else 0
    return cues


def parse_raw_transcript(path: Path) -> list[tuple[int, str]]:
    """Parse `.txt`, `.vtt`, `.srt`, or `.json` transcripts into `(seconds, text)` cues."""
    text = path.read_text(encoding="utf-8", errors="replace").lstrip("\ufeff")
    ext = path.suffix.lower()

    if ext == ".vtt":
        return _parse_vtt_or_srt_lines(text.splitlines(), is_vtt=True)
    if ext == ".srt":
        return _parse_vtt_or_srt_lines(text.splitlines(), is_vtt=False)
    if ext == ".json":
        return _parse_json_transcript(text)

    # `.txt` dispatch: preserve exact bracketed parser behavior when `[MM:SS]` cues exist
    lines = text.splitlines()
    bracket_hits = sum(1 for ln in lines if TS_RE.match(ln))
    if bracket_hits >= 1:
        return _parse_bracketed_txt_lines(lines)

    arrow_hits = sum(1 for ln in lines if ARROW_TIMING_RE.match(ln))
    if arrow_hits >= 2:
        is_vtt = bool(lines and lines[0].strip().upper().startswith("WEBVTT"))
        return _parse_vtt_or_srt_lines(lines, is_vtt=is_vtt)

    bare_hits = sum(1 for ln in lines if BARE_TS_RE.match(ln))
    if bare_hits >= 2:
        bare_cues: list[tuple[int, str]] = []
        for raw_line in lines:
            line = raw_line.strip()
            if not line:
                continue
            m = BARE_TS_RE.match(line)
            if m:
                bare_cues.append((_parse_ts_seconds(m.group(1)), m.group(2).strip()))
            elif bare_cues:
                prev_sec, prev_txt = bare_cues[-1]
                bare_cues[-1] = (prev_sec, (prev_txt + " " + line).strip())
        if bare_cues:
            return bare_cues

    return _parse_prose_txt(text)


def reflow_cues(
    cues: list[tuple[int, str]],
    window_sec: int = 75,
    para_gap_sec: int = 20,
    break_gap_sec: int = 120,
) -> dict[str, Any]:
    """Reflow cues into sentence-boundary paragraphs and detect mid-lecture break."""
    if not cues:
        return {
            "body": "",
            "duration_sec": 0,
            "break_sec": None,
            "break_gap": None,
            "midpoint_sec": 0,
            "paragraph_count": 0,
        }

    duration_sec = cues[-1][0]
    midpoint_sec = duration_sec // 2

    # Identify the primary mid-lecture break:
    # 1) Largest silence >= break_gap_sec in [32%, 68%] of duration
    break_idx: int | None = None
    break_source = "midpoint"
    best_gap = 0
    for i in range(1, len(cues)):
        gap = cues[i][0] - cues[i - 1][0]
        pos_ratio = cues[i - 1][0] / max(duration_sec, 1)
        if gap >= break_gap_sec and 0.32 <= pos_ratio <= 0.68:
            if gap > best_gap:
                best_gap = gap
                break_idx = i
                break_source = "silence"

    # 2) Fallback: detect explicit spoken break cue in [35%, 65%] when podium Q&A prevents silence
    if break_idx is None and duration_sec >= 4200:
        break_start_re = re.compile(
            r"\b(?:(?:go|get|head) into (?:our|the|a) break|take a(?: short| quick| little)? break|have a(?: short| quick| little)? break|break now|time for a break)\b",
            re.IGNORECASE,
        )
        resume_re = re.compile(
            r"\b(?:let's (?:return|resume|continue|get back|start again)|welcome back|back from (?:the )?break)\b",
            re.IGNORECASE,
        )
        announced_idx: int | None = None
        for i, (sec, txt) in enumerate(cues):
            pos_ratio = sec / max(duration_sec, 1)
            if 0.35 <= pos_ratio <= 0.65 and break_start_re.search(txt):
                announced_idx = i
                break
        if announced_idx is not None:
            ann_sec = cues[announced_idx][0]
            # Look for resume cue 3 to 16 minutes later
            for j in range(announced_idx + 1, len(cues)):
                dt = cues[j][0] - ann_sec
                if dt > 960:
                    break
                if dt >= 180 and resume_re.search(cues[j][1]):
                    break_idx = j
                    best_gap = dt
                    break_source = "spoken"
                    break
            if break_idx is None:
                break_idx = min(announced_idx + 1, len(cues) - 1)
                best_gap = 0
                break_source = "spoken"

    blocks: list[str] = []
    cur_start = cues[0][0]
    cur_parts: list[str] = []
    break_sec: int | None = None

    def flush() -> None:
        nonlocal cur_parts
        if not cur_parts:
            return
        joined = " ".join(p for p in cur_parts if p).strip()
        joined = re.sub(r"\s{2,}", " ", joined)
        if joined:
            blocks.append(f"[{fmt_ts(cur_start)}] {joined}")
        cur_parts = []

    for i, (sec, raw_txt) in enumerate(cues):
        txt = clean_filler(raw_txt)
        if i > 0:
            gap = sec - cues[i - 1][0]
            if break_idx is not None and i == break_idx:
                flush()
                gm, gs = divmod(best_gap if break_source == "spoken" else gap, 60)
                if break_source == "spoken":
                    blocks.append(f"\n--- [Mid-Lecture Break (spoken break/resume at {fmt_ts(sec)})] ---\n")
                else:
                    blocks.append(f"\n--- [Mid-Lecture Break ({gm}m {gs:02d}s silence at {fmt_ts(cues[i-1][0])} -> {fmt_ts(sec)})] ---\n")
                break_sec = sec
                cur_start = sec
            elif gap >= para_gap_sec and cur_parts:
                flush()
                cur_start = sec

        if not cur_parts:
            cur_start = sec
        if txt:
            cur_parts.append(txt)

        elapsed = sec - cur_start
        ends_sentence = bool(txt) and txt[-1] in ".?!"
        if (elapsed >= window_sec and ends_sentence) or elapsed >= (window_sec + 25):
            flush()

    flush()

    return {
        "body": "\n\n".join(blocks).replace("\n\n\n---", "\n\n---").replace("---\n\n\n", "---\n\n"),
        "duration_sec": duration_sec,
        "break_sec": break_sec,
        "break_gap": best_gap if break_idx is not None else None,
        "midpoint_sec": midpoint_sec,
        "paragraph_count": sum(1 for b in blocks if b.startswith("[")),
    }


def tokenize(text: str, extra_stopwords: set[str] | None = None) -> list[str]:
    words = re.findall(r"[a-zA-Z]{3,}", text.lower())
    blocked = STOPWORDS | extra_stopwords if extra_stopwords else STOPWORDS
    return [w for w in words if w not in blocked]


def _spoken_word_to_prefix(word: str) -> str:
    w = word.lower().rstrip(".")
    if w in ("ch", "chapter"):
        return "Ch"
    if w in ("wk", "week"):
        return "Wk"
    if w in ("lec", "lecture"):
        return "Lec"
    if w in ("mod", "module"):
        return "Mod"
    return "Unit"


def load_slide_catalog(paths: CoursePaths, extra_stopwords: set[str] | None = None) -> list[dict[str, Any]]:
    """Build slide unit metadata + TF-IDF keyword profiles from `course_content.json` or `slides/*.pdf`."""
    catalog: list[dict[str, Any]] = []
    items: list[dict[str, Any]] = []
    if paths.course_content_json.exists():
        try:
            data = json.loads(paths.course_content_json.read_text(encoding="utf-8"))
            items = [it for it in data.get("items", []) if it.get("category") == "slides"]
        except Exception:
            items = []

    if not items:
        for pdf in find_existing_pdfs(paths.slides_dir):
            items.append({
                "originalName": pdf.name,
                "relativePath": format_relative_to(pdf, paths.course_dir),
                "extractedPath": None,
            })

    seen_codes: set[str] = set()
    for idx, it in enumerate(items, 1):
        orig = it.get("originalName", "")
        if not orig:
            continue
        unit_prefix, ch_num, ch_code, title_clean = parse_unit_id(orig, fallback_index=idx)
        if ch_code in seen_codes:
            ch_code = f"{ch_code}_{idx}"
        seen_codes.add(ch_code)

        ext_rel = it.get("extractedPath")
        ext_text = ""
        if ext_rel:
            ext_file = paths.course_dir / ext_rel
            if ext_file.exists():
                ext_text = ext_file.read_text(encoding="utf-8", errors="replace")

        if not ext_text:
            rel_path = it.get("relativePath")
            pdf_file = (paths.course_dir / rel_path) if rel_path else (paths.slides_dir / orig)
            if not pdf_file.exists():
                pdf_file = paths.slides_dir / orig
            if pdf_file.exists():
                ext_text = extract_pdf_text_pages(pdf_file)

        page1_text = ext_text.split("--- Page 2")[0] if ext_text else ""
        title = extract_unit_title(page1_text, orig) or title_clean or ch_code

        # Build term counter (title weighted 8x, extracted slide body 1x)
        title_tokens = tokenize(title + " " + title_clean, extra_stopwords)
        body_tokens = tokenize(ext_text, extra_stopwords)
        tf = Counter(body_tokens)
        for tok in title_tokens:
            tf[tok] += 8

        # Collect distinctive bigrams from title
        title_words_raw = re.findall(r"[a-zA-Z]{2,}", (title + " " + title_clean).lower())
        blocked = STOPWORDS | extra_stopwords if extra_stopwords else STOPWORDS
        bigrams = [
            f"{title_words_raw[i]} {title_words_raw[i+1]}"
            for i in range(len(title_words_raw) - 1)
            if title_words_raw[i] not in blocked or title_words_raw[i + 1] not in blocked
        ]

        catalog.append({
            "unit_prefix": unit_prefix,
            "ch_num": ch_num,
            "ch_code": ch_code,
            "title": title,
            "original_name": orig,
            "pdf_path": it.get("relativePath"),
            "extracted_path": ext_rel,
            "tf": tf,
            "title_tokens": set(title_tokens),
            "bigrams": set(bigrams),
        })

    prefixes = {c["unit_prefix"] for c in catalog}
    single_prefix = len(prefixes) <= 1
    if single_prefix:
        catalog.sort(key=lambda x: (x["ch_num"], x["ch_code"]))
    else:
        catalog.sort(key=lambda x: (PREFIX_ORDER.get(x["unit_prefix"], 99), x["ch_num"], x["ch_code"]))

    for cat_idx, c in enumerate(catalog):
        c["cat_idx"] = cat_idx
        c["sort_num"] = c["ch_num"] if single_prefix else (cat_idx + 1)

    # Compute IDF weights across all slides
    n_docs = max(len(catalog), 1)
    df: Counter[str] = Counter()
    for c in catalog:
        for tok in c["tf"]:
            df[tok] += 1

    for c in catalog:
        weights: dict[str, float] = {}
        for tok, freq in c["tf"].items():
            idf = math.log((n_docs + 1) / (df[tok] + 1)) + 0.5
            # Boost rare/specific terms heavily
            if df[tok] <= 3:
                idf *= 1.8
            weights[tok] = math.log1p(freq) * idf
        # Keep top 45 distinctive terms per unit
        top_terms = sorted(weights.items(), key=lambda kv: kv[1], reverse=True)[:45]
        c["top_weights"] = dict(top_terms)

    return catalog


def match_chapters(
    cues: list[tuple[int, str]],
    catalog: list[dict[str, Any]],
    extra_stopwords: set[str] | None = None,
) -> dict[str, Any]:
    """Dual unit/chapter matcher: explicit unit mentions + quartered slide keyword TF-IDF."""
    if not cues or not catalog:
        return {
            "explicit_mentions": [],
            "keyword_scores": [],
            "matched_chapters": [],
            "primary_chapter_num": 999,
            "max_chapter_num": 999,
            "primary_score": 0.0,
            "q_winners": [],
        }

    catalog_by_code = {c["ch_code"]: c for c in catalog}
    by_prefix_num = {(c["unit_prefix"], c["ch_num"]): c["ch_code"] for c in catalog}
    present_prefixes = {c["unit_prefix"] for c in catalog}
    duration = max(cues[-1][0], 1)

    # 1. Explicit unit/chapter mentions with position & context
    mention_info: dict[str, dict[str, Any]] = {}
    for sec, txt in cues:
        lower = txt.lower()
        for m in UNIT_MENTION_RE.finditer(lower):
            spoken_prefix = _spoken_word_to_prefix(m.group(1))
            raw_val = m.group(2).strip()
            num = int(raw_val) if raw_val.isdigit() else NUMBER_WORDS.get(raw_val)
            if num is None:
                continue

            target_code = by_prefix_num.get((spoken_prefix, num))
            if target_code is None and spoken_prefix not in present_prefixes:
                # Only allow generic `U` fallback when slides had no recognized prefix
                if not (spoken_prefix == "Wk" and "Ch" in present_prefixes):
                    target_code = by_prefix_num.get(("U", num))
            if target_code is None:
                continue

            prefix = lower[max(0, m.start() - 40):m.start()]
            is_recap = any(k in prefix for k in ("last week", "yesterday", "wednesday", "monday", "recall", "remember", "back in", "from"))
            is_future = any(k in prefix for k in ("next week", "later in", "eventually"))
            info = mention_info.setdefault(target_code, {"count": 0, "first_sec": sec, "active_count": 0})
            info["count"] += 1
            if not is_recap and not is_future:
                info["active_count"] += 1

    # 2. Split lecture into 4 temporal quarters and score each unit per quarter
    quarters = ["", "", "", ""]
    for sec, txt in cues:
        q = min(3, int((sec / duration) * 4))
        quarters[q] += " " + txt.lower()

    q_counters = [Counter(tokenize(qt, extra_stopwords)) for qt in quarters]

    chapter_scores: list[dict[str, Any]] = []
    for c in catalog:
        ch_code = c["ch_code"]
        q_scores = []
        for q_idx, qc in enumerate(q_counters):
            s = 0.0
            for tok, w in c["top_weights"].items():
                if tok in qc:
                    s += w * math.log1p(qc[tok])
            for bg in c["bigrams"]:
                cnt = quarters[q_idx].count(bg)
                if cnt > 0:
                    s += 12.0 * math.log1p(cnt)
            q_scores.append(s)

        # Normalize by unit's max possible weight sum so shorter slide decks aren't penalized
        norm_denom = math.sqrt(sum(w * w for w in c["top_weights"].values()) + 10.0)
        norm_q = [qs / norm_denom for qs in q_scores]
        norm_total = sum(norm_q)

        # Combine with explicit mention bonus
        m_data = mention_info.get(ch_code)
        explicit_bonus = 0.0
        if m_data:
            explicit_bonus = 8.0 * m_data["active_count"] + 2.5 * (m_data["count"] - m_data["active_count"])
            if m_data["first_sec"] < 600 and m_data["active_count"] > 0:
                explicit_bonus += 6.0

        combined = norm_total + explicit_bonus
        chapter_scores.append({
            "cat_idx": c["cat_idx"],
            "sort_num": c["sort_num"],
            "ch_code": ch_code,
            "title": c["title"],
            "kw_score": round(norm_total, 2),
            "q_scores": [round(x, 2) for x in norm_q],
            "explicit_count": m_data["count"] if m_data else 0,
            "explicit_active": m_data["active_count"] if m_data else 0,
            "explicit_first_sec": m_data["first_sec"] if m_data else None,
            "combined": round(combined, 2),
        })

    # Determine dominant unit per quarter + strong half-lecture coverage
    best_per_q: list[str] = []
    q_winner_set: set[str] = set()
    for q_idx in range(4):
        ranked_q = sorted(chapter_scores, key=lambda x: x["q_scores"][q_idx], reverse=True)
        if ranked_q and ranked_q[0]["q_scores"][q_idx] >= 3.2:
            best_per_q.append(ranked_q[0]["ch_code"])
            q_winner_set.add(ranked_q[0]["ch_code"])

    ranked_kw = sorted(chapter_scores, key=lambda x: x["kw_score"], reverse=True)
    max_kw = ranked_kw[0]["kw_score"] if ranked_kw else 0.0

    # Dense catalog index distance so skipped syllabus chapters count as adjacent (distance 1)
    code_to_idx = {c["ch_code"]: c["cat_idx"] for c in catalog}

    def code_step_dist(code_a: str, code_b: str) -> int:
        if code_a in code_to_idx and code_b in code_to_idx:
            return abs(code_to_idx[code_a] - code_to_idx[code_b])
        return 999

    ranked_all = sorted(chapter_scores, key=lambda x: x["combined"], reverse=True)
    anchor_entry = next((x for x in ranked_all if x["kw_score"] >= max_kw * 0.45), ranked_all[0] if ranked_all else None)
    anchor_code = anchor_entry["ch_code"] if anchor_entry else ""

    selected: set[str] = set()
    if anchor_code:
        selected.add(anchor_code)

    for entry in chapter_scores:
        code = entry["ch_code"]
        near_anchor = code_step_dist(code, anchor_code) <= 3
        if code in q_winner_set and (near_anchor or entry["kw_score"] >= max(max_kw * 0.65, 10.0)):
            selected.add(code)
        elif near_anchor and entry["kw_score"] >= max(max_kw * 0.62, 8.5):
            selected.add(code)
        elif near_anchor and entry["explicit_active"] >= 1 and entry["kw_score"] >= 5.5:
            selected.add(code)

    for entry in chapter_scores:
        code = entry["ch_code"]
        if (
            code_step_dist(code, anchor_code) <= 3
            and entry["explicit_active"] >= 1
            and entry["explicit_first_sec"] is not None
            and entry["explicit_first_sec"] <= 300
            and entry["kw_score"] >= 4.5
        ):
            selected.add(code)

    ordered_codes = sorted(selected, key=lambda cd: catalog_by_code[cd]["cat_idx"])

    by_code = {x["ch_code"]: x for x in chapter_scores}
    if ordered_codes:
        first_half_best = max(
            ordered_codes,
            key=lambda cd: (
                by_code[cd]["q_scores"][0] * 1.4
                + by_code[cd]["q_scores"][1]
                + (5.0 if (by_code[cd]["explicit_active"] >= 1 and (by_code[cd]["explicit_first_sec"] or 9999) < 900) else 0.0)
            ),
        )
        primary_num = catalog_by_code[first_half_best]["sort_num"]
        max_num = catalog_by_code[ordered_codes[-1]]["sort_num"]
    else:
        primary_num = 999
        max_num = 999

    explicit_summary = [
        f"{code} (x{info['count']} @{fmt_ts(info['first_sec'])})"
        for code, info in sorted(mention_info.items(), key=lambda kv: kv[1]["first_sec"])
    ]
    top_kw_summary = [
        f"{x['ch_code']} ({x['kw_score']:.1f})"
        for x in sorted(chapter_scores, key=lambda x: x["kw_score"], reverse=True)[:3]
    ]

    return {
        "explicit_mentions": explicit_summary,
        "keyword_scores": top_kw_summary,
        "matched_chapters": ordered_codes,
        "primary_chapter_num": primary_num,
        "max_chapter_num": max_num,
        "primary_score": ranked_all[0]["combined"] if ranked_all else 0.0,
        "q_winners": best_per_q,
    }


def extract_problem_refs(cues: list[tuple[int, str]]) -> list[str]:
    refs: set[str] = set()
    for _, txt in cues:
        for m in PROBLEM_REF_RE.finditer(txt):
            num = int(m.group(1))
            if 1 <= num <= 250:
                part = m.group(2)
                if part:
                    refs.add(f"Q{num}({part.lower()})")
                else:
                    refs.add(f"Q{num}")
    return sorted(refs, key=lambda s: (int(re.search(r"\d+", s).group()), s))


def extract_opening_snippet(cues: list[tuple[int, str]], max_chars: int = 190) -> str:
    parts: list[str] = []
    total = 0
    for _, txt in cues[:35]:
        c = clean_filler(txt)
        if not c:
            continue
        parts.append(c)
        total += len(c) + 1
        if total >= max_chars:
            break
    snippet = " ".join(parts).strip()
    snippet = snippet.replace("|", "/").replace("\n", " ")
    if len(snippet) > max_chars:
        snippet = snippet[: max_chars - 1].rsplit(" ", 1)[0] + "…"
    return snippet


def extract_week_hints(cues: list[tuple[int, str]]) -> list[str]:
    found: set[int] = set()
    for sec, txt in cues:
        if sec > 900:  # first 15 min
            break
        for m in WEEK_MENTION_RE.finditer(txt):
            w = int(m.group(1))
            if 1 <= w <= 13:
                found.add(w)
    return [f"W{w}" for w in sorted(found)]


def yaml_list(items: list[str]) -> str:
    if not items:
        return "[]"
    escaped = [json.dumps(x, ensure_ascii=False) for x in items]
    return "[" + ", ".join(escaped) + "]"


def _build_proposed_stem(lid: str, matched_chs: list[str]) -> str:
    if not matched_chs:
        return f"{lid}_unknown"
    first_c = matched_chs[0].lower()
    last_c = matched_chs[-1].lower()
    if first_c == last_c:
        return f"{lid}_{first_c}"
    m_first = re.match(r"^([a-z]+)(\d+)$", first_c)
    m_last = re.match(r"^([a-z]+)(\d+)$", last_c)
    if m_first and m_last and m_first.group(1) == m_last.group(1):
        return f"{lid}_{first_c}-{m_last.group(2)}"
    return f"{lid}_{first_c}-{last_c}"


def _process_transcript_list(
    raw_files: list[Path],
    paths: CoursePaths,
    out_dir: Path,
    catalog: list[dict[str, Any]],
    catalog_by_code: dict[str, dict[str, Any]],
    extra_stopwords: set[str],
    window_sec: int,
    para_gap_sec: int,
    break_gap_sec: int,
    overwrite: bool,
    out_prefix: str = "",
    source_category: str = "lecture",
) -> tuple[list[dict[str, Any]], int, int]:
    records: list[dict[str, Any]] = []
    total_raw_bytes = 0
    total_clean_bytes = 0

    for raw_path in raw_files:
        stem = raw_path.stem
        uuid = stem.replace("lecture_", "")
        cues = parse_raw_transcript(raw_path)
        reflow = reflow_cues(
            cues,
            window_sec=window_sec,
            para_gap_sec=para_gap_sec,
            break_gap_sec=break_gap_sec,
        )
        match = match_chapters(cues, catalog, extra_stopwords=extra_stopwords)
        problem_refs = extract_problem_refs(cues)
        week_hints = extract_week_hints(cues)
        opening = extract_opening_snippet(cues)

        matched_chs = match["matched_chapters"]
        slides_ext = [
            catalog_by_code[ch]["extracted_path"]
            for ch in matched_chs
            if ch in catalog_by_code and catalog_by_code[ch].get("extracted_path")
        ]
        slides_pdf = [
            catalog_by_code[ch]["pdf_path"]
            for ch in matched_chs
            if ch in catalog_by_code and catalog_by_code[ch].get("pdf_path")
        ]

        raw_bytes = raw_path.stat().st_size
        clean_body = reflow["body"]
        clean_bytes = len(clean_body.encode("utf-8"))
        reduction_pct = round((1.0 - (clean_bytes / max(raw_bytes, 1))) * 100.0, 1)

        total_raw_bytes += raw_bytes
        total_clean_bytes += clean_bytes

        break_ts_str = fmt_ts(reflow["break_sec"]) if reflow["break_sec"] is not None else "none"
        mid_ts_str = fmt_ts(reflow["midpoint_sec"])

        clean_name = f"{out_prefix}{stem}.md"
        out_path = out_dir / clean_name
        rel_source = format_relative_to(raw_path, paths.course_dir)

        if overwrite or not out_path.exists():
            fm_lines = [
                "---",
                f'source_file: "{rel_source}"',
                f'source_category: "{source_category}"',
                f'source_uuid: "{uuid}"',
                f'duration: "{fmt_hms(reflow["duration_sec"])}"',
                f'duration_sec: {reflow["duration_sec"]}',
                f'break_timestamp: "{break_ts_str}"',
                f'break_sec: {reflow["break_sec"] if reflow["break_sec"] is not None else "null"}',
                f'midpoint_timestamp: "{mid_ts_str}"',
                f'midpoint_sec: {reflow["midpoint_sec"]}',
                f'raw_bytes: {raw_bytes}',
                f'clean_body_bytes: {clean_bytes}',
                f'byte_reduction_pct: {reduction_pct}',
                f'matched_chapters: {yaml_list(matched_chs)}',
                f'explicit_chapter_mentions: {yaml_list(match["explicit_mentions"])}',
                f'top_keyword_matches: {yaml_list(match["keyword_scores"])}',
                f'matched_slides_extracted: {yaml_list(slides_ext)}',
                f'matched_slides_pdf: {yaml_list(slides_pdf)}',
                f'problem_refs: {yaml_list(problem_refs)}',
                f'week_hints: {yaml_list(week_hints)}',
                "---",
                "",
            ]
            out_path.write_text("\n".join(fm_lines) + clean_body + "\n", encoding="utf-8")

        records.append({
            "uuid": uuid,
            "stem": stem,
            "source_file": rel_source,
            "clean_file": out_path.name,
            "duration": fmt_hms(reflow["duration_sec"]),
            "duration_sec": reflow["duration_sec"],
            "break_ts": break_ts_str,
            "break_gap": reflow["break_gap"],
            "raw_bytes": raw_bytes,
            "clean_bytes": clean_bytes,
            "reduction_pct": reduction_pct,
            "matched_chapters": matched_chs,
            "primary_ch": match["primary_chapter_num"],
            "max_ch": match["max_chapter_num"],
            "explicit_mentions": match["explicit_mentions"],
            "keyword_scores": match["keyword_scores"],
            "q_winners": match["q_winners"],
            "problem_refs": problem_refs,
            "week_hints": week_hints,
            "opening": opening,
        })

    return records, total_raw_bytes, total_clean_bytes


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Stage 0A: Clean raw STEM transcripts (.txt/.vtt/.srt/.json) & propose chronology."
    )
    add_course_cli_args(parser)
    parser.add_argument("--output-dir", default=None, help="Optional explicit output directory for cleaned transcripts & _index.md")
    parser.add_argument("--window", type=int, default=75, help="Target reflow window in seconds (default: 75)")
    parser.add_argument("--para-gap", type=int, default=20, help="Silence gap (s) forcing paragraph break (default: 20)")
    parser.add_argument("--break-gap", type=int, default=120, help="Silence gap (s) marking mid-lecture break (default: 120)")
    parser.add_argument(
        "--include-other",
        action=argparse.BooleanOptionalAction,
        default=True,
        help="Also clean supplementary transcripts in other/ and list them as S01..SK in _index.md (default: True)",
    )
    parser.add_argument("--overwrite", action="store_true", help="Overwrite existing cleaned transcripts")
    args = parser.parse_args()

    try:
        paths = resolve_course_paths(args.course, args.courses_dir, args.course_dir)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    raw_dir = paths.transcripts_dir
    out_dir = Path(args.output_dir).resolve() if args.output_dir else paths.transcripts_clean_dir

    if not raw_dir.exists():
        print(f"ERROR: Transcript directory not found: {raw_dir}", file=sys.stderr)
        return 1

    raw_files = list_transcript_files(raw_dir)
    if not raw_files:
        print(f"ERROR: No transcript files ({', '.join(TRANSCRIPT_EXTS)}) found in {raw_dir}", file=sys.stderr)
        return 1

    out_dir.mkdir(parents=True, exist_ok=True)
    extra_stopwords = {paths.course_code.lower()}
    catalog = load_slide_catalog(paths, extra_stopwords=extra_stopwords)
    catalog_by_code = {c["ch_code"]: c for c in catalog}

    records, total_raw_bytes, total_clean_bytes = _process_transcript_list(
        raw_files=raw_files,
        paths=paths,
        out_dir=out_dir,
        catalog=catalog,
        catalog_by_code=catalog_by_code,
        extra_stopwords=extra_stopwords,
        window_sec=args.window,
        para_gap_sec=args.para_gap,
        break_gap_sec=args.break_gap,
        overwrite=args.overwrite,
        out_prefix="",
        source_category="lecture",
    )

    # Sort official lectures chronologically by (primary_ch, max_ch, stem)
    records.sort(key=lambda r: (r["primary_ch"], r["max_ch"], r["stem"]))

    other_records: list[dict[str, Any]] = []
    other_raw_bytes = 0
    other_clean_bytes = 0
    if args.include_other and paths.other_dir.exists():
        other_files = list_transcript_files(paths.other_dir)
        if other_files:
            other_records, other_raw_bytes, other_clean_bytes = _process_transcript_list(
                raw_files=other_files,
                paths=paths,
                out_dir=out_dir,
                catalog=catalog,
                catalog_by_code=catalog_by_code,
                extra_stopwords=extra_stopwords,
                window_sec=args.window,
                para_gap_sec=args.para_gap,
                break_gap_sec=args.break_gap,
                overwrite=args.overwrite,
                out_prefix="other_",
                source_category="supplementary",
            )

    overall_red = round((1.0 - (total_clean_bytes / max(total_raw_bytes, 1))) * 100.0, 1)

    lines = [
        f"# {paths.course_code} — Stage 0A Proposed Lecture Chronology (`_index.md`)",
        "",
        f"> **Human Checkpoint Gate (30-Second Sanity Check):** Verify the proposed `L01`–`L{len(records):02d}` order and matched chapters/units below before launching Pass 1.",
        "",
        f"- **Transcripts processed:** {len(records)}",
        f"- **Slides indexed for matching:** {len(catalog)}",
        f"- **Total raw size:** {total_raw_bytes / 1024:.1f} KB → **Cleaned body size:** {total_clean_bytes / 1024:.1f} KB (**{overall_red}% reduction**)",
        "",
        "| Proposed ID | UUID (short) | Duration | Break | Proposed Chapters | Explicit Mentions | Top Keyword Matches | Q-Refs | Opening Snippet |",
        "| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
    ]

    for idx, r in enumerate(records, 1):
        lid = f"L{idx:02d}"
        chs = ", ".join(r["matched_chapters"]) if r["matched_chapters"] else "—"
        proposed_stem = _build_proposed_stem(lid, r["matched_chapters"])
        r["proposed_id"] = lid
        r["proposed_stem"] = proposed_stem

        exp_str = "; ".join(r["explicit_mentions"][:3]) if r["explicit_mentions"] else "*(none)*"
        kw_str = ", ".join(r["keyword_scores"][:3]) if r["keyword_scores"] else "—"
        q_str = ", ".join(r["problem_refs"][:4]) + ("…" if len(r["problem_refs"]) > 4 else "") if r["problem_refs"] else "—"
        brk = f"`{r['break_ts']}`" if r["break_ts"] != "none" else "*(midpoint)*"
        lines.append(
            f"| **{lid}** (`{proposed_stem}`) | `{r['uuid'][:8]}` | {r['duration']} | {brk} | **{chs}** | {exp_str} | {kw_str} | {q_str} | {r['opening']} |"
        )

    lines.extend([
        "",
        "## Full UUID Mapping (Machine Reference)",
        "",
        "```json",
        json.dumps(
            [
                {
                    "lecture_id": r["proposed_id"],
                    "proposed_stem": r["proposed_stem"],
                    "source_uuid": r["uuid"],
                    "clean_file": r["clean_file"],
                    "chapters": r["matched_chapters"],
                    "duration": r["duration"],
                    "break_timestamp": r["break_ts"],
                }
                for r in records
            ],
            indent=2,
            ensure_ascii=False,
        ),
        "```",
        "",
    ])

    if other_records:
        other_red = round((1.0 - (other_clean_bytes / max(other_raw_bytes, 1))) * 100.0, 1)
        lines.extend([
            "## Supplementary Recordings (`other/`)",
            "",
            "> **Note:** Supplementary recordings (e.g., revision seminars, PASS sessions) are indexed separately (`S01..SK`) with `overrides_current_logistics: false` and never alter official `L01..LN` chronology.",
            f"- **Supplementary transcripts processed:** {len(other_records)} ({other_raw_bytes / 1024:.1f} KB → {other_clean_bytes / 1024:.1f} KB, **{other_red}% reduction**)",
            "",
            "| Proposed ID | Source File | Duration | Break | Matched Units | Opening Snippet |",
            "| :--- | :--- | :--- | :--- | :--- | :--- |",
        ])
        for idx, r in enumerate(other_records, 1):
            sid = f"S{idx:02d}"
            slug = re.sub(r"[^a-z0-9]+", "_", r["stem"].lower()).strip("_")[:40] or "supplementary"
            r["proposed_id"] = sid
            r["proposed_stem"] = f"{sid}_{slug}"
            chs = ", ".join(r["matched_chapters"]) if r["matched_chapters"] else "—"
            brk = f"`{r['break_ts']}`" if r["break_ts"] != "none" else "*(midpoint)*"
            lines.append(
                f"| **{sid}** (`{r['proposed_stem']}`) | `{r['source_file']}` | {r['duration']} | {brk} | **{chs}** | {r['opening']} |"
            )

        lines.extend([
            "",
            "```json",
            json.dumps(
                [
                    {
                        "source_id": r["proposed_id"],
                        "proposed_stem": r["proposed_stem"],
                        "source_file": r["source_file"],
                        "clean_file": r["clean_file"],
                        "overrides_current_logistics": False,
                        "chapters": r["matched_chapters"],
                        "duration": r["duration"],
                    }
                    for r in other_records
                ],
                indent=2,
                ensure_ascii=False,
            ),
            "```",
            "",
        ])

    index_path = out_dir / "_index.md"
    index_path.write_text("\n".join(lines), encoding="utf-8")

    print(
        f"[Stage 0A] Cleaned {len(records)} lecture transcripts (+ {len(other_records)} supplementary) for {paths.course_code} "
        f"({total_raw_bytes/1024:.1f} KB -> {total_clean_bytes/1024:.1f} KB, -{overall_red}%)."
    )
    print(f"[Stage 0A] Wrote proposed chronology index: {index_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
