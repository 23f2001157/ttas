#!/usr/bin/env python3
"""
generate_test_datasets.py — Deterministic synthetic enrollment dataset generator.

Generates realistic and stress-testing elective enrollment workbooks in .xlsx format
with Course_Metadata and Student_Enrollments worksheets.

Supported profiles:
  - small:   100 students, 6 offerings, uniform distribution
  - medium:  1,000 students, 15 offerings, mixed distribution
  - large:   10,000 students, 30 offerings, skewed distribution
  - heavy:   50,000 students, 60 offerings, dense distribution
  - extreme: 100,000 students, 100 offerings, uniform distribution
"""

from __future__ import annotations

import argparse
import json
import os
import random
import sys
import time
from pathlib import Path
from typing import Dict, List, Set, Tuple

import openpyxl

PROFILES = {
    "small": {
        "n_students": 100,
        "n_offerings": 6,
        "seed": 42,
        "pattern": "uniform",
        "regs_per_student": 2,
    },
    "medium": {
        "n_students": 1000,
        "n_offerings": 15,
        "seed": 43,
        "pattern": "mixed",
        "regs_per_student": 2,
    },
    "large": {
        "n_students": 10000,
        "n_offerings": 30,
        "seed": 44,
        "pattern": "skewed",
        "regs_per_student": 2,
    },
    "heavy": {
        "n_students": 50000,
        "n_offerings": 60,
        "seed": 45,
        "pattern": "dense",
        "regs_per_student": 3,
    },
    "extreme": {
        "n_students": 100000,
        "n_offerings": 100,
        "seed": 46,
        "pattern": "uniform",
        "regs_per_student": 2,
    },
}

SUBJECT_NAMES = [
    "DevOps",
    "Responsible AI",
    "Image Processing",
    "Business Analytics",
    "Digital Marketing",
    "Software Project Management",
    "Cloud Computing Architecture",
    "Cybersecurity Defense",
    "Natural Language Processing",
    "Deep Reinforcement Learning",
    "Embedded Systems and IoT",
    "Distributed Ledger Technology",
    "Quantum Information Systems",
    "Computer Vision & Robotics",
    "Augmented and Virtual Reality",
    "Bioinformatics and Genomic Data",
    "High Performance Computing",
    "Wireless Sensor Networks",
    "Autonomous Vehicle Systems",
    "Financial Engineering & Algorithmic Trading",
]

FACULTY_NAMES = [
    "Dr. Faculty 1",
    "Dr. Faculty 7",
    "Dr. Faculty 5",
    "Dr. Faculty 16",
    "Dr. Faculty 8",
    "Dr. Faculty 6",
    "Dr. Faculty 11",
    "Dr. Faculty 2",
    "Dr. Lisa Wang",
    "Dr. Robert Chen",
    "Dr. Elena Rostova",
    "Dr. Marcus Vance",
    "Dr. Priya Sundaram",
    "Dr. David Miller",
]


