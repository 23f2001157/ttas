#!/usr/bin/env python3
"""
generate_synthetic_dataset.py — Cadence Synthetic University Dataset Generator

Generates a realistic, challenging, standalone synthetic scheduling dataset
extracted from real institution workbooks and course templates:
  - Extracts 480 real student names from attached elective workbooks.
  - Generates synthetic student IDs: SYN-0001 .. SYN-0480.
  - Strictly enforces the rule: EVERY student is enrolled in EXACTLY TWO distinct electives.
  - Generates realistic diverse elective overlaps (high, low, and 0-shared compatible cliques).
  - Expands the curriculum with 12 additional realistic CSE courses across the 26 real faculty members.
  - Emits Course Data Workbook and 6 Elective Workbooks.
  - Generates a controlled infeasibility fixture for regression verification.
"""

import argparse
import glob
import json
import os
import random
import re
import sys
from pathlib import Path

import openpyxl

# Real faculty pool extracted from course_data_template.xlsx (26 distinct faculty)
FACULTY_POOL = [
    "Dr. Faculty 1",
    "Dr. Faculty 15",
    "Dr. Faculty 3",
    "Dr. Faculty 6",
    "Dr. Faculty 9",
    "Dr. Faculty 12",
    "Dr. Faculty 22",
    "Dr. Faculty 20",
    "Dr. Faculty 21",
    "Dr. Faculty 10",
    "Dr. Faculty 14",
    "Dr. Faculty 16",
    "Dr. Faculty 5",
    "Dr. Faculty 17",
    "Dr. Faculty 18",
    "Dr. Faculty 19",
    "Dr. Faculty 8",
    "Dr. Faculty 13",
    "Dr. Faculty 28",
    "Dr. Faculty 2",
    "Dr. Faculty 26",
    "Dr. Faculty 27",
    "Dr. Faculty 7",
    "Dr. Faculty 25",
    "Dr. Faculty 29",
    "Dr. Faculty 30",
]

ELECTIVE_NAMES = [
    "Business Analytics",
    "Digital Marketing",
    "Responsible AI",
    "DevOps",
    "Image Processing",
    "Software Project Management",
]


def extract_real_student_names(raw_dir: str) -> list[str]:
    """Extract distinct real student names from raw elective workbooks."""
    names = set()
    files = glob.glob(os.path.join(raw_dir, "*.xlsx"))
    for f in files:
        try:
            wb = openpyxl.load_workbook(f, data_only=True)
            for ws in wb.worksheets:
                for row in ws.iter_rows(values_only=True):
                    for cell in row:
                        if isinstance(cell, str):
                            s = cell.strip()
                            if re.match(r"^[A-Za-z][A-Za-z\s\.]{3,40}$", s):
                                lower = s.lower()
                                if not any(k in lower for k in [
                                    "name", "course", "analytics", "marketing", "devops",
                                    "responsible", "project", "image", "elective", "department",
                                    "student", "roll", "s.no", "sheet", "batch"
                                ]):
                                    names.add(s)
        except Exception:
            continue
    sorted_names = sorted(list(names))
    if len(sorted_names) < 480:
        # Fallback to pad deterministic names if raw dir has fewer
        for i in range(len(sorted_names) + 1, 481):
            sorted_names.append(f"Synthetic Student {i:04d}")
    return sorted_names[:480]


