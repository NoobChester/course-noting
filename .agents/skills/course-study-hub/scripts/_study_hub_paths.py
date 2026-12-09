#!/usr/bin/env python3
"""Shared path and parsing helpers for course-study-hub deterministic scripts."""

import argparse
import os
import re
import sys


def resolve_repo_root(start_dir=None):
    cur = os.path.abspath(start_dir or os.path.dirname(__file__))
    for _ in range(8):
        if os.path.exists(os.path.join(cur, "scripts", "bundle_packs.py")) and os.path.exists(
            os.path.join(cur, "package.json")
        ):
            return cur
        parent = os.path.dirname(cur)
        if parent == cur:
            break
        cur = parent
    return os.getcwd()


def add_course_cli_args(parser):
    grp = parser.add_mutually_exclusive_group(required=True)
    grp.add_argument("--course", help="Course code under courses/<CODE>/ (e.g. MATH3701)")
    grp.add_argument("--course-dir", help="Explicit path to a standalone course directory")
    parser.add_argument(
        "--repo-root",
        default=None,
        help="Optional repo root path (auto-detected from script location by default)",
    )


def resolve_course_dir(args):
    repo_root = os.path.abspath(args.repo_root) if args.repo_root else resolve_repo_root()
    if args.course_dir:
        cdir = os.path.abspath(args.course_dir)
        code = os.path.basename(cdir).upper()
    else:
        code = args.course.strip().upper()
        cdir = os.path.join(repo_root, "courses", code)
    if not os.path.isdir(cdir):
        raise FileNotFoundError(f"Course directory not found: {cdir}")
    return repo_root, code, cdir


def load_bundle_packs(repo_root):
    scripts_dir = os.path.join(repo_root, "scripts")
    if scripts_dir not in sys.path:
        sys.path.insert(0, scripts_dir)
    import bundle_packs as bp  # type: ignore

    return bp


def split_frontmatter_raw(text):
    m = re.match(r"^---\s*\n(.*?)\n---\s*\n(.*)$", text, re.DOTALL)
    if not m:
        return None, text.strip()
    return m.group(1), m.group(2)