def _get_offering_meta(index: int) -> Tuple[str, str, str, str, int]:
    """Return (code, name, faculty, type, sem)."""
    base_name = SUBJECT_NAMES[index % len(SUBJECT_NAMES)]
    sec_num = (index // len(SUBJECT_NAMES)) + 1
    code = f"CS{5000 + index:04d}"
    name = f"{base_name} Sec {sec_num}" if sec_num > 1 else base_name
    faculty = FACULTY_NAMES[index % len(FACULTY_NAMES)]
    course_type = "Lab" if index % 3 == 0 else "Theory"
    sem = 5 if index % 2 == 0 else 7
    return code, name, faculty, course_type, sem


def generate_enrollment_assignments(
    n_students: int,
    n_offerings: int,
    pattern: str = "uniform",
    regs_per_student: int = 2,
    seed: int = 42,
) -> Dict[int, Set[str]]:
    """
    Returns offering_idx -> set of student_ids.
    Enforces the student registration rules:
      - Each student gets exactly regs_per_student distinct offerings
      - No duplicate offerings per student
      - Deterministic student IDs (e.g. 2024100001 .. )
    """
    rng = random.Random(seed)
    offerings: Dict[int, Set[str]] = {i: set() for i in range(n_offerings)}

    # Define weights for skewed / mixed
    if pattern == "skewed":
        # 20% of offerings get 80% weight
        popular_count = max(1, n_offerings // 5)
        weights = [4.0 if i < popular_count else 1.0 for i in range(n_offerings)]
    elif pattern == "mixed":
        popular_count = max(1, n_offerings // 4)
        weights = [2.5 if i < popular_count else 1.0 for i in range(n_offerings)]
    else:
        weights = [1.0] * n_offerings

    for s_idx in range(n_students):
        sid = f"2024{s_idx + 1:06d}"
        if pattern == "uniform":
            chosen = rng.sample(range(n_offerings), min(regs_per_student, n_offerings))
        else:
            # Weighted sampling without replacement
            pool = list(range(n_offerings))
            p_weights = list(weights)
            chosen = []
            for _ in range(min(regs_per_student, n_offerings)):
                total_w = sum(p_weights)
                r = rng.uniform(0, total_w)
                cum = 0.0
                pick = pool[-1]
                for idx, w in enumerate(p_weights):
                    cum += w
                    if r <= cum:
                        pick = pool[idx]
                        pool.pop(idx)
                        p_weights.pop(idx)
                        break
                chosen.append(pick)

        for off in chosen:
            offerings[off].add(sid)

    return offerings


def write_offering_workbook(
    dest_path: Path,
    code: str,
    name: str,
    faculty: str,
    course_type: str,
    sem: int,
    student_ids: Set[str],
) -> None:
    """Creates a canonical .xlsx workbook with Course_Metadata and Student_Enrollments."""
    wb = openpyxl.Workbook()

    # Sheet 1: Course_Metadata
    ws_meta = wb.active
    ws_meta.title = "Course_Metadata"
    ws_meta.append(["Field (Required)", "Value"])
    ws_meta.append(["Course Code", code])
    ws_meta.append(["Course Name", name])
    ws_meta.append(["Course Faculty", faculty])
    ws_meta.append(["Theory or Lab", course_type])

    # Sheet 2: Student_Enrollments
    ws_stud = wb.create_sheet("Student_Enrollments")
    ws_stud.append(["S.No", "Student Roll No", "Student Name", "Sem", "Batch"])

    sorted_ids = sorted(list(student_ids))
    for idx, sid in enumerate(sorted_ids, start=1):
        batch = "N" if idx % 2 == 1 else "P"
        ws_stud.append([idx, sid, f"Student {sid[-6:]}", sem, batch])

    dest_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(dest_path)


def generate_profile(
    profile_name: str,
    output_dir: Path,
    max_students: int = None,
) -> Dict:
    """Generate all workbooks for a profile and save manifest.json."""
    cfg = PROFILES[profile_name]
    n_students = max_students or cfg["n_students"]
    n_offerings = cfg["n_offerings"]
    seed = cfg["seed"]
    pattern = cfg["pattern"]
    regs_per_student = cfg["regs_per_student"]

    output_dir.mkdir(parents=True, exist_ok=True)
    start_time = time.perf_counter()

    print(
        f"Generating profile '{profile_name}': {n_students} students, "
        f"{n_offerings} offerings, pattern={pattern}, seed={seed}..."
    )

    assignments = generate_enrollment_assignments(
        n_students=n_students,
        n_offerings=n_offerings,
        pattern=pattern,
        regs_per_student=regs_per_student,
        seed=seed,
    )

    file_manifest = []
    total_enrollment_rows = 0

    for off_idx in range(n_offerings):
        code, name, faculty, course_type, sem = _get_offering_meta(off_idx)
        clean_file_name = f"{code}_{name.replace(' ', '_')}.xlsx"
        file_path = output_dir / clean_file_name
        s_ids = assignments[off_idx]
        total_enrollment_rows += len(s_ids)

        write_offering_workbook(
            dest_path=file_path,
            code=code,
            name=name,
            faculty=faculty,
            course_type=course_type,
            sem=sem,
            student_ids=s_ids,
        )

        file_manifest.append(
            {
                "offering_idx": off_idx,
                "code": code,
                "name": name,
                "faculty": faculty,
                "type": course_type,
                "sem": sem,
                "file_name": clean_file_name,
                "student_count": len(s_ids),
            }
        )

    # Independent oracle calculation of pairwise overlaps
    pairs_summary = {"total_pairs": n_offerings * (n_offerings - 1) // 2, "safe": 0, "conflict": 0}
    for i in range(n_offerings):
        for j in range(i + 1, n_offerings):
            shared = len(assignments[i] & assignments[j])
            if shared == 0:
                pairs_summary["safe"] += 1
            else:
                pairs_summary["conflict"] += 1

    gen_duration = time.perf_counter() - start_time

    manifest = {
        "profile": profile_name,
        "n_students": n_students,
        "n_offerings": n_offerings,
        "seed": seed,
        "pattern": pattern,
        "regs_per_student": regs_per_student,
        "total_enrollment_rows": total_enrollment_rows,
        "expected_pairs": pairs_summary,
        "generation_time_seconds": round(gen_duration, 3),
        "files": file_manifest,
    }

    manifest_path = output_dir / "manifest.json"
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    print(
        f"  Completed in {gen_duration:.2f}s. "
        f"Expected pairs: {pairs_summary['safe']} SAFE, {pairs_summary['conflict']} CONFLICT."
    )
    return manifest


def main():
    parser = argparse.ArgumentParser(description="Deterministic synthetic dataset generator")
    parser.add_argument(
        "--profile",
        choices=["small", "medium", "large", "heavy", "extreme", "all"],
        default="small",
        help="Profile to generate (default: small)",
    )
    parser.add_argument(
        "--output-base",
        default="/tmp/elective_audit_datasets",
        help="Base directory for output datasets",
    )
    parser.add_argument(
        "--max-students",
        type=int,
        default=None,
        help="Override student count (for scaling exploration)",
    )
    args = parser.parse_args()

    base_dir = Path(args.output_base)
    profiles_to_run = (
        ["small", "medium", "large", "heavy"] if args.profile == "all" else [args.profile]
    )

    for p in profiles_to_run:
        p_dir = base_dir / p
        generate_profile(p, p_dir, max_students=args.max_students)


if __name__ == "__main__":
    main()
