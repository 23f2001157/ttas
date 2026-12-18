#!/usr/bin/env python3
"""
generate_template.py — Generate a Course_Enrollment_Template.xlsx workbook.

Usage:
    generate_template.py [--course-name "Optional Name"] [--output PATH]

The template workbook contains three sheets:
  1. Instructions & Examples
  2. Course_Metadata
  3. Student_Enrollments
"""

import argparse
import os
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
# SCRIPT_DIR = tools/ingest/
# REPO_ROOT  = timetable-scheduler/
REPO_ROOT = os.path.dirname(os.path.dirname(SCRIPT_DIR))
DEFAULT_OUTPUT = os.path.join(
    REPO_ROOT,
    "data", "template", "Course_Enrollment_Template.xlsx"
)

from generate_templates_all import create_elective_template

def main():
    parser = argparse.ArgumentParser(
        description="Generate a Course_Enrollment_Template.xlsx workbook."
    )
    parser.add_argument(
        "--course-code",
        metavar="CODE",
        default="CS45001",
        help="Pre-fill the Course Code field in Course_Metadata sheet.",
    )
    parser.add_argument(
        "--course-name",
        metavar="NAME",
        default="Cloud Infrastructure & DevOps",
        help="Pre-fill the Course Name field in Course_Metadata sheet.",
    )
    parser.add_argument(
        "--faculty",
        metavar="FACULTY",
        default="Dr. Lisa Wang",
        help="Pre-fill the Course Faculty field in Course_Metadata sheet.",
    )
    parser.add_argument(
        "--theory-or-lab",
        metavar="TYPE",
        default="Theory",
        choices=["Theory", "Lab", "Lab Integrated Theory"],
        help="Pre-fill Theory, Lab, or Lab Integrated Theory in Course_Metadata sheet (default: Theory).",
    )
    parser.add_argument(
        "--output",
        metavar="PATH",
        default=DEFAULT_OUTPUT,
        help=f"Output path for the template (default: {DEFAULT_OUTPUT})",
    )
    args = parser.parse_args()
    create_elective_template(
        output_path=args.output,
        course_code=args.course_code,
        course_name=args.course_name,
        faculty=args.faculty,
        theory_or_lab=args.theory_or_lab,
    )

if __name__ == "__main__":
    main()