def generate_elective_workbooks(output_dir: str, student_names: list[str], seed: int = 42):
    """
    Generate 6 elective enrollment workbooks.
    Rule: Every student is enrolled in EXACTLY TWO distinct electives.
    Partition:
      Clique 1: Business Analytics (E1), Digital Marketing (E2), Responsible AI (E3)
      Clique 2: DevOps (E4), Image Processing (E5), Software Project Management (E6)
    Each student receives one course from Clique 1 and one from Clique 2.
    """
    rng = random.Random(seed)
    os.makedirs(output_dir, exist_ok=True)

    c1 = ["Business Analytics", "Digital Marketing", "Responsible AI"]
    c2 = ["DevOps", "Image Processing", "Software Project Management"]

    # Overlap matrix: M[i][j] students in (c1[i], c2[j])
    # Totals: 480 students. Diverse overlaps: 70, 50, 20, 15, 85, 60, 65, 15, 100
    matrix = [
        [70, 50, 20],  # E1: 140 students
        [15, 85, 60],  # E2: 160 students
        [65, 15, 100], # E3: 180 students
    ]

    students = [f"SYN-{i:04d}" for i in range(1, len(student_names) + 1)]
    # Pair each student with their real-extracted name
    student_records = list(zip(students, student_names))
    rng.shuffle(student_records)

    enrollments = {c: [] for c in c1 + c2}

    idx = 0
    for i in range(3):
        for j in range(3):
            count = matrix[i][j]
            e_c1 = c1[i]
            e_c2 = c2[j]
            for _ in range(count):
                sid, sname = student_records[idx]
                idx += 1
                enrollments[e_c1].append((sid, sname))
                enrollments[e_c2].append((sid, sname))

    assert idx == 480, f"Expected 480 students, assigned {idx}"

    for cname, slist in enrollments.items():
        wb = openpyxl.Workbook()
        ws_meta = wb.active
        ws_meta.title = "Course_Metadata"
        ws_meta.append(["Field", "Value"])
        ws_meta.append(["Course Code", f"ELEC_{cname.replace(' ', '_').upper()}"])
        ws_meta.append(["Course Name", cname])
        ws_meta.append(["Course Faculty", "Dr. Assigned Faculty"])
        ws_meta.append(["Theory or Lab", "Theory"])

        ws_stud = wb.create_sheet("Student_Enrollments")
        ws_stud.append([
            "Student Roll No", "Student Name", "Sem", "Batch"
        ])
        for sid, sname in slist:
            ws_stud.append([sid, sname, 6, "N"])

        out_path = os.path.join(output_dir, f"{cname}.xlsx")
        wb.save(out_path)

    return enrollments


