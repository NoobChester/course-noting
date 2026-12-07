#!/usr/bin/env python3
"""
Stage 0B: Deterministic PyMuPDF visual slide highlight & diagram-page extractor.

Scans slide PDFs (under `courses/<CODE>/raw_files/slides/*.pdf` or `--course-dir`)
for color-coded exam-important blocks and identifies diagram/figure-heavy pages
for Pass 1 visual escalation and diagram queues.

Outputs:
  - dossiers/slide_highlights.json
  - dossiers/slide_highlights.md
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from _course_paths import (
    CoursePaths,
    add_course_cli_args,
    extract_unit_title,
    find_existing_pdfs,
    format_relative_to,
    parse_unit_id,
    resolve_course_paths,
)

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

try:
    import pymupdf
except ImportError:
    try:
        import fitz as pymupdf  # type: ignore
    except ImportError:
        print(
            "ERROR: PyMuPDF is not installed in the active Python environment.\n"
            "Install it inside your project venv: python -m pip install pymupdf",
            file=sys.stderr,
        )
        raise SystemExit(1)

FOOTER_RE = re.compile(
    r"^(?:"
    r"[A-Z]{2,6}\d{3,4}\s+(?:Chapter|Week|Lecture|Module|Unit|Topic)\s+\d+\s+\d+\s*/\s*\d+|"
    r"(?:Chapter|Week|Lecture|Module|Unit)\s+\d+\s*[|\-–]?\s*\d+\s*/\s*\d+|"
    r"\d+\s*/\s*\d+"
    r")$",
    re.IGNORECASE,
)


def matches_color(
    rgb: tuple[int, int, int],
    preset: str,
    custom_rgb: tuple[int, int, int] | None = None,
    tolerance: int = 45,
) -> bool:
    """Return True if an RGB color matches the configured highlight preset or custom target."""
    if preset.lower() == "none":
        return False

    r, g, b = rgb
    if custom_rgb is not None:
        cr, cg, cb = custom_rgb
        return abs(r - cr) <= tolerance and abs(g - cg) <= tolerance and abs(b - cb) <= tolerance

    p = preset.lower()
    if p == "purple":
        # Matches Beamer violet/purple/magenta e.g. (204, 0, 255), (128, 0, 128), (153, 0, 204)
        return r >= 90 and b >= 90 and g <= min(r, b) - 40
    if p == "red":
        return r >= 150 and g <= 80 and b <= 80
    if p == "green":
        return g >= 110 and r <= 80 and b <= 80
    if p == "orange":
        return r >= 180 and 70 <= g <= 185 and b <= 60
    if p == "blue":
        # Pure accent blue (excluding Beamer default structure blue (51,51,179) unless requested)
        return b >= 140 and r <= 70 and g <= 90
    return False


def detect_dominant_accent_color(pdf_paths: list[Path]) -> tuple[int, int, int] | None:
    """Auto-detect the most likely non-structural accent text RGB across slides."""
    counts: Counter[tuple[int, int, int]] = Counter()
    for p in pdf_paths[:8]:
        doc = pymupdf.open(p)
        try:
            for page in doc:
                for blk in page.get_text("dict").get("blocks", []):
                    for line in blk.get("lines", []):
                        for span in line.get("spans", []):
                            c = span.get("color", 0)
                            rgb = ((c >> 16) & 255, (c >> 8) & 255, c & 255)
                            # Ignore black, white, gray, and standard Beamer structure blue
                            if max(rgb) - min(rgb) < 40:
                                continue
                            if rgb in ((51, 51, 179), (38, 38, 179)):
                                continue
                            counts[rgb] += 1
        finally:
            doc.close()
    if not counts:
        return None
    return counts.most_common(1)[0][0]


def is_tablet_ink_deck(pdf_paths: list[Path]) -> bool:
    """Return True when slides are handwritten tablet PDFs (high stroke density, minimal colored fills)."""
    sampled_pages = 0
    total_draws = 0
    colored_fills = 0
    for p in pdf_paths[:4]:
        doc = pymupdf.open(p)
        try:
            for page in doc:
                if sampled_pages >= 20:
                    break
                sampled_pages += 1
                draws = page.get_drawings()
                total_draws += len(draws)
                for dr in draws:
                    fc = dr.get("fill")
                    if fc and len(fc) == 3:
                        rgb = tuple(int(round(x * 255)) for x in fc)
                        if max(rgb) - min(rgb) >= 40:
                            colored_fills += 1
        finally:
            doc.close()
        if sampled_pages >= 20:
            break
    if sampled_pages == 0:
        return False
    return (total_draws / sampled_pages) >= 100 and (colored_fills / sampled_pages) < 2.0


def _collect_tablet_grid_lengths(draws: list[dict[str, Any]]) -> tuple[set[float], set[float]]:
    """Identify repeated ruled/grid horizontal widths and vertical heights on tablet paper."""
    hw: Counter[float] = Counter()
    vh: Counter[float] = Counter()
    for d in draws:
        r = d.get("rect")
        items = d.get("items", [])
        if not r or len(items) != 1 or items[0][0] != "l":
            continue
        if r.height <= 2.5 and r.width >= 40:
            hw[round(r.width, 1)] += 1
        elif r.width <= 2.5 and r.height >= 35:
            vh[round(r.height, 1)] += 1
    return ({k for k, v in hw.items() if v >= 8}, {k for k, v in vh.items() if v >= 8})


def _is_tablet_grid_or_frame(
    dr: dict[str, Any],
    page_w: float,
    page_h: float,
    grid_xs: set[float],
    grid_ys: set[float],
) -> bool:
    r = dr.get("rect")
    if not r:
        return True
    if r.width >= page_w * 0.85 and r.height >= page_h * 0.80:
        return True
    items = dr.get("items", [])
    if len(items) == 1 and items[0][0] == "l":
        if r.height <= 2.5 and (r.width >= page_w * 0.85 or round(r.width, 1) in grid_xs):
            return True
        if r.width <= 2.5 and (r.height >= page_h * 0.75 or round(r.height, 1) in grid_ys):
            return True
    return False


def _extract_tablet_highlights(
    page: pymupdf.Page,
    page_dict: dict[str, Any],
    preset: str,
    custom_rgb: tuple[int, int, int] | None,
    tolerance: int,
) -> list[dict[str, Any]]:
    """Extract emphasized text intersected by framed red/orange boxes or magenta ink on tablet slides."""
    if preset.lower() == "none":
        return []

    page_w, page_h = page.rect.width, page.rect.height
    draws = page.get_drawings()
    grid_xs, grid_ys = _collect_tablet_grid_lengths(draws)

    region_rects: list[tuple[pymupdf.Rect, tuple[int, int, int]]] = []
    for dr in draws:
        if _is_tablet_grid_or_frame(dr, page_w, page_h, grid_xs, grid_ys):
            continue
        r = dr.get("rect")
        c = dr.get("color")
        if not r or not c or len(c) != 3:
            continue
        rgb = (int(round(c[0] * 255)), int(round(c[1] * 255)), int(round(c[2] * 255)))

        is_match = False
        if custom_rgb is not None:
            is_match = matches_color(rgb, preset, custom_rgb, tolerance) and r.width > 12
        elif preset.lower() == "auto":
            is_magenta = rgb[0] >= 200 and rgb[2] >= 140 and rgb[1] <= 80 and r.width > 12
            is_framed_callout = (
                rgb[0] >= 180
                and rgb[1] <= 170
                and 80 < r.width < page_w * 0.85
                and 18 < r.height < 160
                and len(dr.get("items", [])) <= 10
            )
            is_match = is_magenta or is_framed_callout
        else:
            is_match = matches_color(rgb, preset, None, tolerance) and (
                (80 < r.width < page_w * 0.85 and 18 < r.height < 160 and len(dr.get("items", [])) <= 10)
                or (preset.lower() == "purple" and r.width > 12)
            )

        if is_match:
            region_rects.append((r, rgb))

    if not region_rects:
        return []

    # GoodNotes/Notability OCR emits word-level lines; group words sharing a baseline before vertical merge
    word_hits: list[tuple[float, float, float, str, tuple[int, int, int]]] = []
    for blk in page_dict.get("blocks", []):
        if blk.get("type", 0) != 0:
            continue
        for line in blk.get("lines", []):
            lbbox = pymupdf.Rect(line.get("bbox", [0, 0, 0, 0]))
            hit_rgb: tuple[int, int, int] | None = None
            for r, rgb in region_rects:
                if r.intersects(lbbox):
                    hit_rgb = rgb
                    break
            if hit_rgb is None:
                continue
            txt = re.sub(r"\s{2,}", " ", "".join(s.get("text", "") for s in line.get("spans", []))).strip()
            if txt and not FOOTER_RE.match(txt):
                word_hits.append((lbbox.y0, lbbox.x0, lbbox.y1, txt, hit_rgb))

    if not word_hits:
        return []

    word_hits.sort(key=lambda w: (round(w[0] / 8.0), w[1]))
    row_lines: list[tuple[float, float, str, tuple[int, int, int]]] = []
    cur_y0, _, cur_y1, first_txt, cur_rgb = word_hits[0]
    row_words = [(word_hits[0][1], first_txt)]
    for y0, x0, y1, txt, rgb in word_hits[1:]:
        if abs(y0 - cur_y0) <= 9.0:
            row_words.append((x0, txt))
            cur_y1 = max(cur_y1, y1)
        else:
            row_words.sort(key=lambda pair: pair[0])
            row_lines.append((cur_y0, cur_y1, " ".join(p[1] for p in row_words), cur_rgb))
            cur_y0, cur_y1, cur_rgb = y0, y1, rgb
            row_words = [(x0, txt)]
    row_words.sort(key=lambda pair: pair[0])
    row_lines.append((cur_y0, cur_y1, " ".join(p[1] for p in row_words), cur_rgb))

    row_lines.sort(key=lambda x: x[0])
    merged: list[dict[str, Any]] = []
    cur_block = [row_lines[0][2]]
    blk_y1 = row_lines[0][1]
    blk_rgb = row_lines[0][3]
    for y0, y1, txt, rgb in row_lines[1:]:
        if y0 - blk_y1 <= 24.0:
            cur_block.append(txt)
            blk_y1 = max(blk_y1, y1)
        else:
            merged.append({"text": " ".join(cur_block), "rgb": list(blk_rgb)})
            cur_block = [txt]
            blk_y1 = y1
            blk_rgb = rgb
    merged.append({"text": " ".join(cur_block), "rgb": list(blk_rgb)})

    cleaned: list[dict[str, Any]] = []
    for m in merged:
        t = re.sub(r"\s{2,}", " ", m["text"]).strip()
        if len(t) >= 8:
            cleaned.append({"text": t, "rgb": m["rgb"]})
    return cleaned


def get_slide_title(page_dict: dict[str, Any]) -> str:
    """Extract the top slide frame title, skipping footers."""
    candidates: list[tuple[float, str]] = []
    for blk in page_dict.get("blocks", []):
        if blk.get("type", 0) != 0:
            continue
        for line in blk.get("lines", []):
            txt = "".join(s.get("text", "") for s in line.get("spans", [])).strip()
            if not txt or FOOTER_RE.match(txt):
                continue
            y0 = line.get("bbox", [0, 999, 0, 999])[1]
            candidates.append((y0, txt))
    if not candidates:
        return ""
    candidates.sort(key=lambda x: x[0])
    return re.sub(r"\s{2,}", " ", candidates[0][1]).strip()


def extract_page_highlights(
    page: pymupdf.Page,
    page_dict: dict[str, Any],
    preset: str,
    custom_rgb: tuple[int, int, int] | None,
    tolerance: int,
) -> list[dict[str, Any]]:
    """Extract target-colored text blocks (and text inside target-colored filled boxes)."""
    if preset.lower() == "none" or (preset.lower() == "auto" and custom_rgb is None):
        return []

    highlight_rects: list[pymupdf.Rect] = []
    for dr in page.get_drawings():
        fc = dr.get("fill")
        if fc and len(fc) == 3:
            rgb = (int(round(fc[0] * 255)), int(round(fc[1] * 255)), int(round(fc[2] * 255)))
            if matches_color(rgb, preset, custom_rgb, tolerance):
                rect = dr.get("rect")
                if rect and rect.width > 20 and rect.height > 8:
                    highlight_rects.append(rect)

    matched_lines: list[tuple[float, float, str, tuple[int, int, int]]] = []
    for blk in page_dict.get("blocks", []):
        if blk.get("type", 0) != 0:
            continue
        for line in blk.get("lines", []):
            lbbox = pymupdf.Rect(line.get("bbox", [0, 0, 0, 0]))
            in_fill_box = any(r.intersects(lbbox) for r in highlight_rects)

            kept_parts: list[str] = []
            seen_rgb: tuple[int, int, int] | None = None
            for span in line.get("spans", []):
                txt = span.get("text", "")
                if not txt:
                    continue
                c = span.get("color", 0)
                rgb = ((c >> 16) & 255, (c >> 8) & 255, c & 255)
                if in_fill_box or matches_color(rgb, preset, custom_rgb, tolerance):
                    kept_parts.append(txt)
                    if seen_rgb is None:
                        seen_rgb = rgb

            joined = re.sub(r"\s{2,}", " ", "".join(kept_parts)).strip()
            if joined and not FOOTER_RE.match(joined):
                matched_lines.append((lbbox.y0, lbbox.y1, joined, seen_rgb or (0, 0, 0)))

    if not matched_lines:
        return []

    matched_lines.sort(key=lambda x: x[0])

    # Merge vertically contiguous lines into coherent highlighted blocks
    merged: list[dict[str, Any]] = []
    cur_lines = [matched_lines[0][2]]
    cur_y1 = matched_lines[0][1]
    cur_rgb = matched_lines[0][3]

    for y0, y1, txt, rgb in matched_lines[1:]:
        if y0 - cur_y1 <= 22.0:
            cur_lines.append(txt)
            cur_y1 = max(cur_y1, y1)
        else:
            merged.append({"text": " ".join(cur_lines), "rgb": list(cur_rgb)})
            cur_lines = [txt]
            cur_y1 = y1
            cur_rgb = rgb
    merged.append({"text": " ".join(cur_lines), "rgb": list(cur_rgb)})

    cleaned: list[dict[str, Any]] = []
    for m in merged:
        t = re.sub(r"\s{2,}", " ", m["text"]).strip()
        if len(t) < 6:
            continue
        if t.lower().strip(" .,:;") in ("purple", "green", "red", "blue", "orange", "magenta", "violet"):
            continue
        cleaned.append({"text": t, "rgb": m["rgb"]})
    return cleaned


def is_rounded_highlight_box(dr: dict[str, Any]) -> bool:
    """Detect borderless rounded-rectangle text highlight boxes (e.g., TikZ/soul yellow boxes)."""
    if dr.get("color") is not None or dr.get("fill") is None:
        return False
    rect = dr.get("rect")
    if not rect or rect.height > 55:
        return False
    ops = [it[0] for it in dr.get("items", [])]
    return ops in (
        ["l", "c", "l", "c", "l", "c", "l", "c"],
        ["c", "l", "c", "l", "c", "l", "c", "l"],
    )


def detect_diagram_page(page: pymupdf.Page, tablet_mode: bool = False) -> dict[str, int] | None:
    """Detect whether a slide page contains a real figure, contour, plot, or raster diagram."""
    page_w, page_h = page.rect.width, page.rect.height

    img_count = 0
    for img in page.get_images(full=True):
        xref = img[0]
        rects = page.get_image_rects(xref)
        if any(r.width > 35 and r.height > 35 for r in rects):
            img_count += 1

    draws = page.get_drawings()
    if tablet_mode:
        grid_xs, grid_ys = _collect_tablet_grid_lengths(draws)
        fg = [d for d in draws if not _is_tablet_grid_or_frame(d, page_w, page_h, grid_xs, grid_ys)]
        h_ax = [
            d["rect"]
            for d in fg
            if d.get("color") is not None
            and len(d.get("items", [])) == 1
            and d["items"][0][0] == "l"
            and d["rect"].width >= 55
            and d["rect"].height <= 3
        ]
        v_ax = [
            d["rect"]
            for d in fg
            if d.get("color") is not None
            and len(d.get("items", [])) == 1
            and d["items"][0][0] == "l"
            and d["rect"].height >= 45
            and d["rect"].width <= 3
        ]
        has_axes = any(
            (hr.x0 - 4 <= vr.x0 <= hr.x1 + 4) and (vr.y0 - 4 <= hr.y0 <= hr.y1 + 4)
            for hr in h_ax
            for vr in v_ax
        )
        large_shapes = sum(1 for d in fg if d["rect"].width > 55 and d["rect"].height > 40)
        if img_count > 0 or has_axes or large_shapes >= 2:
            return {"images": img_count, "vector_paths": large_shapes + (1 if has_axes else 0)}
        return None

    vec_paths = 0
    large_curves = 0
    h_axes: list[pymupdf.Rect] = []
    v_axes: list[pymupdf.Rect] = []

    for dr in draws:
        rect = dr.get("rect")
        if not rect:
            continue
        w, h = rect.width, rect.height
        if w > page_w * 0.90 and h > page_h * 0.80:
            continue
        if is_rounded_highlight_box(dr):
            continue

        items = dr.get("items", [])
        if dr.get("color") is not None and len(items) == 1 and items[0][0] == "l":
            if w >= 45 and h <= 1.5:
                h_axes.append(rect)
            elif h >= 35 and w <= 1.5:
                v_axes.append(rect)

        if w > 22 and h > 22:
            has_curve = any(it[0] in ("c", "qu") for it in items)
            if has_curve or len(items) >= 3:
                vec_paths += 1
                if has_curve and w > 40 and h > 40:
                    large_curves += 1

    has_axes = any(
        (hr.x0 - 2 <= vr.x0 <= hr.x1 + 2) and (vr.y0 - 2 <= hr.y0 <= vr.y1 + 2)
        for hr in h_axes
        for vr in v_axes
    )

    if img_count > 0 or vec_paths >= 2 or large_curves >= 1 or (has_axes and vec_paths >= 1):
        return {"images": img_count, "vector_paths": vec_paths + (1 if has_axes else 0)}
    return None


def load_slide_entries(paths: CoursePaths) -> list[dict[str, Any]]:
    """Load slide PDF entries from `course_content.json` or direct directory scan."""
    entries: list[dict[str, Any]] = []
    if paths.course_content_json.exists():
        try:
            data = json.loads(paths.course_content_json.read_text(encoding="utf-8"))
        except Exception:
            data = {}
        slide_idx = 0
        for it in data.get("items", []):
            if it.get("category") != "slides":
                continue
            rel = it.get("relativePath")
            if not rel:
                continue
            pdf_path = paths.course_dir / rel
            if not pdf_path.exists():
                continue
            slide_idx += 1
            orig = it.get("originalName", pdf_path.name)
            prefix, ch_num, ch_code, _ = parse_unit_id(orig, fallback_index=slide_idx)
            entries.append({
                "unit_prefix": prefix,
                "ch_num": ch_num,
                "ch_code": ch_code,
                "original_name": orig,
                "pdf_rel": rel,
                "pdf_path": pdf_path,
                "extracted_rel": it.get("extractedPath"),
            })

    if not entries:
        for idx, pdf_path in enumerate(find_existing_pdfs(paths.slides_dir), 1):
            prefix, ch_num, ch_code, _ = parse_unit_id(pdf_path.name, fallback_index=idx)
            entries.append({
                "unit_prefix": prefix,
                "ch_num": ch_num,
                "ch_code": ch_code,
                "original_name": pdf_path.name,
                "pdf_rel": format_relative_to(pdf_path, paths.course_dir),
                "pdf_path": pdf_path,
                "extracted_rel": None,
            })

    entries.sort(key=lambda x: (x["unit_prefix"], x["ch_num"], x["original_name"]))
    return entries


def main() -> int:
    parser = argparse.ArgumentParser(description="Stage 0B: Extract color-coded slide highlights & diagram pages.")
    add_course_cli_args(parser)
    parser.add_argument(
        "--target-color",
        default="auto",
        choices=["auto", "purple", "red", "blue", "green", "orange", "none"],
        help="Color preset to extract (default: auto; use 'none' for diagrams only)",
    )
    parser.add_argument("--rgb", default=None, help="Optional custom R,G,B override (e.g. 204,0,255)")
    parser.add_argument("--tolerance", type=int, default=45, help="RGB channel tolerance for --rgb / auto")
    args = parser.parse_args()

    try:
        paths = resolve_course_paths(args.course, args.courses_dir, args.course_dir)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    entries = load_slide_entries(paths)
    if not entries:
        print(f"[Stage 0B] No slide PDFs found for {paths.course_code} — skipping gracefully.")
        return 0

    custom_rgb: tuple[int, int, int] | None = None
    tablet_mode = False
    if args.rgb:
        parts = [int(x.strip()) for x in args.rgb.split(",")]
        custom_rgb = (parts[0], parts[1], parts[2])
        tablet_mode = is_tablet_ink_deck([e["pdf_path"] for e in entries])
    elif args.target_color == "auto":
        custom_rgb = detect_dominant_accent_color([e["pdf_path"] for e in entries])
        if custom_rgb is None:
            tablet_mode = is_tablet_ink_deck([e["pdf_path"] for e in entries])
        print(f"[Stage 0B] Auto-detected accent RGB: {custom_rgb} (tablet_ink={tablet_mode})")
    else:
        tablet_mode = is_tablet_ink_deck([e["pdf_path"] for e in entries])

    chapters_out: list[dict[str, Any]] = []
    total_highlights = 0
    total_diagrams = 0

    for entry in entries:
        doc = pymupdf.open(entry["pdf_path"])
        try:
            p1_text = doc[0].get_text("text") if len(doc) > 0 else ""
            ch_title = extract_unit_title(p1_text, entry["original_name"])
            non_exam = "†" in p1_text

            highlights: list[dict[str, Any]] = []
            diagram_pages: list[dict[str, Any]] = []

            for page_num in range(1, len(doc) + 1):
                page = doc[page_num - 1]
                pdict = page.get_text("dict")
                slide_title = get_slide_title(pdict)
                page_non_exam = non_exam or ("†" in slide_title)

                if page_num > 1:
                    if tablet_mode:
                        hl_blocks = _extract_tablet_highlights(page, pdict, args.target_color, custom_rgb, args.tolerance)
                    else:
                        hl_blocks = extract_page_highlights(page, pdict, args.target_color, custom_rgb, args.tolerance)
                    for hb in hl_blocks:
                        highlights.append({
                            "page": page_num,
                            "slide_title": slide_title,
                            "text": hb["text"],
                            "rgb": hb["rgb"],
                            "non_examinable": page_non_exam or ("†" in hb["text"]),
                        })

                    diag = detect_diagram_page(page, tablet_mode=tablet_mode)
                    if diag:
                        diagram_pages.append({
                            "page": page_num,
                            "slide_title": slide_title,
                            "images": diag["images"],
                            "vector_paths": diag["vector_paths"],
                        })

            page_count = len(doc)
        finally:
            doc.close()

        total_highlights += len(highlights)
        total_diagrams += len(diagram_pages)

        chapters_out.append({
            "chapter": entry["ch_code"],
            "chapter_num": entry["ch_num"],
            "unit_prefix": entry["unit_prefix"],
            "title": ch_title,
            "non_examinable": non_exam,
            "pdf_path": entry["pdf_rel"],
            "extracted_path": entry["extracted_rel"],
            "page_count": page_count,
            "highlights": highlights,
            "diagram_pages": diagram_pages,
        })

    paths.dossiers_dir.mkdir(parents=True, exist_ok=True)
    color_label = args.rgb or (
        "tablet-ink (magenta/callout)"
        if tablet_mode and args.target_color == "auto"
        else (f"auto {list(custom_rgb)}" if args.target_color == "auto" and custom_rgb else args.target_color)
    )

    payload = {
        "course": paths.course_code,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "target_color": color_label,
        "slide_decks_scanned": len(chapters_out),
        "total_highlight_blocks": total_highlights,
        "total_diagram_pages": total_diagrams,
        "chapters": chapters_out,
    }

    json_path = paths.dossiers_dir / "slide_highlights.json"
    json_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")

    md_lines = [
        f"# {paths.course_code} — Visual Slide Highlights & Diagram Index",
        "",
        f"- **Target highlight color:** `{color_label}`",
        f"- **Slide decks scanned:** {len(chapters_out)}",
        f"- **Highlighted blocks extracted:** {total_highlights}",
        f"- **Diagram/figure pages indexed:** {total_diagrams}",
        "",
        "> **Reminder:** Plain-text slide snippets below may omit overbars/vectors (`\\bar{z}`, `\\vec{v}`) or superscripts; Pass 1 must verify formulas mathematically or open the source PDF page visually via `read_file`.",
        "",
    ]

    for ch in chapters_out:
        badge = " `† Non-Examinable`" if ch["non_examinable"] else ""
        md_lines.append(f"## {ch['chapter']}: {ch['title']}{badge}")
        md_lines.append(f"- **PDF:** `{ch['pdf_path']}` ({ch['page_count']} pages)")

        if ch["highlights"]:
            md_lines.append("- **Highlighted Must-Remember Blocks:**")
            for hl in ch["highlights"]:
                st = f" ({hl['slide_title']})" if hl["slide_title"] else ""
                ne = " `[†]`" if hl["non_examinable"] else ""
                snippet = hl["text"]
                if len(snippet) > 360:
                    snippet = snippet[:359].rsplit(" ", 1)[0] + "…"
                md_lines.append(f"  - **p.{hl['page']}**{st}{ne}: {snippet}")
        else:
            md_lines.append("- **Highlighted Must-Remember Blocks:** *(none detected)*")

        if ch["diagram_pages"]:
            diag_list = ", ".join(
                f"p.{d['page']}" + (f" ({d['slide_title']})" if d["slide_title"] else "")
                for d in ch["diagram_pages"]
            )
            md_lines.append(f"- **Diagram / Figure Pages (`📊`):** {diag_list}")
        else:
            md_lines.append("- **Diagram / Figure Pages (`📊`):** *(none detected)*")

        md_lines.append("")

    md_path = paths.dossiers_dir / "slide_highlights.md"
    md_path.write_text("\n".join(md_lines), encoding="utf-8")

    print(
        f"[Stage 0B] Scanned {len(chapters_out)} slide PDFs for {paths.course_code}: "
        f"{total_highlights} highlight blocks, {total_diagrams} diagram pages."
    )
    print(f"[Stage 0B] Wrote {json_path} and {md_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