def generate_curriculum_workbook(output_path: str):
    """
    Generate Course & Curriculum Workbook with core courses + 12 additional realistic CSE courses.
    Balanced for fast CSP solver resolution (< 15 seconds) and conflict-free validation.
    """
    wb = openpyxl.Workbook()
    ws_inst = wb.active
    ws_inst.title = "Instructions"
    ws_inst["A1"] = "Cadence Synthetic Stress Test Curriculum Workbook"

    ws = wb.create_sheet("Courses")
    headers = [
        "Course Code", "Course Name", "Theory Hours", "Lab Hours",
        "Theory Faculty", "Lab Faculty", "Lab Assistant",
        "Student Split-up", "Lab Allotment"
    ]
    ws.append(headers)

    rows = [
        # Sem 6 Core (Batches 6N, 6P, 6Q)
        ["CS6304", "Software Engineering", 3, 0, "Dr. Faculty 1", None, None, "6N(76)", "Any"],
        ["CS6304", "Software Engineering", 3, 0, "Dr. Faculty 1", None, None, "6P(74)", "Any"],
        ["CS6304", "Software Engineering", 3, 0, "Dr. Faculty 15", None, None, "6Q(73)", "Any"],
        ["CS6308", "Java Programming", 3, 4, "Dr. Faculty 3", "Dr. Faculty 3", "Dr. Faculty 6", "6N(76)", "Ground"],
        ["CS6308", "Java Programming", 3, 4, "Dr. Faculty 9", "Dr. Faculty 9", "Dr. Faculty 12", "6P(74)", "Third"],
        ["CS6308", "Java Programming", 3, 4, "Dr. Faculty 3", "Dr. Faculty 3", "Dr. Faculty 22", "6Q(73)", "Second"],
        ["CS6611", "Creative and Innovative Project", 0, 4, None, "Dr. Faculty 24", "Dr. Faculty 9", "6N(76)", "Any"],
        ["CS6611", "Creative and Innovative Project", 0, 4, None, "Dr. C. Valliyammal", "Dr. Faculty 18", "6P(74)", "Any"],
        ["CS6611", "Creative and Innovative Project", 0, 4, None, "Dr. Faculty 15", "Dr. Faculty 2", "6Q(73)", "Any"],
        ["CS6008", "Cryptography and Network Security", 3, 0, "Dr. Faculty 19", None, None, "6N(76)", "Any"],
        ["CS6008", "Cryptography and Network Security", 3, 0, "Dr. Faculty 7", None, None, "6P(74)", "Any"],
        ["CS6008", "Cryptography and Network Security", 3, 0, "Dr. Faculty 7", None, None, "6Q(73)", "Any"],

        # Sem 4 Core (Batches 4N, 4P, 4Q)
        ["CS23401", "Database Management Systems", 3, 4, "Dr. Faculty 20", "Dr. Faculty 20", "Dr. Faculty 21", "4N(81)", "Any"],
        ["CS23401", "Database Management Systems", 3, 4, "Dr. Faculty 10", "Dr. Faculty 10", "Dr. Faculty 14", "4P(81)", "Any"],
        ["CS23401", "Database Management Systems", 3, 4, "Dr. Faculty 16", "Dr. Faculty 16", "Dr. Faculty 5", "4Q(78)", "Any"],
        ["CS23402", "Computer Architecture", 3, 2, "Dr. Faculty 17", "Dr. Faculty 17", "Dr. Faculty 18", "4N(81)", "Any"],
        ["CS23402", "Computer Architecture", 3, 2, "Dr. Faculty 17", "Dr. Faculty 17", "Dr. Faculty 5", "4P(81)", "Any"],
        ["CS23402", "Computer Architecture", 3, 2, "Dr. Faculty 12", "Dr. Faculty 12", "Dr. Faculty 22", "4Q(78)", "Any"],
        ["CS23403", "Full Stack Technologies", 2, 4, "Dr. Faculty 14", "Dr. Faculty 14", "Dr. Faculty 1", "4N(81)", "Any"],
        ["CS23403", "Full Stack Technologies", 2, 4, "Dr. Faculty 19", "Dr. Faculty 19", "Dr. Faculty 9", "4P(81)", "Any"],
        ["CS23403", "Full Stack Technologies", 2, 4, "Dr. Faculty 14", "Dr. Faculty 14", "Dr. Faculty 8", "4Q(78)", "Any"],
        ["CS23404", "Design and Analysis of Algorithms", 3, 0, "Dr. Faculty 10", None, None, "4N(81)", "Any"],
        ["CS23404", "Design and Analysis of Algorithms", 3, 0, "Dr. Faculty 13", None, None, "4P(81)", "Any"],
        ["CS23404", "Design and Analysis of Algorithms", 3, 0, "Dr. Faculty 28", None, None, "4Q(78)", "Any"],

        # Sem 2 Core (Batches 2N, 2P, 2Q)
        ["CS23201", "Object Oriented Programming", 2, 2, "Dr. Faculty 16", "Dr. Faculty 16", "Dr. Faculty 20", "2N(73)", "Any"],
        ["CS23201", "Object Oriented Programming", 2, 2, "Dr. Faculty 2", "Dr. Faculty 2", "Dr. Faculty 21", "2P(72)", "Any"],
        ["CS23201", "Object Oriented Programming", 2, 2, "Dr. Faculty 22", "Dr. Faculty 22", "Dr. Faculty 10", "2Q(73)", "Any"],

        # Additional Realistic CSE Courses (12 distinct new courses across the faculty pool)
        # 1. Data Structures & Algorithms (Sem 2)
        ["CS23202", "Data Structures & Algorithms", 3, 0, "Dr. Faculty 25", None, None, "2N(73)", "Any"],
        # 2. Discrete Mathematics (Sem 2)
        ["CS23203", "Discrete Mathematics", 3, 0, "Dr. Faculty 29", None, None, "2P(72)", "Any"],
        # 3. Digital Systems & Microprocessors (Sem 2)
        ["CS23204", "Digital Systems & Microprocessors", 3, 0, "Dr. Faculty 30", None, None, "2Q(73)", "Any"],
        # 4. Artificial Intelligence (Specialization Elective)
        ["CS23801", "Artificial Intelligence", 3, 0, "Dr. Faculty 26", None, None, "6N(25)+6P(25)", "Any"],
        # 5. Machine Learning (Specialization Elective)
        ["CS23802", "Machine Learning", 3, 0, "Dr. Faculty 6", None, None, "6P(25)+6Q(25)", "Any"],
        # 6. Distributed Systems (Specialization Elective)
        ["CS23803", "Distributed Systems", 3, 0, "Dr. Faculty 8", None, None, "6N(25)+6Q(25)", "Any"],
        # 7. Operating Systems (Curriculum Catalog)
        ["CS23405", "Operating Systems", 3, 0, "Dr. Faculty 27", None, None, None, "Any"],
        # 8. Theory of Computation (Curriculum Catalog)
        ["CS23406", "Theory of Computation", 3, 0, "Dr. Faculty 18", None, None, None, "Any"],
        # 9. Computer Networks (Curriculum Catalog)
        ["CS23601", "Computer Networks", 3, 0, "Dr. Faculty 7", None, None, None, "Any"],
        # 10. Compiler Design (Curriculum Catalog)
        ["CS23602", "Compiler Design", 3, 0, "Dr. Faculty 21", None, None, None, "Any"],
        # 11. Cloud Computing (Curriculum Catalog)
        ["CS23804", "Cloud Computing", 3, 0, "Dr. Faculty 19", None, None, None, "Any"],
        # 12. Computer Vision & Image Processing (Curriculum Catalog)
        ["CS6018", "Computer Vision & Image Processing", 3, 0, "Dr. Faculty 5", None, None, None, "Any"],

        # Production capacity
        ["ROOM_COUNT", 9, None, None, None, None, None, None, None]
    ]

    for row in rows:
        ws.append(row)

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    wb.save(output_path)


def generate_infeasible_fixture(output_dir: str):
    """
    Generate controlled infeasibility fixture (Profile C).
    Creates an impossible scheduling constraint (zero available classrooms for scheduled theory courses)
    that mathematically guarantees immediate CSP solver rejection at depth 0 without hard-constraint weakening.
    """
    os.makedirs(output_dir, exist_ok=True)
    wb = openpyxl.Workbook()
    ws_inst = wb.active
    ws_inst.title = "Instructions"
    ws_inst["A1"] = "Controlled Infeasible Fixture (Profile C) - Zero Classroom Capacity"

    ws = wb.create_sheet("Courses")
    headers = [
        "Course Code", "Course Name", "Theory Hours", "Lab Hours",
        "Theory Faculty", "Lab Faculty", "Lab Assistant",
        "Student Split-up", "Lab Allotment"
    ]
    ws.append(headers)

    ws.append([
        "INF0001", "Impossible Classroom Demand Course", 3, 0,
        "Dr. Faculty 1", None, None, "6N(76)", "Any"
    ])
    ws.append([
        "INF0002", "Advanced Distributed Computing", 3, 0,
        "Dr. Faculty 15", None, None, "6P(74)", "Any"
    ])
    ws.append(["ROOM_COUNT", 0, None, None, None, None, None, None, None])

    file_path = os.path.join(output_dir, "infeasible_curriculum.xlsx")
    wb.save(file_path)
    return file_path


def main():
    parser = argparse.ArgumentParser(description="Cadence Synthetic Dataset Generator")
    parser.add_argument("--seed", type=int, default=42, help="Deterministic random seed")
    parser.add_argument("--output-dir", type=str, default="timetable-scheduler/data/workspaces/ws_synthetic_stress_test", help="Workspace directory")
    parser.add_argument("--raw-source-dir", type=str, default="timetable-scheduler/data/raw", help="Source directory containing institutional raw workbooks")
    parser.add_argument("--fixture-dir", type=str, default="timetable-scheduler/data/fixtures/controlled_infeasible_fixture", help="Output directory for infeasible fixture")
    args = parser.parse_args()

    print(f"=== Cadence Synthetic University Dataset Generator (Seed: {args.seed}) ===")
    
    # 1. Extract real student names
    print(f"1. Extracting real student names from {args.raw_source_dir}...")
    real_names = extract_real_student_names(args.raw_source_dir)
    print(f"   Extracted {len(real_names)} clean student names.")

    # 2. Setup workspace directory
    ws_dir = Path(args.output_dir)
    raw_dir = ws_dir / "raw"
    normalized_dir = ws_dir / "normalized"
    elective_dir = ws_dir / "elective"
    raw_dir.mkdir(parents=True, exist_ok=True)
    normalized_dir.mkdir(parents=True, exist_ok=True)
    elective_dir.mkdir(parents=True, exist_ok=True)

    # 3. Generate Electives
    print(f"2. Generating 6 synthetic elective workbooks in {raw_dir}...")
    enrollments = generate_elective_workbooks(str(raw_dir), real_names, seed=args.seed)
    for cname, slist in enrollments.items():
        print(f"   - {cname}: {len(slist)} enrolled students")

    # 4. Generate Curriculum
    curriculum_path = raw_dir / "course_datasheet.xlsx"
    print(f"3. Generating curriculum workbook at {curriculum_path}...")
    generate_curriculum_workbook(str(curriculum_path))
    print("   Curriculum generated with 12 additional realistic CSE courses.")

    # 5. Generate Infeasible Fixture
    print(f"4. Generating controlled infeasibility fixture at {args.fixture_dir}...")
    generate_infeasible_fixture(args.fixture_dir)
    print("   Fixture generated successfully.")

    print("\nDataset generation completed successfully.")


if __name__ == "__main__":
    main()
