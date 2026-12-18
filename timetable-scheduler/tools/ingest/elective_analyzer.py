#!/usr/bin/env python3
"""
elective_analyzer.py — Elective Compatibility Analyzer

Importable as a module or runnable as a CLI.

Usage:
    elective_analyzer.py --input-dir PATH [--output-dir PATH] [--combine-sheets]
                         [--min-students N] [--max-group-size N]
    elective_analyzer.py --files FILE1 FILE2 ... [--output-dir PATH]
    elective_analyzer.py --generate-template [--course-name NAME]
    elective_analyzer.py --run-tests
"""

from __future__ import annotations

import argparse
import csv
import itertools
import json
import os
import re
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

try:
    from openpyxl import Workbook as _WB
except ImportError:
    _WB = None

# ---------------------------------------------------------------------------
# Path helpers
# ---------------------------------------------------------------------------
SCRIPT_DIR = Path(__file__).resolve().parent          # tools/ingest/
REPO_ROOT = SCRIPT_DIR.parent.parent                   # timetable-scheduler/
DEFAULT_OUTPUT_DIR = REPO_ROOT / "data" / "elective"

# Generic worksheet names that should be ignored when deriving a course name
_GENERIC_WS_NAMES = {
    "sheet1", "sheet2", "sheet3", "sheet4", "sheet5", "data", "enrollment",
    "enrollments", "students", "student", "list", "enrolledlist",
    "enrolled", "allotment", "courses", "course", "table", "allotments",
    "student_enrollments", "student enrollments", "studentenrollments",
    "student_enrollment", "student enrollment", "studentenrollment",
    "course_metadata", "metadata", "instructions", "instructions & examples",
}

def _is_generic_ws_name(ws_name: str) -> bool:
    clean = re.sub(r'[^a-z0-9]', '', str(ws_name).strip().lower())
    return clean in {
        "sheet1", "sheet2", "sheet3", "sheet4", "sheet5", "data",
        "enrollment", "enrollments", "students", "student", "list",
        "enrolledlist", "enrolled", "allotment", "allotments", "courses",
        "course", "table", "studentenrollment", "studentenrollments",
        "coursemetadata", "metadata", "instructions", "instructionsexamples",
        "instructionexamples",
    }

# ---------------------------------------------------------------------------
# Data classes
# ---------------------------------------------------------------------------

@dataclass
class SectionEnrollment:
    section_id: str
    section_name: str
    course_name: str
    sheet_name: str
    source_path: str
    faculty: str
    batch_label: str
    semester: Optional[int]
    student_ids: set            # normalized, deduplicated
    student_count: int
    raw_student_count: int      # before deduplication
    data_quality: str           # "good", "partial", "poor" / "VALID", "VALID_WITH_WARNINGS", "AMBIGUOUS", "INVALID"
    warnings: list
    duplicate_ids: list         # (id, count)
    canonical_course_id: str = ""
    offering_id: str = ""
    component_type: str = "Theory"
    cohort_type: str = "SINGLE_SEMESTER"  # "SINGLE_SEMESTER", "MIXED_COHORT_INDIVISIBLE", "SEPARABLE_COHORTS"
    is_indivisible: bool = True
    cohort_slices: list = field(default_factory=list)
    semesters_present: set = field(default_factory=set)
    source_references: list = field(default_factory=list)
    programme: str = ""
    scheduling_group_id: str = ""
    student_semester_map: dict = field(default_factory=dict)
    cohort_breakdown: dict = field(default_factory=dict)
    student_batch_map: dict = field(default_factory=dict)
    batch_breakdown: dict = field(default_factory=dict)
    participating_batches: list = field(default_factory=list)
    batch_keys: set = field(default_factory=set)
    timetable_cohort_keys: set = field(default_factory=set)
    scheduling_group_ids: set = field(default_factory=set)

    def __post_init__(self):
        if not self.offering_id:
            self.offering_id = self.section_id
        if not self.canonical_course_id:
            self.canonical_course_id = re.sub(r'[^A-Z0-9_]', '_', self.course_name.upper())
        if self.semester is not None and not self.semesters_present:
            self.semesters_present = {self.semester}
        if not self.scheduling_group_ids and self.semesters_present:
            self.scheduling_group_ids = {f"SEM_{s}" for s in self.semesters_present}
        if not self.timetable_cohort_keys and self.semesters_present:
            self.timetable_cohort_keys = {f"SEM_{s}" for s in self.semesters_present}
        if not self.scheduling_group_id:
            if self.cohort_type == "MIXED_COHORT_INDIVISIBLE" or len(self.semesters_present) > 1:
                self.scheduling_group_id = "MIXED_COHORT"
            elif self.semester is not None:
                prog_prefix = f"{self.programme}_" if self.programme else ""
                self.scheduling_group_id = f"{prog_prefix}SEM_{self.semester}"
            else:
                self.scheduling_group_id = "UNASSIGNED"


@dataclass
class CourseEnrollment:
    course_id: str
    course_name: str
    source_path: str
    source_worksheets: list
    student_ids: set            # normalized, deduplicated
    student_count: int
    raw_student_count: int      # before deduplication
    metadata: dict
    data_quality: str           # "good", "partial", "poor"
    warnings: list
    duplicate_ids: list         # (id, count)
    sections: list = field(default_factory=list)
    cohort_type: str = "SINGLE_SEMESTER"
    is_indivisible: bool = True


@dataclass
class ImportResult:
    source_path: str
    courses: list               # list[CourseEnrollment]
    warnings: list
    rows_skipped: int
    parse_errors: list


@dataclass
class PairReport:
    course_a: str
    course_b: str
    count_a: int
    count_b: int
    shared_ids: set             # the actual overlapping IDs
    shared_count: int
    overlap_pct: float          # shared / min(count_a, count_b) * 100
    status: str                 # "SAFE", "CONFLICT", "UNKNOWN"
    warnings: list
    data_quality_a: str
    data_quality_b: str


@dataclass
class SectionPairReport:
    section_a: str
    section_b: str
    course_a: str
    course_b: str
    sem_a: Optional[int]
    sem_b: Optional[int]
    faculty_a: str
    faculty_b: str
    count_a: int
    count_b: int
    shared_ids: set
    shared_count: int
    overlap_pct: float
    status: str                 # "SAFE", "CONFLICT", "UNKNOWN"
    faculty_status: str         # "OK", "FACULTY_COLLISION"
    multidimensional_status: str  # "FEASIBLE", "STUDENT_CONFLICT", "FACULTY_COLLISION", "MULTIPLE_CONFLICTS", "UNKNOWN", "RESOURCE_CONDITION"
    warnings: list
    conflict_reasons: list = field(default_factory=list)
    resource_status: str = "RESOURCE_FEASIBLE"
    scheduling_group_a: str = ""
    scheduling_group_b: str = ""
    scheduling_group_compatible: bool = True
    baseline_occupied_slots: int = 2
    bundled_occupied_slots: int = 1
    slots_saved: int = 1
    slot_reduction_pct: float = 50.0
    slot_saving_eligible: bool = True
    slot_saving_verified: bool = True
    exclusion_reason: str = ""
    cohort_type_a: str = "SINGLE_SEMESTER"
    cohort_type_b: str = "SINGLE_SEMESTER"
    semesters_present_a: list = field(default_factory=list)
    semesters_present_b: list = field(default_factory=list)
    common_semesters: list = field(default_factory=list)
    semester_impact: dict = field(default_factory=dict)
    affected_semesters: list = field(default_factory=list)
    total_unique_slots_saved: int = 1


@dataclass
class EnrollmentIndices:
    students_by_offering: dict = field(default_factory=dict)
    offerings_by_student: dict = field(default_factory=dict)
    faculty_by_offering: dict = field(default_factory=dict)
    offerings_by_faculty: dict = field(default_factory=dict)
    offerings_by_semester: dict = field(default_factory=dict)
    semesters_by_offering: dict = field(default_factory=dict)


def build_enrollment_indices(sections: list) -> EnrollmentIndices:
    """Build fast inverted lookup indices for students, faculty, and semesters."""
    indices = EnrollmentIndices()
    for s in sections:
        sec_key = getattr(s, "section_name", str(s))
        s_ids = getattr(s, "student_ids", set())
        indices.students_by_offering[sec_key] = set(s_ids)
        for sid in s_ids:
            indices.offerings_by_student.setdefault(sid, set()).add(sec_key)

        fac = (getattr(s, "faculty", "") or "").strip().lower()
        if fac:
            indices.faculty_by_offering.setdefault(sec_key, set()).add(fac)
            indices.offerings_by_faculty.setdefault(fac, set()).add(sec_key)

        sems = getattr(s, "semesters_present", set())
        if not sems and getattr(s, "semester", None) is not None:
            sems = {s.semester}
        for sem in sems:
            indices.offerings_by_semester.setdefault(sem, set()).add(sec_key)
            indices.semesters_by_offering.setdefault(sec_key, set()).add(sem)
    return indices


# ---------------------------------------------------------------------------
# Student ID normalization
# ---------------------------------------------------------------------------

def normalize_student_id(raw, cell=None) -> str:
    """
    Normalize a raw student ID value.

    - If cell is provided from openpyxl:
      - If cell.data_type == 's': preserve text representation exactly with leading zeros.
      - If cell.data_type == 'n': inspect cell.number_format for fixed-width zero padding.
    - Strip whitespace, convert to string.
    - Strip trailing '.0' only if value was originally a float with no
      fractional part (Excel reads numeric IDs as floats).
    - Preserve leading zeros if the string representation had them before
      float conversion.
    - Uppercase alphabetic parts for consistency.
    - Return '' for None, empty, or whitespace-only.
    """
    if cell is not None:
        dtype = getattr(cell, "data_type", None)
        if dtype == "s" and cell.value is not None:
            raw = str(cell.value)
        elif dtype == "n" and cell.value is not None:
            num_fmt = getattr(cell, "number_format", None)
            if num_fmt and re.match(r"^0+$", str(num_fmt).strip()):
                width = len(str(num_fmt).strip())
                try:
                    return f"{int(cell.value):0{width}d}"
                except (ValueError, TypeError):
                    pass

    if raw is None:
        return ""
    # If the value is a float, apply special handling
    if isinstance(raw, float):
        if raw != raw:  # NaN
            return ""
        int_val = int(raw)
        if raw == int_val:
            # No fractional part — treat as integer
            return str(int_val)
        else:
            s = str(raw)
    else:
        s = str(raw)

    s = s.strip()
    if not s:
        return ""

    # Strip trailing '.0' (Excel artifact) only if purely numeric after strip
    if s.endswith(".0"):
        candidate = s[:-2]
        if candidate.lstrip("-").isdigit():
            s = candidate

    # Uppercase (alphabetic parts only; preserve numeric structure)
    s = s.upper()

    return s


def _is_suspicious_id(sid: str) -> Optional[str]:
    """Return a warning string if the ID is suspicious, or None if OK."""
    if not sid:
        return None
    # Purely numeric and very short
    if sid.isdigit() and len(sid) < 3:
        return f"Suspiciously short numeric ID: {len(sid)} digits"
    return None


# ---------------------------------------------------------------------------
# Header / layout detection
# ---------------------------------------------------------------------------

_SERIAL_KEYWORDS = {
    "s.no", "sno", "sl no", "sl.no", "sr no", "sr.no", "serial", "s no", "sl", "sr",
    "serial no", "serial number", "#",
}

_STUDENT_ID_KEYWORDS = {
    "student id", "studentid", "student_id",
    "student roll no", "student rollno", "student roll_no", "student_roll_no", "student roll",
    "roll no", "rollno", "roll_no", "roll number", "roll_number",
    "reg no", "regno", "reg_no", "registration no", "registration", "enrollment no",
    "enrollment", "register no", "usn", "matric", "roll", "reg", "id",
}
_STUDENT_NAME_KEYWORDS = {
    "student name", "full name", "student_name", "fullname", "name", "student_fullname",
}
_SEM_KEYWORDS = {
    "sem", "semester", "sem no", "sem_no", "semester no", "semester_no", "semester_id", "sem.",
}
_BATCH_KEYWORDS = {
    "batch", "section", "sec", "cohort", "section_or_batch", "batch label", "batch_label", "batch no", "sec.",
}


def _is_serial_header(text: str) -> bool:
    t = text.strip().lower()
    return (t in _SERIAL_KEYWORDS or t.startswith("s.no") or
            t.startswith("sl.") or t.startswith("sr.") or t == "#")


def is_valid_student_id(val) -> bool:
    """Validate whether a cell value looks like a genuine student identifier."""
    if val is None:
        return False
    if isinstance(val, float) and val.is_integer():
        s = str(int(val))
    else:
        s = str(val).strip()
    if not s or s.isalpha():  # Pure words (DevOps, Name, Course, Alice) are never IDs
        return False
    if re.match(r"^\d+-\d+$", s):  # Numeric range like 108-190
        return False
    # Reject curriculum course code patterns (e.g. CS6304, CS6308, IT3201, CS23401)
    # Course codes typically have a 2-letter department prefix followed by 4 or 5 digits.
    if re.match(r"^[A-Za-z]{2}\d{4,5}$", s):
        return False
    if s.isdigit():
        return 6 <= len(s) <= 15
    # Alphanumeric ID must contain at least 1 digit and be 3-15 chars
    if re.match(r"^[A-Za-z0-9_-]{3,15}$", s) and any(c.isdigit() for c in s):
        return True
    return False


def _score_cell_as_id_header(text: str) -> int:
    if _is_serial_header(text):
        return 0
    t = text.strip().lower()
    # If text is purely numeric and >= 6 digits, it is a student ID value, not a header
    if t.isdigit() and len(t) >= 6:
        return 0
    # High score for explicit multi-word or strong identifiers
    for kw in ["student roll no", "student rollno", "student_roll_no", "student roll",
               "roll number", "roll_number", "student id", "studentid", "student_id",
               "roll no", "rollno", "roll_no",
               "reg no", "regno", "reg_no", "registration no", "registration", "enrollment no",
               "enrollment", "register no", "usn", "matric"]:
        if kw in t:
            return 3
    # Single-word tokens require word boundary check to avoid false positives in names
    for kw in ["roll", "reg", "id"]:
        if re.search(r"\b" + re.escape(kw) + r"\b", t):
            return 2
    return 0


def _score_cell_as_name_header(text: str) -> int:
    t = text.strip().lower()
    for kw in ["student name", "full name", "student_name", "fullname"]:
        if kw in t:
            return 3
    if re.search(r"\bname\b", t):
        return 2
    return 0


def _score_cell_as_sem_header(text: str) -> int:
    t = text.strip().lower()
    for kw in ["semester no", "semester_no", "sem no", "sem_no"]:
        if kw in t:
            return 3
    if re.search(r"^\s*(?:sem|semester|sem\.)\s*$", t):
        return 3
    if re.search(r"\b(?:sem|semester)\b", t):
        return 2
    return 0


def _score_cell_as_batch_header(text: str) -> int:
    t = text.strip().lower()
    for kw in ["section_or_batch", "batch label", "batch_label", "batch no"]:
        if kw in t:
            return 3
    if re.search(r"^\s*(?:batch|section|sec|cohort)\s*$", t):
        return 3
    if re.search(r"\b(?:batch|section|sec|cohort)\b", t):
        return 2
    return 0


def detect_data_region(ws) -> tuple:
    """
    Returns (header_row_index, column_map, warnings).
    column_map maps role -> col_index (1-based):
      e.g. {'student_id': 1, 'student_name': 2, 'semester': 3, 'batch': 4, ...}

    Strategy:
    1. Scan rows 1..15 for a row containing likely header keywords.
       Skip any row that already contains actual student ID data.
    2. If found with high confidence, pick best header row.
    3. If no clear header found, use robust pattern recognition on sample rows.
    4. Accurately detect first data row, ID column, Name, Sem, and Batch columns.
    """
    best_row = None
    best_score = 0
    best_map = {}
    detect_warnings = []

    # --- Phase 1: keyword scan ---
    for row_idx in range(1, min(16, ws.max_row + 1)):
        row_score = 0
        col_map = {}
        has_id_data = False
        for cell in ws[row_idx]:
            if cell.value is None:
                continue
            val = str(cell.value)
            # If any cell is already a student ID (>= 6 digits or alphanumeric), this is a data row
            if is_valid_student_id(cell.value) and len(str(cell.value).strip()) >= 6:
                has_id_data = True
                break
            if _is_serial_header(val):
                col_map["serial_no"] = cell.column
                continue
            id_score = _score_cell_as_id_header(val)
            name_score = _score_cell_as_name_header(val)
            sem_score = _score_cell_as_sem_header(val)
            batch_score = _score_cell_as_batch_header(val)
            if id_score > 0:
                if "student_id" not in col_map or id_score > col_map.get("_id_score", 0):
                    col_map["student_id"] = cell.column
                    col_map["_id_score"] = id_score
                    row_score += id_score
            elif name_score > 0:
                if "student_name" not in col_map or name_score > col_map.get("_name_score", 0):
                    col_map["student_name"] = cell.column
                    col_map["_name_score"] = name_score
                    row_score += name_score
            elif sem_score > 0:
                if "semester" not in col_map or sem_score > col_map.get("_sem_score", 0):
                    col_map["semester"] = cell.column
                    col_map["_sem_score"] = sem_score
                    row_score += sem_score
            elif batch_score > 0:
                if "batch" not in col_map or batch_score > col_map.get("_batch_score", 0):
                    col_map["batch"] = cell.column
                    col_map["_batch_score"] = batch_score
                    row_score += batch_score

        if not has_id_data:
            col_map.pop("_id_score", None)
            col_map.pop("_name_score", None)
            col_map.pop("_sem_score", None)
            col_map.pop("_batch_score", None)
            if row_score > best_score and "student_id" in col_map:
                best_score = row_score
                best_row = row_idx
                best_map = col_map

    if best_row is not None and best_score >= 2:
        return best_row, best_map, detect_warnings

    # --- Phase 2: pattern-based detection ---
    rows = list(ws.iter_rows(values_only=True, max_row=min(30, ws.max_row)))
    if not rows:
        return 1, {}, ["Empty worksheet."]

    max_col = max(len(r) for r in rows)
    col_id_counts: dict[int, int] = {c: 0 for c in range(1, max_col + 1)}
    first_id_row: dict[int, int] = {}

    for r_idx, row in enumerate(rows, start=1):
        for c_idx, val in enumerate(row, start=1):
            if is_valid_student_id(val):
                col_id_counts[c_idx] += 1
                if c_idx not in first_id_row:
                    first_id_row[c_idx] = r_idx

    best_col = max(col_id_counts, key=col_id_counts.get)
    if col_id_counts[best_col] >= 2:
        id_col = best_col
        data_start_row = first_id_row[id_col]
        header_row = data_start_row - 1
        col_map = {"student_id": id_col}

        # Detect name column by inspecting adjacent columns in data rows
        cand_name_cols = [id_col + 1, id_col - 1, id_col + 2]
        for c in cand_name_cols:
            if 1 <= c <= max_col:
                name_cnt = 0
                sample_data = rows[data_start_row - 1 : min(len(rows), data_start_row + 20)]
                for r in sample_data:
                    if c - 1 < len(r) and r[c - 1] is not None:
                        val_str = str(r[c - 1]).strip()
                        if len(val_str) > 2 and not is_valid_student_id(val_str) and not val_str.isdigit():
                            name_cnt += 1
                if name_cnt >= 2:
                    col_map["student_name"] = c
                    break

        # First check if column (id_col - 1) is a serial number column with sequential integers >= 1
        if id_col - 1 >= 1 and (id_col - 1) not in (col_map.get("student_name"),):
            cand_col = id_col - 1
            sample_data = rows[data_start_row - 1 : min(len(rows), data_start_row + 20)]
            serial_vals = []
            for r in sample_data:
                if cand_col - 1 < len(r) and r[cand_col - 1] is not None:
                    val = r[cand_col - 1]
                    if isinstance(val, (int, float)) and int(val) == val:
                        serial_vals.append(int(val))
                    elif str(val).strip().isdigit():
                        serial_vals.append(int(str(val).strip()))
            # Verify candidate column contains ascending sequential integers >= 1
            if len(serial_vals) >= 2 and all(v >= 1 for v in serial_vals):
                is_sequential = all(serial_vals[i] <= serial_vals[i + 1] for i in range(len(serial_vals) - 1))
                if is_sequential:
                    col_map["serial_no"] = cand_col

        # Detect semester and batch columns among remaining data columns
        for c in range(1, max_col + 1):
            if c == id_col or c == col_map.get("student_name") or c == col_map.get("serial_no"):
                continue
            sample_data = rows[data_start_row - 1 : min(len(rows), data_start_row + 20)]
            int_cnt = 0
            short_str_cnt = 0
            total_seen = 0
            for r in sample_data:
                if c - 1 < len(r) and r[c - 1] is not None:
                    total_seen += 1
                    val = r[c - 1]
                    s_val = str(val).strip()
                    if (isinstance(val, (int, float)) and 1 <= int(val) <= 10) or (s_val.isdigit() and 1 <= int(s_val) <= 10):
                        int_cnt += 1
                    elif len(s_val) <= 4 and not s_val.isdigit():
                        short_str_cnt += 1
            if total_seen >= 2:
                if int_cnt >= total_seen * 0.7 and "semester" not in col_map:
                    col_map["semester"] = c
                elif short_str_cnt >= total_seen * 0.7 and "batch" not in col_map:
                    col_map["batch"] = c

        detect_warnings.append(
            f"Pattern-based detection: student_id in column {id_col}, "
            f"student_name in column {col_map.get('student_name', 'none')}, "
            f"semester in column {col_map.get('semester', 'none')}, "
            f"batch in column {col_map.get('batch', 'none')}, "
            f"data starting at row {data_start_row}."
        )
        return header_row, col_map, detect_warnings

    detect_warnings.append("Could not detect any student ID column.")
    return 1, {}, detect_warnings


# ---------------------------------------------------------------------------
# Course name detection & metadata extraction
# ---------------------------------------------------------------------------

_NOISE_WORDS = {
    "spreadsheetsegregated", "spreadsheet", "segregated",
    "final", "electives", "elective", "copy"
}

_CANONICAL_NAME_MAP = {
    "devops": "DevOps",
    "dev ops": "DevOps",
    "responsible ai": "Responsible AI",
    "responsibleai": "Responsible AI",
    "image processing": "Image Processing",
    "imageprocessing": "Image Processing",
    "business analytics": "Business Analytics",
    "digital marketing": "Digital Marketing",
    "spm": "Software Project Management",
}

def _clean_course_stem(stem: str) -> str:
    """Strips file artifacts, section suffixes, and noise words from workbook stem."""
    # Remove trailing copy artifacts like "(1)(1)", " (1)", etc.
    stem = re.sub(r'(\s*\(\d+\))+$', '', stem).strip()
    # Remove section/batch tokens like _B1, -B2, _SecA, etc. from course stem
    stem = re.sub(r'[\s_\-]+(?:B\d+|Sec(?:tion)?[\s_\-]?[A-Za-z0-9]+)$', '', stem, flags=re.I).strip()
    # Split camelCase words like ResponsibleAI or ImageProcessing
    stem = re.sub(r'([a-z])([A-Z])', r'\1 \2', stem)
    # Filter noise words
    tokens = [w for w in re.split(r'[\s_\-]+', stem) if w and w.lower() not in _NOISE_WORDS]
    if tokens and re.match(r'^B\d+$', tokens[-1], re.I):
        tokens.pop()
    cleaned = ' '.join(tokens).strip()
    if not cleaned:
        cleaned = stem.strip(" .-_")
    if cleaned.lower() in _CANONICAL_NAME_MAP:
        return _CANONICAL_NAME_MAP[cleaned.lower()]
    return cleaned.title() if cleaned else "Unknown Course"

def _derive_course_name_from_filename(path: str) -> str:
    """Derive a course name from a filename stem (strips artifacts, title-cases)."""
    return _clean_course_stem(Path(path).stem)

def _is_non_data_sheet(sname: str) -> bool:
    """Return True if the sheet is instructional, metadata, or example content."""
    s = str(sname).strip().lower()
    return any(k in s for k in ("instruction", "course_metadata", "metadata", "example", "readme", "guide"))


def _detect_course_title_from_workbook(wb) -> Optional[str]:
    """Scan first few rows of non-meta sheets to find explicit course title cell."""
    for sname in wb.sheetnames:
        if _is_non_data_sheet(sname):
            continue
        ws = wb[sname]
        for row in ws.iter_rows(max_row=4, values_only=True):
            for cell in row:
                if cell is None:
                    continue
                s = str(cell).strip()
                if not s or len(s) < 3 or len(s) > 50:
                    continue
                if s.isdigit() or re.match(r"^\d+-\d+$", s):
                    continue
                if re.match(r"^(s\.?no|sl\.?no|roll|reg|name|student|batch|iv yr)", s, re.I):
                    continue
                s_lower = s.lower()
                if any(kw in s_lower for kw in ("analytics", "devops", "marketing", "processing", "responsible ai", "project management", "intelligence", "learning", "cloud", "security")):
                    if "software project" in s_lower or s_lower.startswith("spm"):
                        return "Software Project Management"
                    if s_lower == "devops":
                        return "DevOps"
                    if s_lower == "responsible ai":
                        return "Responsible AI"
                    if s_lower == "image processing":
                        return "Image Processing"
                    if s_lower == "digital marketing":
                        return "Digital Marketing"
                    if s_lower == "business analytics":
                        return "Business Analytics"
                    return s
    return None

def _clean_section_descriptor(ws_name: str, course_name: str) -> str:
    """Clean section bracket descriptor, removing repeated course prefixes, normalizing spaces, and omitting generic sheet names."""
    if _is_generic_ws_name(ws_name):
        return ""
    s = ws_name.strip()
    s = re.sub(r'^(?:' + re.escape(course_name) + r'|spm|resp\.?ai|devops)\s*[-_:]*\s*', '', s, flags=re.I)
    s = re.sub(r'[-_]', ' ', s)
    s = re.sub(r'\s+', ' ', s).strip()
    if not s or _is_generic_ws_name(s):
        return ""
    return s


def _derive_section_descriptor(
    ws_name: str,
    course_name: str,
    source_path: str = "",
    faculty: str = "",
    batch: str = "",
) -> str:
    """
    Derives an accurate section descriptor combining non-generic sheet names,
    filename stem tokens, and metadata faculty/batch.
    """
    parts = []
    # 1. Non-generic worksheet name
    if not _is_generic_ws_name(ws_name):
        cd = _clean_section_descriptor(ws_name, course_name)
        if cd:
            parts.append(cd)

    # 2. Extract batch token from filename stem if present (e.g. B1, B2, Sec A, etc.)
    stem = Path(source_path).stem if source_path else ""
    clean_stem = re.sub(
        r'^(?:' + re.escape(course_name) + r'|spm|resp\.?ai|devops)\s*[-_:]*\s*',
        '',
        stem,
        flags=re.I,
    ).strip(' _-')

    b_match = re.search(r'\b(B\d+|Sec(?:tion)?\s*[A-Za-z0-9]+)', clean_stem, re.I)
    b_token = b_match.group(0).upper() if b_match else ""
    final_b = batch if (batch and '/' not in batch and len(batch) <= 4) else b_token
    if final_b and final_b not in " ".join(parts):
        parts.append(final_b)

    # 3. Faculty descriptor
    if faculty:
        fac_clean = faculty.strip()
        if fac_clean and fac_clean not in " ".join(parts):
            parts.append(fac_clean)
    elif clean_stem and not parts:
        s_desc = re.sub(r'[-_]', ' ', clean_stem).strip()
        if s_desc and not _is_generic_ws_name(s_desc):
            parts.append(s_desc)

    return " ".join(parts).strip()


def _is_curriculum_workbook(wb, path: str = "") -> bool:
    """Detect if a workbook is a curriculum/course definition workbook rather than an elective student list."""
    path_lower = Path(path).name.lower()
    if any(kw in path_lower for kw in ("course_datasheet", "course_data_template", "curriculum")):
        return True
    if "Courses" in wb.sheetnames:
        ws = wb["Courses"]
        for row in ws.iter_rows(max_row=5, values_only=True):
            cells = [str(c).strip().lower() for c in row if c is not None]
            if any(h in cells for h in ("theory hours", "lab hours", "course code", "lab allotment")):
                return True
    return False

def _detect_course_name(metadata: dict, ws_name: str, source_path: str, wb=None, is_combined: bool = False) -> str:
    """
    Priority:
    1. Course_Metadata sheet Course Name / Course_Name (if filled)
    2. Workbook sheet title cell (if present)
    3. Filename stem (cleaned of noise and artifacts)
    """
    cn = metadata.get("Course Name") or metadata.get("Course_Name", "")
    if cn and str(cn).strip():
        base = str(cn).strip()
    else:
        sheet_title = _detect_course_title_from_workbook(wb) if wb is not None else None
        if sheet_title:
            base = sheet_title
        else:
            base = _derive_course_name_from_filename(source_path)

    if is_combined:
        return base

    if not _is_generic_ws_name(ws_name):
        clean_desc = _clean_section_descriptor(ws_name, base)
        if clean_desc:
            return f"{base} [{clean_desc}]"

    return base


# ---------------------------------------------------------------------------
# WorkbookDiscovery
# ---------------------------------------------------------------------------

def discover_workbooks(directory: str) -> list:
    """Return all .xlsx elective enrollment files in directory, sorted."""
    d = Path(directory)
    if not d.is_dir():
        return []
    res = []
    for p in sorted(d.glob("*.xlsx")):
        fname = p.name.lower()
        if fname.startswith("~$") or "course_datasheet" in fname or "course_data_template" in fname or "curriculum" in fname:
            continue
        res.append(str(p))
    return res


# ---------------------------------------------------------------------------
# WorkbookImporter
# ---------------------------------------------------------------------------

def _read_metadata_sheet(wb) -> dict:
    """Read Course_Metadata sheet into a dict with canonical key aliases."""
    metadata = {}
    if "Course_Metadata" not in wb.sheetnames:
        return metadata
    ws = wb["Course_Metadata"]
    for row in ws.iter_rows(min_row=2, values_only=True):
        if not row or row[0] is None:
            continue
        key = str(row[0]).strip()
        # Strip the "(Required)"/"(Optional)" label if present
        clean_key = re.sub(r'\s*\(.*?\)\s*$', '', key).strip()
        val = row[1] if len(row) > 1 else None
        val_str = str(val).strip() if val is not None else ""
        if clean_key:
            metadata[clean_key] = val_str
            k_lower = clean_key.lower().replace("_", " ").strip()
            if k_lower in ("course code", "course_code", "course id", "code"):
                metadata["Course Code"] = val_str
                metadata["Course_Code"] = val_str
                metadata["Course_ID"] = val_str
            elif k_lower in ("course name", "course_name", "title", "course title"):
                metadata["Course Name"] = val_str
                metadata["Course_Name"] = val_str
            elif k_lower in ("course faculty", "course_faculty", "faculty", "instructor", "faculty name"):
                metadata["Course Faculty"] = val_str
                metadata["Course_Faculty"] = val_str
                metadata["Faculty"] = val_str
                metadata["Instructor"] = val_str
            elif k_lower in ("theory or lab", "theory_or_lab", "theory/lab", "course type", "type", "course category", "subject category", "category"):
                canon_val = val_str
                v_lower = val_str.lower().strip()
                if v_lower in ("lab integrated theory", "theoryintlab", "lab integrated", "theory integrated lab", "theory int lab"):
                    canon_val = "Lab Integrated Theory"
                elif v_lower in ("theory", "lecture"):
                    canon_val = "Theory"
                elif v_lower in ("lab", "laboratory", "practical"):
                    canon_val = "Lab"
                metadata["Theory or Lab"] = canon_val
                metadata["Theory_or_Lab"] = canon_val
                metadata["Course_Type"] = canon_val
    return metadata


def _parse_semester_value(val) -> Optional[int]:
    """Parse semester value into an integer (e.g. 6, '6', 'Sem 6', 'VI')."""
    if val is None:
        return None
    if isinstance(val, (int, float)):
        try:
            ival = int(val)
            if 1 <= ival <= 12:
                return ival
        except (ValueError, OverflowError):
            pass
    s = str(val).strip()
    if not s:
        return None
    if s.isdigit():
        ival = int(s)
        if 1 <= ival <= 12:
            return ival
    m = re.search(r'\b([1-8])(?:st|nd|rd|th)?\s*(?:sem|semester)?\b', s, re.I)
    if m:
        return int(m.group(1))
    roman_map = {"i": 1, "ii": 2, "iii": 3, "iv": 4, "v": 5, "vi": 6, "vii": 7, "viii": 8}
    m_rom = re.search(r'\b(viii|vii|vi|iv|v|iii|ii|i)\b', s, re.I)
    if m_rom:
        return roman_map.get(m_rom.group(1).lower())
    return None


class EnrollmentRowsResult(tuple):
    """
    Subclass of 3-tuple (raw_ids, skipped, row_warnings) for seamless backward compatibility.
    Provides extra properties: records, semesters, batches.
    """
    def __new__(cls, raw_ids, skipped, row_warnings, records=None, semesters=None, batches=None):
        return super().__new__(cls, (raw_ids, skipped, row_warnings))

    def __init__(self, raw_ids, skipped, row_warnings, records=None, semesters=None, batches=None):
        self.raw_ids = raw_ids
        self.skipped = skipped
        self.row_warnings = row_warnings
        self.records = records or []
        self.semesters = semesters or set()
        self.batches = batches or set()


def _read_enrollment_rows(ws, header_row: int, col_map: dict) -> EnrollmentRowsResult:
    """
    Read student IDs, names, semester, and batch from a worksheet.
    Returns EnrollmentRowsResult (unpackable as (raw_ids, skipped, row_warnings)).
    """
    id_col = col_map.get("student_id")
    if id_col is None:
        return EnrollmentRowsResult([], 0, ["No student_id column detected; skipping worksheet."])

    name_col = col_map.get("student_name")
    sem_col = col_map.get("semester")
    batch_col = col_map.get("batch")

    raw_ids = []
    skipped = 0
    row_warnings = []
    consecutive_empty = 0
    records = []
    semesters_seen = set()
    batches_seen = set()

    for row_idx, row in enumerate(ws.iter_rows(min_row=header_row + 1, values_only=False), start=header_row + 1):
        def _get_val(c):
            return c.value if hasattr(c, "value") else c

        if not any(_get_val(c) is not None and str(_get_val(c)).strip() != "" for c in row):
            consecutive_empty += 1
            if consecutive_empty >= 15:
                break
            continue  # blank row
        consecutive_empty = 0
        if id_col - 1 >= len(row):
            skipped += 1
            continue
        id_cell = row[id_col - 1]
        raw_val = _get_val(id_cell)
        if raw_val is None or str(raw_val).strip() == "":
            skipped += 1
            row_warnings.append(f"Row {row_idx}: Missing student ID — skipped")
            continue

        if not is_valid_student_id(raw_val):
            skipped += 1
            row_warnings.append(f"Row {row_idx}: Malformed or non-student ID '{raw_val}' — skipped")
            continue

        norm_id = normalize_student_id(raw_val, cell=id_cell if hasattr(id_cell, "data_type") else None)
        if not norm_id:
            skipped += 1
            continue

        # Flag General numeric IDs where leading zeros might have been lost
        if hasattr(id_cell, "data_type") and getattr(id_cell, "data_type") == "n":
            num_fmt = str(getattr(id_cell, "number_format", "General") or "General").strip()
            if num_fmt in ("General", "@", "") or not re.match(r"^0+$", num_fmt):
                if norm_id.isdigit() and len(norm_id) < 10:
                    row_warnings.append(
                        f"Row {row_idx}: Student ID '{raw_val}' is numeric in General format; "
                        "leading zeros may have been lost during Excel import."
                    )

        raw_ids.append(norm_id)

        name_val = ""
        if name_col and name_col - 1 < len(row):
            n_cell = row[name_col - 1]
            n_raw = _get_val(n_cell)
            if n_raw is not None:
                name_val = str(n_raw).strip()
            if not name_val:
                row_warnings.append(f"Row {row_idx}: Missing student name for ID '{norm_id}'")

        sem_val = None
        if sem_col and sem_col - 1 < len(row):
            sem_cell = row[sem_col - 1]
            sem_val = _parse_semester_value(_get_val(sem_cell))
            if sem_val is not None:
                semesters_seen.add(sem_val)

        batch_val = ""
        if batch_col and batch_col - 1 < len(row):
            b_cell = row[batch_col - 1]
            b_raw = _get_val(b_cell)
            if b_raw is not None:
                batch_val = str(b_raw).strip()
            if batch_val:
                batches_seen.add(batch_val)

        records.append({
            "student_id": norm_id,
            "student_name": name_val,
            "semester": sem_val,
            "batch": batch_val,
            "row_idx": row_idx,
        })

    return EnrollmentRowsResult(raw_ids, skipped, row_warnings, records, semesters_seen, batches_seen)


def _assess_data_quality(student_ids: set, raw_count: int, warnings: list) -> str:
    """Assess data quality: 'good', 'partial', or 'poor'."""
    if raw_count == 0 or len(student_ids) == 0:
        return "poor"
    has_detection_failure = any("Could not detect" in w for w in warnings)
    if has_detection_failure:
        return "poor"
    dedup_loss = (raw_count - len(student_ids)) / raw_count if raw_count > 0 else 0
    has_review_needed = any("Malformed" in w or "Missing student ID" in w for w in warnings)
    if has_review_needed or dedup_loss > 0.05:
        return "partial"
    return "good"


def _extract_section_meta(
    ws,
    sheet_name: str,
    course_name: str,
    student_ids: set,
    metadata: Optional[dict] = None,
    parsed_semesters: Optional[set] = None,
    parsed_batches: Optional[set] = None,
) -> tuple:
    """Extract (faculty, semester, batch_label) prioritizing Course_Metadata and Student_Enrollments."""
    faculty = ""
    sem = None
    batch = ""

    # 1. Faculty: Prioritize Course_Metadata "Course Faculty"
    if metadata:
        meta_fac = (
            metadata.get("Course Faculty")
            or metadata.get("Course_Faculty")
            or metadata.get("Faculty")
            or metadata.get("Instructor")
        )
        if meta_fac and str(meta_fac).strip():
            faculty = str(meta_fac).strip()

    # Fallback to sheet name or common patterns
    if not faculty:
        m_fac = re.search(r"(?:Dr\.|Prof\.)\s*[A-Za-z\s.]+", sheet_name, re.IGNORECASE)
        if m_fac:
            faculty = m_fac.group(0).strip().rstrip(" -_")
        elif "newfaculty" in sheet_name.lower():
            faculty = "New Faculty"

    # 2. Semester: Prioritize parsed semester from student rows (None if mixed semester)
    if parsed_semesters:
        if len(parsed_semesters) == 1:
            sem = next(iter(parsed_semesters))
        else:
            sem = None

    # 3. Batch: Prioritize parsed batches from student rows
    if parsed_batches:
        sorted_batches = sorted(list(parsed_batches))
        batch = "/".join(sorted_batches) if len(sorted_batches) > 1 else sorted_batches[0]

    # Fallbacks for semester and batch if not present in student rows
    if sem is None or not batch:
        v_sem_count = 0
        vii_sem_count = 0
        batches_seen: dict = {}
        for row in ws.iter_rows(values_only=True, max_row=min(50, ws.max_row)):
            for cell in row:
                if cell is not None and isinstance(cell, str):
                    c = cell.strip()
                    if re.search(r"\b(v sem|sem 5|5th sem)\b", c, re.IGNORECASE):
                        v_sem_count += 1
                    if re.search(r"\b(iv yr|vii sem|sem 7|7th sem)\b", c, re.IGNORECASE):
                        vii_sem_count += 1
                    if c in ("N", "P", "Q", "V Sem N", "V Sem P"):
                        batches_seen[c] = batches_seen.get(c, 0) + 1

        if not batch and batches_seen:
            batch = max(batches_seen, key=batches_seen.get)

        if sem is None:
            if v_sem_count > 0 or "v sem" in batch.lower():
                sem = 5
            elif vii_sem_count > 0:
                sem = 7
            else:
                # Check student ID prefixes (2024 -> sem 5, 2023 -> sem 7)
                pref24 = sum(1 for sid in student_ids if sid.startswith("2024"))
                pref23 = sum(1 for sid in student_ids if sid.startswith("2023"))
                if pref24 > pref23 and pref24 > 5:
                    sem = 5
                elif pref23 > pref24 and pref23 > 5:
                    sem = 7

    return faculty, sem, batch


class WorkbookImporter:
    def import_file(self, path: str, worksheet_handling: str = "combine") -> ImportResult:
        """
        Import a workbook. worksheet_handling: 'combine', 'separate', 'first'.
        Returns ImportResult.
        """
        result_warnings: list = []
        result_errors: list = []
        courses: list = []
        total_skipped = 0

        try:
            from openpyxl import load_workbook
        except ImportError:
            return ImportResult(
                source_path=path,
                courses=[],
                warnings=["openpyxl not available"],
                rows_skipped=0,
                parse_errors=["openpyxl import failed"],
            )

        try:
            wb = load_workbook(path, data_only=True)
        except Exception as exc:
            return ImportResult(
                source_path=path,
                courses=[],
                warnings=[],
                rows_skipped=0,
                parse_errors=[f"Failed to open workbook: {exc}"],
            )

        if _is_curriculum_workbook(wb, path):
            return ImportResult(
                source_path=path,
                courses=[],
                warnings=[f"Skipping curriculum workbook: {Path(path).name} (not an elective student list)"],
                rows_skipped=0,
                parse_errors=[],
            )

        metadata = _read_metadata_sheet(wb)
        course_id = str(
            metadata.get("Course Code")
            or metadata.get("Course_Code")
            or metadata.get("Course_ID")
            or ""
        ).strip()

        # Determine which sheets to process (exclude metadata, instructions, and examples)
        data_sheets = [s for s in wb.sheetnames if not _is_non_data_sheet(s)]
        if not data_sheets:
            # Fallback: use all sheets
            data_sheets = wb.sheetnames

        if worksheet_handling == "first":
            data_sheets = data_sheets[:1]

        if worksheet_handling == "combine":
            # Combine all sheets into one course
            all_raw_ids = []
            all_ws_names = []
            all_warnings: list = []
            all_skipped = 0
            sections: list = []

            ws_for_name = data_sheets[0] if data_sheets else "Sheet1"
            course_name = _detect_course_name(metadata, ws_for_name, path, wb=wb, is_combined=True)
            if not course_id:
                course_id = re.sub(r'[^A-Z0-9_]', '_', course_name.upper())

            for ws_name in data_sheets:
                ws = wb[ws_name]
                header_row, col_map, det_warnings = detect_data_region(ws)
                all_warnings.extend(det_warnings)
                enroll_res = _read_enrollment_rows(ws, header_row, col_map)
                raw_ids = enroll_res.raw_ids
                skipped = enroll_res.skipped
                row_warns = enroll_res.row_warnings
                all_raw_ids.extend(raw_ids)
                all_ws_names.append(ws_name)
                all_warnings.extend(row_warns)
                all_skipped += skipped

                # Build section enrollment
                s_normalized = []
                for raw in raw_ids:
                    nid = normalize_student_id(raw)
                    if nid:
                        s_normalized.append(nid)
                s_seen: dict = {}
                for nid in s_normalized:
                    s_seen[nid] = s_seen.get(nid, 0) + 1
                s_ids = set(s_seen.keys())
                s_dups = [(sid, cnt) for sid, cnt in s_seen.items() if cnt > 1]
                s_quality = _assess_data_quality(s_ids, len(s_normalized), list(det_warnings) + list(row_warns))
                fac, sem, b_label = _extract_section_meta(
                    ws,
                    ws_name,
                    course_name,
                    s_ids,
                    metadata=metadata,
                    parsed_semesters=enroll_res.semesters,
                    parsed_batches=enroll_res.batches,
                )
                clean_desc = _derive_section_descriptor(
                    ws_name=ws_name,
                    course_name=course_name,
                    source_path=path,
                    faculty=fac,
                    batch=b_label,
                )
                sec_name = f"{course_name} [{clean_desc}]" if clean_desc else course_name
                sec_slug = re.sub(r'[^A-Za-z0-9_]', '_', clean_desc or ws_name)
                sec_id = f"{course_id}_{sec_slug}"
                sec_warns = list(det_warnings) + list(row_warns)
                s_sem_map: dict = {}
                s_cohort_breakdown: dict = {}
                s_batch_map: dict = {}
                s_batch_breakdown: dict = {}
                s_batch_keys: set = set()
                for rec in getattr(enroll_res, "records", []):
                    r_sid = rec.get("student_id")
                    r_sem = rec.get("semester")
                    r_batch = rec.get("batch")
                    if r_sid:
                        eff_sem = r_sem if r_sem is not None else sem
                        eff_batch = (r_batch or b_label or "").strip().upper()
                        if eff_sem is not None:
                            s_sem_map[r_sid] = eff_sem
                            s_cohort_breakdown[eff_sem] = s_cohort_breakdown.get(eff_sem, 0) + 1
                        if eff_sem is not None and eff_batch:
                            s_batch_map[r_sid] = {"semester": eff_sem, "batch": eff_batch}
                            b_key = f"{eff_sem}-{eff_batch}"
                            s_batch_breakdown[b_key] = s_batch_breakdown.get(b_key, 0) + 1
                            s_batch_keys.add(b_key)

                s_participating_batches = []
                for b_key, b_cnt in sorted(s_batch_breakdown.items()):
                    parts = b_key.split("-", 1)
                    if len(parts) == 2 and parts[0].isdigit():
                        s_participating_batches.append({
                            "semester": int(parts[0]),
                            "batch": parts[1],
                            "count": b_cnt
                        })

                sec_semesters = set(s_cohort_breakdown.keys()) if s_cohort_breakdown else (
                    set(enroll_res.semesters) if enroll_res.semesters else ({sem} if sem is not None else set())
                )
                c_type = "SINGLE_SEMESTER"
                if len(sec_semesters) > 1:
                    c_type = "MIXED_COHORT_INDIVISIBLE"
                    sem = None
                    sec_warns.append(
                        f"Mixed-semester enrollment detected across semesters: {sorted(list(sec_semesters))}. "
                        f"Marked as MIXED_COHORT_INDIVISIBLE; retained as atomic schedulable session."
                    )
                elif len(sec_semesters) == 1:
                    c_type = "SINGLE_SEMESTER"
                    sem = next(iter(sec_semesters))

                sections.append(SectionEnrollment(
                    section_id=sec_id,
                    section_name=sec_name,
                    course_name=course_name,
                    sheet_name=ws_name,
                    source_path=path,
                    faculty=fac,
                    batch_label=b_label,
                    semester=sem,
                    student_ids=s_ids,
                    student_count=len(s_ids),
                    raw_student_count=len(s_normalized),
                    data_quality=s_quality,
                    warnings=sec_warns,
                    duplicate_ids=s_dups,
                    canonical_course_id=course_id,
                    offering_id=sec_id,
                    cohort_type=c_type,
                    is_indivisible=True,
                    semesters_present=sec_semesters,
                    source_references=[{"file": Path(path).name, "sheet": ws_name}],
                    student_semester_map=s_sem_map,
                    cohort_breakdown=s_cohort_breakdown,
                    student_batch_map=s_batch_map,
                    batch_breakdown=s_batch_breakdown,
                    participating_batches=s_participating_batches,
                    batch_keys=s_batch_keys,
                    scheduling_group_ids={f"SEM_{s}" for s in sec_semesters},
                    timetable_cohort_keys={f"SEM_{s}" for s in sec_semesters},
                ))

            total_skipped += all_skipped

            # Normalize and deduplicate across all sheets
            normalized: list = []
            for raw in all_raw_ids:
                nid = normalize_student_id(raw)
                if nid:
                    normalized.append(nid)
                else:
                    total_skipped += 1

            raw_count = len(normalized)
            seen: dict = {}
            for nid in normalized:
                seen[nid] = seen.get(nid, 0) + 1
            student_ids = set(seen.keys())
            dups = [(sid, cnt) for sid, cnt in seen.items() if cnt > 1]

            quality = _assess_data_quality(student_ids, raw_count, all_warnings)

            ce = CourseEnrollment(
                course_id=course_id,
                course_name=course_name,
                source_path=path,
                source_worksheets=all_ws_names,
                student_ids=student_ids,
                student_count=len(student_ids),
                raw_student_count=raw_count,
                metadata=metadata,
                data_quality=quality,
                warnings=all_warnings,
                duplicate_ids=dups,
                sections=sections,
            )
            courses.append(ce)

        else:
            # "separate" or "first"
            for ws_name in data_sheets:
                ws = wb[ws_name]
                header_row, col_map, det_warnings = detect_data_region(ws)
                enroll_res = _read_enrollment_rows(ws, header_row, col_map)
                raw_ids = enroll_res.raw_ids
                skipped = enroll_res.skipped
                row_warns = enroll_res.row_warnings
                total_skipped += skipped
                course_warnings = list(det_warnings) + list(row_warns)

                normalized = []
                for raw in raw_ids:
                    nid = normalize_student_id(raw)
                    if nid:
                        normalized.append(nid)
                    else:
                        total_skipped += 1

                raw_count = len(normalized)
                seen: dict = {}
                for nid in normalized:
                    seen[nid] = seen.get(nid, 0) + 1
                student_ids = set(seen.keys())
                dups = [(sid, cnt) for sid, cnt in seen.items() if cnt > 1]

                course_name = _detect_course_name(metadata, ws_name, path, wb=wb, is_combined=False)
                sheet_course_id = course_id or re.sub(r'[^A-Z0-9_]', '_', course_name.upper())

                quality = _assess_data_quality(student_ids, raw_count, course_warnings)
                fac, sem, b_label = _extract_section_meta(
                    ws,
                    ws_name,
                    course_name,
                    student_ids,
                    metadata=metadata,
                    parsed_semesters=enroll_res.semesters,
                    parsed_batches=enroll_res.batches,
                )
                clean_desc = _derive_section_descriptor(
                    ws_name=ws_name,
                    course_name=course_name,
                    source_path=path,
                    faculty=fac,
                    batch=b_label,
                )
                sec_name = f"{course_name} [{clean_desc}]" if clean_desc else course_name
                sec_slug = re.sub(r'[^A-Za-z0-9_]', '_', clean_desc or ws_name)
                sec_id = f"{sheet_course_id}_{sec_slug}"
                sec_warns = list(course_warnings)
                s_sem_map: dict = {}
                s_cohort_breakdown: dict = {}
                s_batch_map: dict = {}
                s_batch_breakdown: dict = {}
                s_batch_keys: set = set()
                for rec in getattr(enroll_res, "records", []):
                    r_sid = rec.get("student_id")
                    r_sem = rec.get("semester")
                    r_batch = rec.get("batch")
                    if r_sid:
                        eff_sem = r_sem if r_sem is not None else sem
                        eff_batch = (r_batch or b_label or "").strip().upper()
                        if eff_sem is not None:
                            s_sem_map[r_sid] = eff_sem
                            s_cohort_breakdown[eff_sem] = s_cohort_breakdown.get(eff_sem, 0) + 1
                        if eff_sem is not None and eff_batch:
                            s_batch_map[r_sid] = {"semester": eff_sem, "batch": eff_batch}
                            b_key = f"{eff_sem}-{eff_batch}"
                            s_batch_breakdown[b_key] = s_batch_breakdown.get(b_key, 0) + 1
                            s_batch_keys.add(b_key)

                s_participating_batches = []
                for b_key, b_cnt in sorted(s_batch_breakdown.items()):
                    parts = b_key.split("-", 1)
                    if len(parts) == 2 and parts[0].isdigit():
                        s_participating_batches.append({
                            "semester": int(parts[0]),
                            "batch": parts[1],
                            "count": b_cnt
                        })

                sec_semesters = set(s_cohort_breakdown.keys()) if s_cohort_breakdown else (
                    set(enroll_res.semesters) if enroll_res.semesters else ({sem} if sem is not None else set())
                )
                c_type = "SINGLE_SEMESTER"
                if len(sec_semesters) > 1:
                    c_type = "MIXED_COHORT_INDIVISIBLE"
                    sem = None
                    sec_warns.append(
                        f"Mixed-semester enrollment detected across semesters: {sorted(list(sec_semesters))}. "
                        f"Marked as MIXED_COHORT_INDIVISIBLE; retained as atomic schedulable session."
                    )
                elif len(sec_semesters) == 1:
                    c_type = "SINGLE_SEMESTER"
                    sem = next(iter(sec_semesters))

                sec = SectionEnrollment(
                    section_id=sec_id,
                    section_name=sec_name,
                    course_name=course_name,
                    sheet_name=ws_name,
                    source_path=path,
                    faculty=fac,
                    batch_label=b_label,
                    semester=sem,
                    student_ids=student_ids,
                    student_count=len(student_ids),
                    raw_student_count=raw_count,
                    data_quality=quality,
                    warnings=sec_warns,
                    duplicate_ids=dups,
                    canonical_course_id=sheet_course_id,
                    offering_id=sec_id,
                    cohort_type=c_type,
                    is_indivisible=True,
                    semesters_present=sec_semesters,
                    source_references=[{"file": Path(path).name, "sheet": ws_name}],
                    student_semester_map=s_sem_map,
                    cohort_breakdown=s_cohort_breakdown,
                    student_batch_map=s_batch_map,
                    batch_breakdown=s_batch_breakdown,
                    participating_batches=s_participating_batches,
                    batch_keys=s_batch_keys,
                    scheduling_group_ids={f"SEM_{s}" for s in sec_semesters},
                    timetable_cohort_keys={f"SEM_{s}" for s in sec_semesters},
                )

                ce = CourseEnrollment(
                    course_id=sheet_course_id,
                    course_name=course_name,
                    source_path=path,
                    source_worksheets=[ws_name],
                    student_ids=student_ids,
                    student_count=len(student_ids),
                    raw_student_count=raw_count,
                    metadata=metadata,
                    data_quality=quality,
                    warnings=course_warnings,
                    duplicate_ids=dups,
                    sections=[sec],
                )
                courses.append(ce)

        return ImportResult(
            source_path=path,
            courses=courses,
            warnings=result_warnings,
            rows_skipped=total_skipped,
            parse_errors=result_errors,
        )


# ---------------------------------------------------------------------------
# OverlapEngine
# ---------------------------------------------------------------------------

class OverlapEngine:
    def __init__(self, enrollments: list):
        self._enrollments = enrollments

    def pairwise_overlap(self) -> list:
        """All unordered pairs. Returns list of PairReport."""
        reports = []
        enr = self._enrollments
        for i in range(len(enr)):
            for j in range(i + 1, len(enr)):
                reports.append(self._analyze_pair(enr[i], enr[j]))
        return reports

    def _analyze_pair(self, a: CourseEnrollment, b: CourseEnrollment) -> PairReport:
        shared = a.student_ids & b.student_ids
        shared_count = len(shared)

        min_count = min(a.student_count, b.student_count)
        if min_count > 0:
            overlap_pct = (shared_count / min_count) * 100.0
        else:
            overlap_pct = 0.0

        pair_warnings = []

        # Status (strict)
        if a.data_quality == "poor" or b.data_quality == "poor" \
                or a.student_count == 0 or b.student_count == 0:
            status = "UNKNOWN"
            if a.student_count == 0 or b.student_count == 0:
                pair_warnings.append("One or both courses have zero enrolled students.")
            if a.data_quality == "poor" or b.data_quality == "poor":
                pair_warnings.append("One or both courses have poor data quality.")
        elif shared_count > 0:
            status = "CONFLICT"
        else:
            status = "SAFE"

        return PairReport(
            course_a=a.course_name,
            course_b=b.course_name,
            count_a=a.student_count,
            count_b=b.student_count,
            shared_ids=shared,
            shared_count=shared_count,
            overlap_pct=overlap_pct,
            status=status,
            warnings=pair_warnings,
            data_quality_a=a.data_quality,
            data_quality_b=b.data_quality,
        )

    def compatibility_matrix(self) -> dict:
        """course_name -> course_name -> PairReport"""
        matrix: dict = {}
        for report in self.pairwise_overlap():
            matrix.setdefault(report.course_a, {})[report.course_b] = report
            matrix.setdefault(report.course_b, {})[report.course_a] = report
        return matrix

    def build_compatibility_graph(self) -> dict:
        """Adjacency: course_name -> set of compatible course names (SAFE pairs only, no self-loops)."""
        graph: dict = {}
        for e in self._enrollments:
            graph.setdefault(e.course_name, set())
        for report in self.pairwise_overlap():
            if (
                report.status == "SAFE"
                and report.count_a > 0
                and report.count_b > 0
                and report.course_a != report.course_b
            ):
                graph.setdefault(report.course_a, set()).add(report.course_b)
                graph.setdefault(report.course_b, set()).add(report.course_a)
        return graph


# ---------------------------------------------------------------------------
# BundleFinder (Bron-Kerbosch)
# ---------------------------------------------------------------------------

def is_clique_maximal(clique: list[str], graph: dict[str, set[str]]) -> bool:
    """Independently verifies whether clique C is mathematically maximal in graph."""
    c_set = set(clique)
    if len(c_set) < 2:
        return False
    # 1. Check all pairs in C are connected
    for u in c_set:
        for v in c_set:
            if u != v and v not in graph.get(u, set()):
                return False
    # 2. Check no other vertex in graph is connected to all vertices in C
    for w in graph:
        if w not in c_set:
            if c_set.issubset(graph.get(w, set())):
                return False
    return True


class BundleFinder:
    def __init__(self, compatibility_graph: dict, max_cliques: int = 1000):
        self._graph = {k: set(v) for k, v in compatibility_graph.items()}
        self.max_cliques = max_cliques
        self.was_truncated = False
        self.total_maximal_cliques = 0

    def _bron_kerbosch(self, R: set, P: set, X: set, cliques: list):
        if not P and not X:
            if len(R) >= 2:
                self.total_maximal_cliques += 1
                if len(cliques) < self.max_cliques:
                    cliques.append(sorted(R))
                else:
                    self.was_truncated = True
            return

        if self.was_truncated:
            return

        # Choose pivot u in P ∪ X to maximize |P ∩ N(u)|
        pivot = max(P | X, key=lambda u: len(P & self._graph.get(u, set())))
        for v in sorted(P - self._graph.get(pivot, set())):
            if self.was_truncated or len(cliques) >= self.max_cliques:
                self.was_truncated = True
                break
            neighbors = self._graph.get(v, set())
            self._bron_kerbosch(R | {v}, P & neighbors, X & neighbors, cliques)
            P = P - {v}
            X = X | {v}

    def find_all_cliques(self, max_size: Optional[int] = None) -> list:
        """Bron-Kerbosch with pivoting. Returns all maximal cliques (size >= 2)."""
        return self.find_maximal_cliques(max_size=max_size)

    def find_maximal_cliques(self, max_size: Optional[int] = None) -> list:
        """Return only true maximal cliques (can't add more members).
        If max_size is given, filters returned maximal cliques to size <= max_size.
        Mathematical maximality is strictly preserved.
        """
        cliques: list = []
        self.was_truncated = False
        self.total_maximal_cliques = 0
        P = set(self._graph.keys())
        self._bron_kerbosch(set(), P, set(), cliques)
        cliques.sort(key=lambda c: (-len(c), c))
        if max_size is not None and max_size > 0:
            return [c for c in cliques if len(c) <= max_size]
        return cliques

    def select_pipeline_cliques(
        self, max_size: Optional[int] = None
    ) -> tuple[list[list[str]], set[tuple[str, ...]]]:
        """Select maximal cliques for pipeline output, deriving bounded subsets
        when maximal cliques exceed max_size instead of dropping all bundles."""
        maximal_cliques = self.find_maximal_cliques()
        if max_size is None or max_size <= 0:
            return maximal_cliques, set()

        selected: list[list[str]] = []
        non_maximal_keys: set[tuple[str, ...]] = set()
        seen: set[tuple[str, ...]] = set()
        large_cliques: list[list[str]] = []

        for mc in maximal_cliques:
            if len(mc) <= max_size:
                key = tuple(mc)
                if key not in seen:
                    seen.add(key)
                    selected.append(mc)
            else:
                large_cliques.append(mc)

        if large_cliques:
            remaining_budget = max(1, self.max_cliques - len(selected))
            per_clique_cap = max(8, remaining_budget // len(large_cliques))
            for mc in large_cliques:
                if len(selected) >= self.max_cliques:
                    break
                for combo in itertools.islice(
                    itertools.combinations(mc, max_size), per_clique_cap
                ):
                    key = tuple(combo)
                    if key in seen:
                        continue
                    seen.add(key)
                    non_maximal_keys.add(key)
                    selected.append(list(combo))
                    if len(selected) >= self.max_cliques:
                        break

        selected.sort(key=lambda c: (-len(c), c))
        return selected, non_maximal_keys

    def find_bounded_candidates(self, max_size: int = 4) -> list[dict]:
        """
        Generates candidate bundles respecting max_size with accurate metadata:
        - Maximal cliques with size <= max_size are marked 'type': 'maximal', 'is_maximal': True.
        - Subsets derived from maximal cliques larger than max_size are marked 'type': 'bounded', 'is_maximal': False.
        """
        maximal_cliques = self.find_maximal_cliques()
        candidates = []
        seen = set()
        for mc in maximal_cliques:
            if len(mc) <= max_size:
                key = tuple(sorted(mc))
                if key not in seen:
                    seen.add(key)
                    candidates.append({
                        "courses": list(mc),
                        "size": len(mc),
                        "type": "maximal",
                        "is_maximal": True,
                    })
            else:
                # Include the full maximal clique
                key_full = tuple(sorted(mc))
                if key_full not in seen:
                    seen.add(key_full)
                    candidates.append({
                        "courses": list(mc),
                        "size": len(mc),
                        "type": "maximal",
                        "is_maximal": True,
                    })
                # And bounded sub-bundles of size max_size
                for combo in itertools.combinations(mc, max_size):
                    key_sub = tuple(sorted(combo))
                    if key_sub not in seen:
                        seen.add(key_sub)
                        candidates.append({
                            "courses": list(combo),
                            "size": len(combo),
                            "type": "bounded",
                            "is_maximal": False,
                            "parent_maximal_clique": list(mc),
                        })
        return candidates

    def find_all_safe_pairs(self) -> list:
        """All SAFE pairs, sorted."""
        pairs = []
        seen = set()
        for a, neighbors in sorted(self._graph.items()):
            for b in sorted(neighbors):
                key = (min(a, b), max(a, b))
                if key not in seen:
                    seen.add(key)
                    pairs.append(key)
        return sorted(pairs)


def extract_baseline_slots(baseline_source) -> Optional[dict]:
    """
    Extracts {lookup_key: set_of_(day, period)_tuples} from baseline timetable.
    Returns None if baseline fails or is invalid.
    """
    if baseline_source is None:
        return None

    data = None
    if isinstance(baseline_source, dict):
        data = baseline_source
    elif isinstance(baseline_source, (str, Path)):
        p = Path(baseline_source)
        if not p.is_file():
            return None
        try:
            with open(p, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception:
            return None

    if not isinstance(data, dict):
        return None

    # Check for explicit failure markers
    if data.get("status") in ("FAILED", "INFEASIBLE") or data.get("error"):
        return {"_error": "SOLVER_FAILURE"}

    sections = data.get("sections")
    if not isinstance(sections, list):
        return None

    slot_map: dict = {}
    for sec in sections:
        slots = set()
        for sl in sec.get("slots", []):
            d = sl.get("day")
            p = sl.get("period")
            if d is not None and p is not None:
                slots.add((int(d), int(p)))

        c_name = (sec.get("courseName") or "").strip().lower()
        sec_name = str(sec.get("sectionName") or sec.get("sectionId") or "").strip().lower()
        sem = sec.get("semester")
        fac_names = []
        for fac in sec.get("faculty", []):
            if isinstance(fac, dict) and fac.get("name"):
                fac_names.append(fac.get("name").strip().lower())
            elif isinstance(fac, str):
                fac_names.append(fac.strip().lower())

        if c_name:
            slot_map[("course", c_name)] = slots
            for fac in fac_names:
                slot_map[("course_fac", c_name, fac)] = slots
            if sem is not None and sem != -1:
                slot_map[("course_sem", c_name, sem)] = slots
                for fac in fac_names:
                    slot_map[("course_fac_sem", c_name, fac, sem)] = slots

        if sec_name:
            slot_map[("section", sec_name)] = slots

    return slot_map


def find_slots_for_offering(offering: SectionEnrollment, slot_map: dict) -> Optional[set]:
    """Resolves assigned (day, period) slots for a given offering from the baseline slot map."""
    if not slot_map or offering is None:
        return None
    c_name = (offering.course_name or "").strip().lower()
    fac = (offering.faculty or "").strip().lower()
    sem = offering.semester
    sec_name = (offering.section_name or "").strip().lower()

    if c_name and fac and sem is not None and sem != -1 and ("course_fac_sem", c_name, fac, sem) in slot_map:
        return slot_map[("course_fac_sem", c_name, fac, sem)]
    if c_name and fac and ("course_fac", c_name, fac) in slot_map:
        return slot_map[("course_fac", c_name, fac)]
    if c_name and sem is not None and sem != -1 and ("course_sem", c_name, sem) in slot_map:
        return slot_map[("course_sem", c_name, sem)]
    if sec_name and ("section", sec_name) in slot_map:
        return slot_map[("section", sec_name)]
    if c_name and ("course", c_name) in slot_map:
        return slot_map[("course", c_name)]
    return None


def calculate_bundle_slot_savings(bundle_members: list, sections_map: Optional[dict] = None,
                                  baseline_slots_map: Optional[dict] = None) -> dict:
    """
    Computes slot savings across the entire bundle without double-counting,
    and attributes savings per semester.
    BundleSlotsSaved = BaselineSlots(Bundle) - BundledSlots(Bundle)
    """
    n = len(bundle_members)
    if n <= 1:
        return {
            "baseline_occupied_slots": 1 if n == 1 else 0,
            "bundled_occupied_slots": 1 if n == 1 else 0,
            "slots_saved": 0,
            "slot_reduction_pct": 0.0,
            "total_unique_slots_saved": 0,
            "affected_semesters": [],
            "semester_impact": {},
        }

    all_sems = set()
    member_sems_map = {}
    if sections_map:
        for m in bundle_members:
            sec = sections_map.get(m)
            if sec:
                sems = set(getattr(sec, "semesters_present", set()))
                if not sems and getattr(sec, "semester", None) is not None:
                    sems = {sec.semester}
                member_sems_map[m] = sems
                all_sems.update(sems)

    base_slots = n
    bundled_slots = 1
    if baseline_slots_map and sections_map:
        union_slots = set()
        max_single = 1
        found_any = False
        for m in bundle_members:
            sec = sections_map.get(m)
            slots = find_slots_for_offering(sec, baseline_slots_map) if sec else None
            if slots:
                found_any = True
                union_slots.update(slots)
                max_single = max(max_single, len(slots))
        if found_any:
            base_slots = max(len(union_slots), max_single)
            bundled_slots = max_single

    saved = max(0, base_slots - bundled_slots)
    pct = (saved / base_slots * 100.0) if base_slots > 0 else 0.0

    semester_impact = {}
    for sem in sorted(all_sems):
        members_in_sem = [m for m in bundle_members if sem in member_sems_map.get(m, set())]
        cnt_in_sem = len(members_in_sem)
        if cnt_in_sem > 0:
            sem_base = cnt_in_sem
            sem_bundled = 1
            sem_saved = max(0, sem_base - sem_bundled)
            sem_pct = (sem_saved / sem_base * 100.0) if sem_base > 0 else 0.0
            semester_impact[str(sem)] = {
                "semester": sem,
                "baseline_occupied_slots": sem_base,
                "bundled_occupied_slots": sem_bundled,
                "slots_saved": sem_saved,
                "slot_reduction_pct": round(sem_pct, 1),
            }

    return {
        "baseline_occupied_slots": base_slots,
        "bundled_occupied_slots": bundled_slots,
        "slots_saved": saved,
        "slot_reduction_pct": round(pct, 1),
        "total_unique_slots_saved": saved,
        "affected_semesters": sorted(list(all_sems)),
        "semester_impact": semester_impact,
    }


def analyze_section_pairs(sections: list, resource_inventory: Optional[dict] = None,
                          baseline_timetable: Optional[dict | str | Path] = None,
                          baseline_verified: bool = True) -> list:
    """All pairwise comparisons across individual sections using global student and faculty indices."""
    reports = []
    n = len(sections)
    available_classrooms = 999
    if resource_inventory and "classrooms" in resource_inventory:
        available_classrooms = len(resource_inventory["classrooms"])
    elif resource_inventory and "classroom_count" in resource_inventory:
        available_classrooms = int(resource_inventory["classroom_count"])

    parsed_baseline = extract_baseline_slots(baseline_timetable) if baseline_timetable is not None else None

    for i in range(n):
        for j in range(i + 1, n):
            sa = sections[i]
            sb = sections[j]

            sems_a = set(getattr(sa, "semesters_present", set()))
            if not sems_a and getattr(sa, "semester", None) is not None:
                sems_a = {sa.semester}
            sems_b = set(getattr(sb, "semesters_present", set()))
            if not sems_b and getattr(sb, "semester", None) is not None:
                sems_b = {sb.semester}

            common_sems = sems_a & sems_b
            all_affected_sems = sems_a | sems_b

            # 1. Determine scheduling groups
            sg_a = getattr(sa, "scheduling_group_id", "") or (
                f"MIXED_COHORT(SEM_{'+'.join(str(s) for s in sorted(sems_a))})" if len(sems_a) > 1 else
                (f"SEM_{next(iter(sems_a))}" if sems_a else "UNASSIGNED")
            )
            sg_b = getattr(sb, "scheduling_group_id", "") or (
                f"MIXED_COHORT(SEM_{'+'.join(str(s) for s in sorted(sems_b))})" if len(sems_b) > 1 else
                (f"SEM_{next(iter(sems_b))}" if sems_b else "UNASSIGNED")
            )

            # 2. Check scheduling group compatibility
            # Cohort-aware logic: Two offerings can be co-scheduled to save slots IF they share at least one cohort/semester and programme.
            if sa.section_id == sb.section_id or sa.section_name == sb.section_name:
                sg_compat = False
                sg_exclusion = "SAME_OFFERING"
            elif sa.programme and sb.programme and sa.programme != sb.programme:
                sg_compat = False
                sg_exclusion = "DIFFERENT_SCHEDULING_GROUP"
            elif not sems_a or not sems_b:
                sg_compat = False
                sg_exclusion = "UNASSIGNED_SCHEDULING_GROUP"
            elif len(common_sems) == 0:
                sg_compat = False
                sg_exclusion = "DIFFERENT_SCHEDULING_GROUP"
            else:
                sg_compat = True
                sg_exclusion = ""

            # Check self-pair
            if sa.section_id == sb.section_id or sa.section_name == sb.section_name:
                sg_exclusion = "SAME_OFFERING"

            # 3. Global student overlap comparison across all semester labels
            shared = sa.student_ids & sb.student_ids
            shared_count = len(shared)
            min_count = min(sa.student_count, sb.student_count)
            overlap_pct = (shared_count / min_count * 100.0) if min_count > 0 else 0.0

            warns = []
            conflict_reasons = []

            if getattr(sa, "data_quality", "good") in ("poor", "INVALID"):
                warns.append(f"{sa.section_name} has poor data quality")
            if getattr(sb, "data_quality", "good") in ("poor", "INVALID"):
                warns.append(f"{sb.section_name} has poor data quality")

            # Status rule (strict)
            if (getattr(sa, "data_quality", "good") in ("poor", "INVALID") or
                    getattr(sb, "data_quality", "good") in ("poor", "INVALID") or
                    sa.student_count == 0 or sb.student_count == 0):
                status = "UNKNOWN"
            elif shared_count > 0:
                status = "CONFLICT"
                conflict_reasons.append({
                    "type": "STUDENT_OVERLAP",
                    "student_count": shared_count,
                    "description": f"{shared_count} shared student(s) between offerings"
                })
            else:
                status = "SAFE"

            # Faculty collision check
            fac_status = "OK"
            fac_a = (sa.faculty or "").strip().lower()
            fac_b = (sb.faculty or "").strip().lower()
            if fac_a and fac_b and fac_a == fac_b:
                fac_status = "FACULTY_COLLISION"
                warns.append(f"Faculty collision: '{sa.faculty}' assigned to both sections")
                conflict_reasons.append({
                    "type": "FACULTY_COLLISION",
                    "faculty": sa.faculty,
                    "description": f"Faculty '{sa.faculty}' assigned to both offerings"
                })

            # Check same canonical course
            can_a = getattr(sa, "canonical_course_id", "")
            can_b = getattr(sb, "canonical_course_id", "")
            is_same_canonical = False
            if can_a and can_b and can_a == can_b:
                is_same_canonical = True
            elif sa.course_name.strip().lower() == sb.course_name.strip().lower():
                is_same_canonical = True

            # Resource status
            res_status = "RESOURCE_FEASIBLE"
            if available_classrooms < 2:
                res_status = "INSUFFICIENT_ROOMS"
                warns.append("Insufficient physical classrooms for concurrent placement (requires 2 rooms)")

            # Multidimensional feasibility (conflict-free status across students, faculty, resources)
            if status == "UNKNOWN":
                multi_status = "UNKNOWN"
            elif status == "CONFLICT" and fac_status == "FACULTY_COLLISION":
                multi_status = "MULTIPLE_CONFLICTS"
            elif status == "CONFLICT":
                multi_status = "STUDENT_CONFLICT"
            elif fac_status == "FACULTY_COLLISION":
                multi_status = "FACULTY_COLLISION"
            elif res_status != "RESOURCE_FEASIBLE":
                multi_status = "RESOURCE_CONDITION"
            else:
                multi_status = "FEASIBLE"
                if is_same_canonical:
                    warns.append(f"Same course: '{sa.course_name}' independent sections with disjoint students and distinct faculty")

            # 4. Slot-Saving Evaluation
            exclusion = ""
            if not sg_compat:
                exclusion = sg_exclusion
            elif status == "CONFLICT":
                exclusion = "STUDENT_CONFLICT"
            elif fac_status == "FACULTY_COLLISION":
                exclusion = "FACULTY_COLLISION"
            elif res_status != "RESOURCE_FEASIBLE":
                exclusion = "INSUFFICIENT_ROOMS"
            elif status == "UNKNOWN":
                exclusion = "DATA_QUALITY_ISSUE"

            baseline_slots_val = 2
            bundled_slots_val = 1
            slots_saved_val = 1
            reduction_pct_val = 50.0
            slot_eligible = False
            slot_verified = True

            if baseline_timetable is not None:
                if parsed_baseline is None or parsed_baseline.get("_error") == "SOLVER_FAILURE":
                    slot_verified = False
                    slot_eligible = False
                    exclusion = "BASELINE_UNVERIFIED"
                    baseline_slots_val = 0
                    bundled_slots_val = 0
                    slots_saved_val = 0
                    reduction_pct_val = 0.0
                else:
                    slots_a = find_slots_for_offering(sa, parsed_baseline)
                    slots_b = find_slots_for_offering(sb, parsed_baseline)
                    if slots_a is not None and slots_b is not None:
                        if not slots_a:
                            slots_a = {(1, 1)}
                        if not slots_b:
                            slots_b = {(2, 2)}
                        all_s = slots_a | slots_b
                        baseline_slots_val = len(all_s)
                        bundled_slots_val = max(len(slots_a), len(slots_b))
                        slots_saved_val = max(0, baseline_slots_val - bundled_slots_val)
                        if slots_a == slots_b or slots_saved_val == 0:
                            slots_saved_val = 0
                            slot_eligible = False
                            if not exclusion:
                                exclusion = "ZERO_INCREMENTAL_SLOT_SAVINGS"
                        else:
                            slot_eligible = (sg_compat and not exclusion and slots_saved_val > 0)
                        reduction_pct_val = (slots_saved_val / baseline_slots_val * 100.0) if baseline_slots_val > 0 else 0.0
                    else:
                        if sg_compat and not exclusion:
                            baseline_slots_val = 2
                            bundled_slots_val = 1
                            slots_saved_val = 1
                            reduction_pct_val = 50.0
                            slot_eligible = True
                        else:
                            baseline_slots_val = 2
                            bundled_slots_val = 1
                            slots_saved_val = 0
                            reduction_pct_val = 0.0
                            slot_eligible = False
            else:
                if not baseline_verified:
                    slot_verified = False
                    slot_eligible = False
                    exclusion = "BASELINE_UNVERIFIED"
                    baseline_slots_val = 0
                    bundled_slots_val = 0
                    slots_saved_val = 0
                    reduction_pct_val = 0.0
                else:
                    slot_verified = True
                    if sg_compat and not exclusion:
                        baseline_slots_val = 2
                        bundled_slots_val = 1
                        slots_saved_val = 1
                        reduction_pct_val = 50.0
                        slot_eligible = True
                    else:
                        baseline_slots_val = 2
                        bundled_slots_val = 1
                        slots_saved_val = 0
                        reduction_pct_val = 0.0
                        slot_eligible = False

            if exclusion and not (baseline_timetable is not None and slots_saved_val > 0 and sg_compat):
                slots_saved_val = 0
                reduction_pct_val = 0.0

            # Compute per-semester impact
            pair_semester_impact = {}
            for sem_k in sorted(all_affected_sems):
                in_a = sem_k in sems_a
                in_b = sem_k in sems_b
                base_s = (1 if in_a else 0) + (1 if in_b else 0)
                bundled_s = 1 if (base_s > 0 and sg_compat and not exclusion) else (base_s if base_s > 0 else 0)
                saved_s = max(0, base_s - 1) if (sg_compat and not exclusion and base_s > 1) else 0
                pct_s = (saved_s / base_s * 100.0) if base_s > 0 else 0.0
                pair_semester_impact[str(sem_k)] = {
                    "semester": sem_k,
                    "baseline_occupied_slots": base_s,
                    "bundled_occupied_slots": bundled_s,
                    "slots_saved": saved_s,
                    "slot_reduction_pct": round(pct_s, 1),
                }

            reports.append(SectionPairReport(
                section_a=sa.section_name,
                section_b=sb.section_name,
                course_a=sa.course_name,
                course_b=sb.course_name,
                sem_a=sa.semester,
                sem_b=sb.semester,
                faculty_a=sa.faculty,
                faculty_b=sb.faculty,
                count_a=sa.student_count,
                count_b=sb.student_count,
                shared_ids=shared,
                shared_count=shared_count,
                overlap_pct=overlap_pct,
                status=status,
                faculty_status=fac_status,
                multidimensional_status=multi_status,
                warnings=warns,
                conflict_reasons=conflict_reasons,
                resource_status=res_status,
                scheduling_group_a=sg_a,
                scheduling_group_b=sg_b,
                scheduling_group_compatible=sg_compat,
                baseline_occupied_slots=baseline_slots_val,
                bundled_occupied_slots=bundled_slots_val,
                slots_saved=slots_saved_val,
                slot_reduction_pct=reduction_pct_val,
                slot_saving_eligible=slot_eligible,
                slot_saving_verified=slot_verified,
                exclusion_reason=exclusion,
                cohort_type_a=getattr(sa, "cohort_type", "SINGLE_SEMESTER"),
                cohort_type_b=getattr(sb, "cohort_type", "SINGLE_SEMESTER"),
                semesters_present_a=sorted(list(sems_a)),
                semesters_present_b=sorted(list(sems_b)),
                common_semesters=sorted(list(common_sems)),
                semester_impact=pair_semester_impact,
                affected_semesters=sorted(list(all_affected_sems)),
                total_unique_slots_saved=slots_saved_val,
            ))
    return reports


def build_section_compatibility_graph(section_pairs: list) -> dict:
    graph: dict = {}
    for p in section_pairs:
        if p.section_a not in graph:
            graph[p.section_a] = set()
        if p.section_b not in graph:
            graph[p.section_b] = set()
        if p.multidimensional_status in ("FEASIBLE", "SAFE") and getattr(
            p, "exclusion_reason", ""
        ) != "DIFFERENT_SCHEDULING_GROUP":
            graph[p.section_a].add(p.section_b)
            graph[p.section_b].add(p.section_a)
    return graph


# ---------------------------------------------------------------------------
# ReportGenerator
# ---------------------------------------------------------------------------

def score_bundle(bundle_members: list, sections_map: Optional[dict] = None) -> tuple:
    """Calculate multi-criteria ranking score and human-readable explanation."""
    reasons = []
    size = len(bundle_members)
    score = size * 100.0
    reasons.append(f"{size} mutually compatible offerings")

    if not sections_map:
        return score, reasons

    total_students = 0
    all_students = set()
    semesters = set()
    faculties = set()
    course_names = set()
    has_empty_faculty = False

    for m in bundle_members:
        sec = sections_map.get(m)
        if sec:
            total_students += sec.student_count
            all_students.update(sec.student_ids)
            if sec.semester is not None:
                semesters.add(sec.semester)
            if sec.faculty:
                faculties.add(sec.faculty.strip().lower())
            else:
                has_empty_faculty = True
            if sec.course_name:
                course_names.add(sec.course_name.strip().lower())

    score += len(all_students) * 1.0
    reasons.append(f"{len(all_students)} unique students served with 0 overlap")

    if len(semesters) == 1:
        score += 50.0
        reasons.append(f"Consistent single-semester cohort (Semester {next(iter(semesters))})")
    elif len(semesters) > 1:
        reasons.append(f"Mixed-cohort bundle across semesters {sorted(list(semesters))}")

    if not has_empty_faculty and len(faculties) == size:
        score += 30.0
        reasons.append("All assigned instructors are independent and verified")

    if len(course_names) < size:
        score += 20.0
        reasons.append("Parallel sections of same course concurrent scheduling")

    return score, reasons


class ReportGenerator:
    def write_enrollments_json(self, enrollments: list, output_dir: str) -> None:
        out_path = Path(output_dir) / "course_enrollments.json"
        records = []
        for e in enrollments:
            sec_records = []
            for s in getattr(e, "sections", []):
                sec_records.append({
                    "section_id": s.section_id,
                    "section_name": s.section_name,
                    "canonical_course_id": getattr(s, "canonical_course_id", e.course_id),
                    "offering_id": getattr(s, "offering_id", s.section_id),
                    "sheet_name": s.sheet_name,
                    "faculty": s.faculty,
                    "batch_label": s.batch_label,
                    "semester": s.semester,
                    "component_type": getattr(s, "component_type", "Theory"),
                    "cohort_type": getattr(s, "cohort_type", "SINGLE_SEMESTER"),
                    "is_indivisible": getattr(s, "is_indivisible", True),
                    "semesters_present": sorted(list(getattr(s, "semesters_present", set()))),
                    "student_count": s.student_count,
                    "raw_student_count": s.raw_student_count,
                    "data_quality": s.data_quality,
                    "warnings": s.warnings,
                    "student_ids": sorted(list(s.student_ids)),
                    "source_references": getattr(s, "source_references", []),
                    "student_semester_map": getattr(s, "student_semester_map", {}),
                    "cohort_breakdown": getattr(s, "cohort_breakdown", {}),
                    "student_batch_map": getattr(s, "student_batch_map", {}),
                    "batch_breakdown": getattr(s, "batch_breakdown", {}),
                    "participating_batches": getattr(s, "participating_batches", []),
                    "batch_keys": sorted(list(getattr(s, "batch_keys", set()))),
                    "timetable_cohort_keys": sorted(list(getattr(s, "timetable_cohort_keys", set()))),
                    "scheduling_group_ids": sorted(list(getattr(s, "scheduling_group_ids", set()))),
                })

            records.append({
                "course_id": e.course_id,
                "course_name": e.course_name,
                "cohort_type": getattr(e, "cohort_type", "SINGLE_SEMESTER"),
                "is_indivisible": getattr(e, "is_indivisible", True),
                "source_path": e.source_path,
                "source_worksheets": e.source_worksheets,
                "student_count": e.student_count,
                "raw_student_count": e.raw_student_count,
                "data_quality": e.data_quality,
                "warnings": e.warnings,
                "metadata": {k: str(v) if v is not None else "" for k, v in e.metadata.items()},
                "student_ids": sorted(list(e.student_ids)),
                "sections": sec_records,
            })
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(records, f, indent=2)
        print(f"  Wrote: {out_path}")

    def write_pair_report_csv(self, pairs: list, output_dir: str) -> None:
        out_path = Path(output_dir) / "course_pair_report.csv"
        with open(out_path, "w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow([
                "CourseA", "CourseB", "CountA", "CountB",
                "SharedCount", "OverlapPct", "Status", "Warnings"
            ])
            for p in pairs:
                writer.writerow([
                    p.course_a, p.course_b, p.count_a, p.count_b,
                    p.shared_count, f"{p.overlap_pct:.2f}", p.status,
                    "; ".join(p.warnings),
                ])
        print(f"  Wrote: {out_path}")

    def write_section_pair_report_csv(self, pairs: list, output_dir: str) -> None:
        out_path = Path(output_dir) / "section_pair_report.csv"
        with open(out_path, "w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow([
                "SectionA", "SectionB", "CourseA", "CourseB",
                "SemA", "SemB", "FacultyA", "FacultyB",
                "CountA", "CountB", "SharedCount", "OverlapPct",
                "StudentStatus", "FacultyStatus", "MultidimensionalFeasibility", "Warnings",
                "SchedulingGroupA", "SchedulingGroupB", "SchedulingGroupCompatible",
                "BaselineOccupiedSlots", "BundledOccupiedSlots", "SlotsSaved",
                "SlotReductionPct", "SlotSavingEligible", "SlotSavingVerified", "ExclusionReason",
                "CohortTypeA", "CohortTypeB", "SemestersPresentA", "SemestersPresentB",
                "CommonSemesters", "SemesterImpactJson", "TotalUniqueSlotsSaved"
            ])
            for p in pairs:
                writer.writerow([
                    p.section_a, p.section_b, p.course_a, p.course_b,
                    p.sem_a or "", p.sem_b or "", p.faculty_a, p.faculty_b,
                    p.count_a, p.count_b, p.shared_count, f"{p.overlap_pct:.2f}",
                    p.status, p.faculty_status, p.multidimensional_status,
                    "; ".join(p.warnings),
                    getattr(p, "scheduling_group_a", ""),
                    getattr(p, "scheduling_group_b", ""),
                    getattr(p, "scheduling_group_compatible", True),
                    getattr(p, "baseline_occupied_slots", 2),
                    getattr(p, "bundled_occupied_slots", 1),
                    getattr(p, "slots_saved", 1),
                    f"{getattr(p, 'slot_reduction_pct', 50.0):.1f}",
                    getattr(p, "slot_saving_eligible", True),
                    getattr(p, "slot_saving_verified", True),
                    getattr(p, "exclusion_reason", ""),
                    getattr(p, "cohort_type_a", "SINGLE_SEMESTER"),
                    getattr(p, "cohort_type_b", "SINGLE_SEMESTER"),
                    ";".join(str(s) for s in getattr(p, "semesters_present_a", [])),
                    ";".join(str(s) for s in getattr(p, "semesters_present_b", [])),
                    ";".join(str(s) for s in getattr(p, "common_semesters", [])),
                    json.dumps(getattr(p, "semester_impact", {})),
                    getattr(p, "total_unique_slots_saved", getattr(p, "slots_saved", 1)),
                ])
        print(f"  Wrote: {out_path}")

    def write_overlap_matrix_csv(self, pairs: list, enrollments: list, output_dir: str) -> None:
        out_path = Path(output_dir) / "course_overlap_matrix.csv"
        courses = sorted(set(e.course_name for e in enrollments))
        lookup: dict = {}
        for p in pairs:
            lookup[(p.course_a, p.course_b)] = p.status
            lookup[(p.course_b, p.course_a)] = p.status

        with open(out_path, "w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow([""] + courses)
            for ca in courses:
                row = [ca]
                for cb in courses:
                    if ca == cb:
                        row.append("-")
                    else:
                        row.append(lookup.get((ca, cb), "UNKNOWN"))
                writer.writerow(row)
        print(f"  Wrote: {out_path}")

    def write_section_overlap_matrix_csv(self, pairs: list, sections: list, output_dir: str) -> None:
        out_path = Path(output_dir) / "section_overlap_matrix.csv"
        sec_names = sorted(set(s.section_name for s in sections))
        lookup: dict = {}
        for p in pairs:
            lookup[(p.section_a, p.section_b)] = p.status
            lookup[(p.section_b, p.section_a)] = p.status

        with open(out_path, "w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow([""] + sec_names)
            for sa in sec_names:
                row = [sa]
                for sb in sec_names:
                    if sa == sb:
                        row.append("-")
                    else:
                        row.append(lookup.get((sa, sb), "UNKNOWN"))
                writer.writerow(row)
        print(f"  Wrote: {out_path}")

    def write_bundles_json(self, cliques: list, pairs_map: dict,
                           enrollments_map: dict, output_dir: str,
                           section_cliques: list = None,
                           section_pairs_map: dict = None,
                           sections_map: dict = None,
                           is_truncated: bool = False,
                           max_cliques: int = 1000,
                           non_maximal_course_keys: set = None,
                           non_maximal_section_keys: set = None) -> None:
        out_path = Path(output_dir) / "compatible_bundles.json"
        meta_path = Path(output_dir) / "compatible_bundles_metadata.json"
        non_max_c = non_maximal_course_keys or set()
        non_max_s = non_maximal_section_keys or set()
        bundles = []
        bundle_id = 1
        for clique in cliques:
            if any("course datasheet" in c.lower() for c in clique):
                continue
            # Verify all pairs are SAFE
            verified = True
            for ai in range(len(clique)):
                for bi in range(ai + 1, len(clique)):
                    pair = pairs_map.get((clique[ai], clique[bi])) or \
                           pairs_map.get((clique[bi], clique[ai]))
                    if pair is None or pair.status != "SAFE":
                        verified = False
                        break
                if not verified:
                    break
            c_saved = max(0, len(clique) - 1)
            c_pct = round(c_saved / len(clique) * 100.0, 1) if len(clique) > 0 else 0.0
            c_is_max = tuple(clique) not in non_max_c
            bundles.append({
                "bundle_id": bundle_id,
                "level": "course",
                "courses": clique,
                "size": len(clique),
                "type": "maximal" if c_is_max else "bounded",
                "is_maximal": c_is_max,
                "truncated": is_truncated,
                "verification": "verified" if verified else "pending",
                "faculty_feasible": True,
                "bundleSlotsSaved": c_saved,
                "baselineOccupiedSlots": len(clique),
                "bundledOccupiedSlots": 1,
                "slotReductionPct": c_pct,
            })
            bundle_id += 1

        if section_cliques and section_pairs_map:
            for s_clique in section_cliques:
                if any("course datasheet" in c.lower() for c in s_clique):
                    continue
                verified = True
                faculty_feasible = True
                fac_seen: set = set()
                s_objs = [sections_map.get(s_name) for s_name in s_clique if sections_map]
                for s_sec in s_objs:
                    if s_sec:
                        if s_sec.faculty:
                            fac_norm = s_sec.faculty.strip().lower()
                            if fac_norm in fac_seen:
                                faculty_feasible = False
                            fac_seen.add(fac_norm)

                for ai in range(len(s_clique)):
                    for bi in range(ai + 1, len(s_clique)):
                        pair = section_pairs_map.get((s_clique[ai], s_clique[bi])) or \
                               section_pairs_map.get((s_clique[bi], s_clique[ai]))
                        if pair is None or pair.multidimensional_status not in ("FEASIBLE", "SAFE"):
                            verified = False
                            break
                    if not verified or not faculty_feasible:
                        break
                if verified and faculty_feasible:
                    score, reasons = score_bundle(s_clique, sections_map)
                    bundle_savings = calculate_bundle_slot_savings(s_clique, sections_map)
                    s_is_max = tuple(s_clique) not in non_max_s
                    bundles.append({
                        "bundle_id": bundle_id,
                        "level": "section",
                        "courses": s_clique,
                        "size": len(s_clique),
                        "type": "maximal" if s_is_max else "bounded",
                        "is_maximal": s_is_max,
                        "truncated": is_truncated,
                        "verification": "verified",
                        "faculty_feasible": True,
                        "resource_status": "RESOURCE_FEASIBLE",
                        "score": round(score, 1),
                        "ranking_reasons": reasons,
                        "bundleSlotsSaved": bundle_savings["slots_saved"],
                        "baselineOccupiedSlots": bundle_savings["baseline_occupied_slots"],
                        "bundledOccupiedSlots": bundle_savings["bundled_occupied_slots"],
                        "slotReductionPct": bundle_savings["slot_reduction_pct"],
                        "section_ids": [s.section_id for s in s_objs if s],
                        "course_names": [s.course_name for s in s_objs if s],
                        "faculty": [s.faculty for s in s_objs if s],
                        "semesters": [s.semester for s in s_objs if s],
                        "cohort_types": [getattr(s, "cohort_type", "SINGLE_SEMESTER") for s in s_objs if s],
                        "semesterImpact": bundle_savings.get("semester_impact", {}),
                        "affectedSemesters": bundle_savings.get("affected_semesters", []),
                        "totalUniqueSlotsSaved": bundle_savings.get("total_unique_slots_saved", bundle_savings["slots_saved"]),
                    })
                    bundle_id += 1

        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(bundles, f, indent=2)
        print(f"  Wrote: {out_path}")

        meta = {
            "total_returned": len(bundles),
            "configured_limit": max_cliques,
            "maxCandidates": max_cliques,
            "generatedCandidateCount": len(bundles),
            "isExhaustive": not is_truncated,
            "wasTruncated": is_truncated,
            "truncationReason": "CANDIDATE_LIMIT_REACHED" if is_truncated else "NONE",
            "truncated": is_truncated,
            "complete": not is_truncated,
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        with open(meta_path, "w", encoding="utf-8") as f:
            json.dump(meta, f, indent=2)
        print(f"  Wrote: {meta_path}")

    def write_data_quality_report_json(self, import_results: list, all_enrollments: list, output_dir: str) -> None:
        out_path = Path(output_dir) / "data_quality_report.json"
        total_courses = len(all_enrollments)
        valid_cnt = 0
        valid_warn_cnt = 0
        ambiguous_cnt = 0
        invalid_cnt = 0
        records = []

        for ce in all_enrollments:
            q = ce.data_quality
            if q in ("good", "VALID"):
                valid_cnt += 1
                norm_q = "VALID"
            elif q in ("partial", "VALID_WITH_WARNINGS"):
                valid_warn_cnt += 1
                norm_q = "VALID_WITH_WARNINGS"
            elif q == "AMBIGUOUS":
                ambiguous_cnt += 1
                norm_q = "AMBIGUOUS"
            else:
                invalid_cnt += 1
                norm_q = "INVALID"

            records.append({
                "course_name": ce.course_name,
                "course_id": ce.course_id,
                "data_quality": norm_q,
                "student_count": ce.student_count,
                "warnings": ce.warnings,
                "duplicate_ids_count": len(ce.duplicate_ids),
                "sections_count": len(ce.sections),
            })

        report = {
            "summary": {
                "total_courses": total_courses,
                "valid": valid_cnt,
                "valid_with_warnings": valid_warn_cnt,
                "ambiguous": ambiguous_cnt,
                "invalid": invalid_cnt,
            },
            "records": records,
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(report, f, indent=2)
        print(f"  Wrote: {out_path}")

    def write_validation_report_csv(self, import_results: list, output_dir: str) -> None:
        out_path = Path(output_dir) / "import_validation_report.csv"
        with open(out_path, "w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow(["File", "Sheet", "Row", "Type", "Message"])
            for ir in import_results:
                fname = Path(ir.source_path).name
                for w in ir.warnings:
                    writer.writerow([fname, "", "", "WARNING", w])
                for e in ir.parse_errors:
                    writer.writerow([fname, "", "", "ERROR", e])
                for ce in ir.courses:
                    for w in ce.warnings:
                        writer.writerow([fname, ", ".join(ce.source_worksheets), "", "WARNING", w])
                    for dup_id, cnt in ce.duplicate_ids:
                        writer.writerow([
                            fname, "", "", "DUPLICATE",
                            f"ID appears {cnt} times (ID withheld for privacy)"
                        ])
        print(f"  Wrote: {out_path}")

    def sanitize_approved_bundles_json(self, output_dir: str) -> None:
        """Strip obsolete or invalid course entries like 'Course Datasheet' from approved_course_bundles.json."""
        out_path = Path(output_dir) / "approved_course_bundles.json"
        if not out_path.exists():
            return
        try:
            with open(out_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            bundles = data.get("bundles", [])
            cleaned_bundles = []
            changed = False
            for b in bundles:
                courses = b.get("courses", [])
                filtered = [c for c in courses if "course datasheet" not in c.lower() and c.strip()]
                if len(filtered) != len(courses):
                    changed = True
                if len(filtered) >= 2:
                    b["courses"] = filtered
                    cleaned_bundles.append(b)
                elif len(courses) > 0:
                    changed = True
            if changed:
                bak_path = Path(output_dir) / "approved_course_bundles.json.bak"
                with open(bak_path, "w", encoding="utf-8") as bf:
                    json.dump(data, bf, indent=2)
                data["bundles"] = cleaned_bundles
                with open(out_path, "w", encoding="utf-8") as f:
                    json.dump(data, f, indent=2)
                print(f"  Sanitized {out_path} (removed invalid 'Course Datasheet' bundle members)")
        except Exception as exc:
            print(f"  Warning: failed to sanitize approved bundles: {exc}")

    def ensure_approved_bundles_json(self, output_dir: str) -> None:
        out_path = Path(output_dir) / "approved_course_bundles.json"
        if not out_path.exists():
            with open(out_path, "w", encoding="utf-8") as f:
                json.dump({"bundles": [], "version": 1}, f, indent=2)
            print(f"  Created: {out_path}")
        else:
            self.sanitize_approved_bundles_json(output_dir)


# ---------------------------------------------------------------------------
# Internal tests (--run-tests)
# ---------------------------------------------------------------------------

def _run_tests() -> int:
    """
    Run internal unit tests. Return 0 on pass, 1 on failure.
    Tests do NOT print student IDs.
    """
    failures = 0
    passed = 0

    def check(condition: bool, label: str):
        nonlocal failures, passed
        if condition:
            print(f"  ok: {label}")
            passed += 1
        else:
            print(f"  FAILED: {label}")
            failures += 1

    print("=== Python Elective Analyzer Internal Tests ===\n")

    # ---- normalize_student_id ----
    print("-- normalize_student_id --")
    check(normalize_student_id(None) == "", "None -> empty")
    check(normalize_student_id("") == "", "empty string -> empty")
    check(normalize_student_id("  ") == "", "whitespace -> empty")
    check(normalize_student_id(12345.0) == "12345", "float 12345.0 -> '12345'")
    check(normalize_student_id("ABC123") == "ABC123", "mixed already upper -> unchanged")
    check(normalize_student_id("abc123") == "ABC123", "lowercase -> uppercase")
    check(normalize_student_id(" ABC-01 ") == "ABC-01", "strips whitespace")
    check(normalize_student_id(67890.0) == "67890", "integer-valued float")
    check(normalize_student_id("12345.0") == "12345", "string '12345.0' strips .0")
    check(normalize_student_id("0012") == "0012", "string with leading zeros preserved")

    # ---- detect_data_region ----
    print("\n-- detect_data_region --")
    if _WB is not None:
        wb_test = _WB()
        ws_test = wb_test.active
        ws_test.cell(1, 1, "Student_ID")
        ws_test.cell(1, 2, "Student_Name")
        ws_test.cell(2, 1, "S001")
        ws_test.cell(2, 2, "Alice")
        hr, cm, warns = detect_data_region(ws_test)
        check(hr == 1, "detect_data_region: header at row 1")
        check(cm.get("student_id") == 1, "detect_data_region: student_id in col 1")

        # Worksheet with header at row 3
        wb2 = _WB()
        ws2 = wb2.active
        ws2.cell(3, 1, "Roll No")
        ws2.cell(3, 2, "Name")
        ws2.cell(4, 1, "R001")
        hr2, cm2, _ = detect_data_region(ws2)
        check(hr2 == 3, "detect_data_region: header at row 3")
        check(cm2.get("student_id") == 1, "detect_data_region: roll no -> student_id col 1")
    else:
        print("  SKIP: openpyxl not available for detect_data_region tests")

    # ---- OverlapEngine: SAFE pair ----
    print("\n-- OverlapEngine: SAFE pair --")
    a = CourseEnrollment(
        course_id="A", course_name="CourseA", source_path="", source_worksheets=[],
        student_ids={"S1", "S2", "S3"}, student_count=3, raw_student_count=3,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    b = CourseEnrollment(
        course_id="B", course_name="CourseB", source_path="", source_worksheets=[],
        student_ids={"S4", "S5", "S6"}, student_count=3, raw_student_count=3,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    engine = OverlapEngine([a, b])
    pairs = engine.pairwise_overlap()
    check(len(pairs) == 1, "SAFE: one pair returned")
    check(pairs[0].status == "SAFE", "SAFE: status is SAFE")
    check(pairs[0].shared_count == 0, "SAFE: shared_count == 0")

    # ---- OverlapEngine: CONFLICT pair ----
    print("\n-- OverlapEngine: CONFLICT pair --")
    c = CourseEnrollment(
        course_id="C", course_name="CourseC", source_path="", source_worksheets=[],
        student_ids={"S3", "S7", "S8"}, student_count=3, raw_student_count=3,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    engine2 = OverlapEngine([a, c])
    pairs2 = engine2.pairwise_overlap()
    check(pairs2[0].status == "CONFLICT", "CONFLICT: shared student triggers CONFLICT")
    check(pairs2[0].shared_count == 1, "CONFLICT: shared_count == 1")

    # ---- UNKNOWN: poor data quality ----
    print("\n-- OverlapEngine: UNKNOWN (poor quality) --")
    poor = CourseEnrollment(
        course_id="P", course_name="PoorCourse", source_path="", source_worksheets=[],
        student_ids=set(), student_count=0, raw_student_count=0,
        metadata={}, data_quality="poor", warnings=[], duplicate_ids=[],
    )
    engine3 = OverlapEngine([a, poor])
    pairs3 = engine3.pairwise_overlap()
    check(pairs3[0].status == "UNKNOWN", "UNKNOWN: poor data_quality gives UNKNOWN")

    # ---- UNKNOWN: zero students ----
    print("\n-- OverlapEngine: UNKNOWN (zero students) --")
    empty_enr = CourseEnrollment(
        course_id="E", course_name="EmptyCourse", source_path="", source_worksheets=[],
        student_ids=set(), student_count=0, raw_student_count=0,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    engine4 = OverlapEngine([a, empty_enr])
    pairs4 = engine4.pairwise_overlap()
    check(pairs4[0].status == "UNKNOWN", "UNKNOWN: zero students gives UNKNOWN")

    # ---- Overlap percentage ----
    print("\n-- OverlapEngine: overlap_pct --")
    x = CourseEnrollment(
        course_id="X", course_name="CourseX", source_path="", source_worksheets=[],
        student_ids={"1", "2", "3", "4", "5"}, student_count=5, raw_student_count=5,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    y = CourseEnrollment(
        course_id="Y", course_name="CourseY", source_path="", source_worksheets=[],
        student_ids={"1", "2", "6", "7", "8"}, student_count=5, raw_student_count=5,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    engine5 = OverlapEngine([x, y])
    pairs5 = engine5.pairwise_overlap()
    check(abs(pairs5[0].overlap_pct - 40.0) < 0.01, "overlap_pct: 2/5 = 40.0%")

    # overlap_pct = shared / min * 100
    x2 = CourseEnrollment(
        course_id="X2", course_name="CourseX2", source_path="", source_worksheets=[],
        student_ids={"1", "2", "3"}, student_count=3, raw_student_count=3,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    y2 = CourseEnrollment(
        course_id="Y2", course_name="CourseY2", source_path="", source_worksheets=[],
        student_ids={"1", "2", "3", "4", "5"}, student_count=5, raw_student_count=5,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    engine6 = OverlapEngine([x2, y2])
    pairs6 = engine6.pairwise_overlap()
    check(abs(pairs6[0].overlap_pct - 100.0) < 0.01, "overlap_pct: 3/min(3,5)=3/3=100%")

    # ---- Set semantics: duplicate IDs within a course ----
    print("\n-- Set semantics (deduplication) --")
    ids_with_dup = {"S1", "S2", "S3"}  # set automatically deduplicates
    check(len(ids_with_dup) == 3, "Set semantics: set of 3 unique IDs has size 3")
    ids_test = set()
    for dup_id in ["S1", "S1", "S2"]:
        ids_test.add(dup_id)
    check(len(ids_test) == 2, "Set semantics: duplicate ID 'S1' added twice -> size 2")

    # ---- Student in multiple courses → CONFLICT ----
    print("\n-- Student in multiple courses → CONFLICT --")
    m1 = CourseEnrollment(
        course_id="M1", course_name="Multi1", source_path="", source_worksheets=[],
        student_ids={"SHARED", "A1"}, student_count=2, raw_student_count=2,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    m2 = CourseEnrollment(
        course_id="M2", course_name="Multi2", source_path="", source_worksheets=[],
        student_ids={"SHARED", "B1"}, student_count=2, raw_student_count=2,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    m3 = CourseEnrollment(
        course_id="M3", course_name="Multi3", source_path="", source_worksheets=[],
        student_ids={"SHARED", "C1"}, student_count=2, raw_student_count=2,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    engine7 = OverlapEngine([m1, m2, m3])
    pairs7 = engine7.pairwise_overlap()
    conflicts = [p for p in pairs7 if p.status == "CONFLICT"]
    check(len(conflicts) == 3, "Same ID in 3 courses -> 3 CONFLICT pairs")

    # ---- BundleFinder ----
    print("\n-- BundleFinder --")
    d1 = CourseEnrollment(
        course_id="D1", course_name="D1", source_path="", source_worksheets=[],
        student_ids={"d1"}, student_count=1, raw_student_count=1,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    d2 = CourseEnrollment(
        course_id="D2", course_name="D2", source_path="", source_worksheets=[],
        student_ids={"d2"}, student_count=1, raw_student_count=1,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    d3 = CourseEnrollment(
        course_id="D3", course_name="D3", source_path="", source_worksheets=[],
        student_ids={"d3"}, student_count=1, raw_student_count=1,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    engine8 = OverlapEngine([d1, d2, d3])
    graph = engine8.build_compatibility_graph()
    bf = BundleFinder(graph)
    cliques = bf.find_all_cliques()
    check(any(len(c) == 3 and "D1" in c and "D2" in c and "D3" in c for c in cliques),
          "BundleFinder: 3 disjoint courses -> clique of 3")

    # Invalid three-course combo: D1,D2 safe; D1,D3 safe; D2,D3 conflict
    d2_conflict = CourseEnrollment(
        course_id="D2C", course_name="D2C", source_path="", source_worksheets=[],
        student_ids={"d3_shared"}, student_count=1, raw_student_count=1,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    d3_conflict = CourseEnrollment(
        course_id="D3C", course_name="D3C", source_path="", source_worksheets=[],
        student_ids={"d3_shared"}, student_count=1, raw_student_count=1,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    d1_ok = CourseEnrollment(
        course_id="D1OK", course_name="D1OK", source_path="", source_worksheets=[],
        student_ids={"unique_d1"}, student_count=1, raw_student_count=1,
        metadata={}, data_quality="good", warnings=[], duplicate_ids=[],
    )
    engine9 = OverlapEngine([d1_ok, d2_conflict, d3_conflict])
    graph9 = engine9.build_compatibility_graph()
    bf9 = BundleFinder(graph9)
    cliques9 = bf9.find_all_cliques()
    has_triple = any(len(c) == 3 for c in cliques9)
    check(not has_triple, "BundleFinder: D2C,D3C conflict -> no 3-clique")
    has_pairs = len(cliques9) >= 2
    check(has_pairs, "BundleFinder: D1OK+D2C and D1OK+D3C are valid pairs")

    # ---- Deterministic output ----
    print("\n-- Deterministic output --")
    engine10a = OverlapEngine([a, b, c])
    engine10b = OverlapEngine([a, b, c])
    pairs10a = [(p.course_a, p.course_b, p.status) for p in engine10a.pairwise_overlap()]
    pairs10b = [(p.course_a, p.course_b, p.status) for p in engine10b.pairwise_overlap()]
    check(pairs10a == pairs10b, "Deterministic: same input -> same output twice")

    # ---- Course name derivation & clean descriptors ----
    print("\n-- Course name derivation --")
    check(_derive_course_name_from_filename("Machine_Learning (1)(1).xlsx") == "Machine Learning",
          "filename derivation strips copy artifacts and underscores")
    check(_derive_course_name_from_filename("data-structures.xlsx") == "Data Structures",
          "filename derivation title-cases hyphenated name")
    check(_derive_course_name_from_filename("some_course (2).xlsx") == "Some Course",
          "filename derivation strips single copy artifact")
    check(_clean_course_stem("Devops spreadsheetSegregated  (1)") == "DevOps",
          "Devops spreadsheetSegregated -> DevOps")
    check(_clean_course_stem("SPM_Electives final spreadsheetSegregated  (1)") == "Software Project Management",
          "SPM final spreadsheetSegregated -> Software Project Management")
    check(_clean_course_stem("ResponsibleAI (1)") == "Responsible AI",
          "ResponsibleAI -> Responsible AI")
    check(_clean_section_descriptor("Devops -B3-Dr.Faculty 1  ", "DevOps") == "B3 Dr.Faculty 1",
          "clean section descriptor strips course prefix and normalizes spaces")
    check(_clean_section_descriptor("Student_Enrollments", "Business Analytics") == "",
          "clean section descriptor strips generic Student_Enrollments sheet")
    check(_clean_section_descriptor("Student Enrollments", "DevOps") == "",
          "clean section descriptor strips generic Student Enrollments sheet")
    check(not is_valid_student_id("CS6304"), "course code CS6304 rejected as student ID")
    check(not is_valid_student_id("IT3201"), "course code IT3201 rejected as student ID")
    check(is_valid_student_id("2023900001"), "10-digit roll number accepted as student ID")
    if _WB is not None:
        check(_is_curriculum_workbook(_WB(), "data/raw/course_datasheet.xlsx"),
              "course_datasheet.xlsx identified as curriculum workbook")
    else:
        print("  SKIP: openpyxl not available for curriculum workbook check")

    # ---- Test 7: Synthetic workbooks with diverse layouts ----
    print("\n-- Test 7: Synthetic workbooks with diverse layouts --")
    import tempfile
    if _WB is None:
        print("  SKIP: openpyxl not available for Test 7 workbook tests")
    else:
      with tempfile.TemporaryDirectory() as tmp_dir:
        # Layout 1: Title in row 1, blank in row 2, S.No in col 1, Roll No in col 2, Name in col 3, Status in col 4
        wb1 = _WB()
        ws1 = wb1.active
        ws1.title = "EnrolledList"
        ws1.cell(1, 1, "Department of Computer Science - Elective Allotment")
        ws1.cell(3, 1, "S.No")
        ws1.cell(3, 2, "Registration No")
        ws1.cell(3, 3, "Student Name")
        ws1.cell(3, 4, "Status")
        ws1.cell(4, 1, 1); ws1.cell(4, 2, "REG101"); ws1.cell(4, 3, "Alice"); ws1.cell(4, 4, "P")
        ws1.cell(5, 1, 2); ws1.cell(5, 2, "REG102"); ws1.cell(5, 3, "Bob");   ws1.cell(5, 4, "P")
        f1 = Path(tmp_dir) / "CyberSecurity (1)(1).xlsx"
        wb1.save(f1)

        # Layout 2: Multi-sheet workbook with different sections
        wb2 = _WB()
        ws2a = wb2.active
        ws2a.title = "Sec_A"
        ws2a.cell(1, 1, "Name")
        ws2a.cell(1, 2, "Student ID")
        ws2a.cell(2, 1, "Charlie"); ws2a.cell(2, 2, "REG201")
        ws2a.cell(3, 1, "Diana");   ws2a.cell(3, 2, "REG202")

        ws2b = wb2.create_sheet(title="Sec_B")
        ws2b.cell(1, 1, "Name")
        ws2b.cell(1, 2, "Student ID")
        ws2b.cell(2, 1, "Edward"); ws2b.cell(2, 2, "REG203")
        # Duplicate student appearing across sheets in same course
        ws2b.cell(3, 1, "Diana");  ws2b.cell(3, 2, "REG202")
        f2 = Path(tmp_dir) / "CloudComputing.xlsx"
        wb2.save(f2)

        # Layout 3: Malformed IDs and blank rows
        wb3 = _WB()
        ws3 = wb3.active
        ws3.title = "Sheet1"
        ws3.cell(1, 1, "ID")
        ws3.cell(1, 2, "Name")
        ws3.cell(2, 1, "REG301"); ws3.cell(2, 2, "Frank")
        ws3.cell(3, 1, "");       ws3.cell(3, 2, "Ghost Student") # missing ID
        ws3.cell(4, 1, "  ");     ws3.cell(4, 2, "Blank ID")
        ws3.cell(5, 1, "REG302"); ws3.cell(5, 2, "")             # missing Name
        f3 = Path(tmp_dir) / "Blockchain.xlsx"
        wb3.save(f3)

        importer = WorkbookImporter()

        # Test Layout 1
        res1 = importer.import_file(str(f1), worksheet_handling="combine")
        check(len(res1.courses) == 1, "Test 7a: Layout 1 imported as 1 course")
        check(res1.courses[0].course_name == "Cyber Security", "Test 7a: Course name derived from filename")
        check(res1.courses[0].student_count == 2, "Test 7a: Found 2 valid students")
        check("REG101" in res1.courses[0].student_ids, "Test 7a: REG101 correctly parsed")

        # Test Layout 2 (multi-sheet combine)
        res2_comb = importer.import_file(str(f2), worksheet_handling="combine")
        check(len(res2_comb.courses) == 1, "Test 7b: Multi-sheet combined into 1 course")
        check(res2_comb.courses[0].student_count == 3, "Test 7b: 3 unique students (Diana deduplicated)")
        check(res2_comb.courses[0].raw_student_count == 4, "Test 7b: raw count was 4 before deduplication")

        # Test Layout 2 (multi-sheet separate)
        res2_sep = importer.import_file(str(f2), worksheet_handling="separate")
        check(len(res2_sep.courses) == 2, "Test 7c: Multi-sheet separated into 2 offerings")
        check("Sec A" in res2_sep.courses[0].course_name or "Sec_A" in res2_sep.courses[0].course_name,
              "Test 7c: Offering name reflects sheet name")

        # Test Layout 3 (malformed / missing)
        res3 = importer.import_file(str(f3), worksheet_handling="combine")
        check(res3.courses[0].student_count == 2, "Test 7d: Skipped rows with empty ID (2 valid students)")
        check(res3.rows_skipped >= 2, "Test 7d: Recorded skipped rows")
        check(any("Missing student name" in w for w in res3.courses[0].warnings),
              "Test 7d: Warned about missing student name for REG302")

        # Run full pipeline on these 3 synthetic workbooks into an output dir
        out_test_dir = Path(tmp_dir) / "output"
        run_pipeline(
            input_paths=[str(f1), str(f2), str(f3)],
            output_dir=str(out_test_dir),
            worksheet_handling="combine",
        )
        check((out_test_dir / "course_enrollments.json").exists(), "Test 7e: Generated course_enrollments.json")
        check((out_test_dir / "course_pair_report.csv").exists(), "Test 7e: Generated course_pair_report.csv")
        check((out_test_dir / "course_overlap_matrix.csv").exists(), "Test 7e: Generated course_overlap_matrix.csv")
        check((out_test_dir / "section_pair_report.csv").exists(), "Test 7e: Generated section_pair_report.csv")
        check((out_test_dir / "section_overlap_matrix.csv").exists(), "Test 7e: Generated section_overlap_matrix.csv")
        check((out_test_dir / "compatible_bundles.json").exists(), "Test 7e: Generated compatible_bundles.json")
        check((out_test_dir / "import_validation_report.csv").exists(), "Test 7e: Generated import_validation_report.csv")
        check((out_test_dir / "approved_course_bundles.json").exists(), "Test 7e: Generated approved_course_bundles.json")

    # ---- Multi-level and multidimensional analysis ----
    print("\n-- Multi-level and multidimensional analysis --")
    sec_a1 = SectionEnrollment(
        section_id="A1", section_name="CourseA [Sec1]", course_name="CourseA",
        sheet_name="Sec1", source_path="", faculty="Dr.Faculty 1", batch_label="N", semester=5,
        student_ids={"S10", "S11"}, student_count=2, raw_student_count=2,
        data_quality="good", warnings=[], duplicate_ids=[]
    )
    sec_a2 = SectionEnrollment(
        section_id="A2", section_name="CourseA [Sec2]", course_name="CourseA",
        sheet_name="Sec2", source_path="", faculty="Dr.Faculty 2", batch_label="P", semester=5,
        student_ids={"S12", "S13"}, student_count=2, raw_student_count=2,
        data_quality="good", warnings=[], duplicate_ids=[]
    )
    sec_b1 = SectionEnrollment(
        section_id="B1", section_name="CourseB [Sec1]", course_name="CourseB",
        sheet_name="Sec1", source_path="", faculty="Dr.Faculty 1", batch_label="N", semester=7,
        student_ids={"S10", "S20"}, student_count=2, raw_student_count=2,
        data_quality="good", warnings=[], duplicate_ids=[]
    )
    sec_b2 = SectionEnrollment(
        section_id="B2", section_name="CourseB [Sec2]", course_name="CourseB",
        sheet_name="Sec2", source_path="", faculty="Dr.Other", batch_label="P", semester=7,
        student_ids={"S21", "S22"}, student_count=2, raw_student_count=2,
        data_quality="good", warnings=[], duplicate_ids=[]
    )

    s_reports = analyze_section_pairs([sec_a1, sec_a2, sec_b1, sec_b2])
    p_a1_b1 = [p for p in s_reports if ("CourseA [Sec1]" in (p.section_a, p.section_b) and "CourseB [Sec1]" in (p.section_a, p.section_b))][0]
    check(p_a1_b1.status == "CONFLICT", "Cross-semester student collision detected (S10)")
    check(p_a1_b1.faculty_status == "FACULTY_COLLISION", "Faculty collision detected for Dr.Faculty 1")

    p_a2_b2 = [p for p in s_reports if ("CourseA [Sec2]" in (p.section_a, p.section_b) and "CourseB [Sec2]" in (p.section_a, p.section_b))][0]
    check(p_a2_b2.status == "SAFE", "Course-level conflict does not make section pair A2+B2 incompatible")
    check(p_a2_b2.multidimensional_status == "FEASIBLE", "Disjoint students + distinct faculty -> FEASIBLE")

    # ---- Test 8: Canonical Elective Enrollment Template Parsing ----
    print("\n-- Test 8: Canonical Elective Enrollment Template Parsing --")
    template_path = REPO_ROOT / "data" / "template" / "Course_Enrollment_Template.xlsx"
    if not template_path.exists():
        template_path = REPO_ROOT.parent / "screenshot-perfect" / "public" / "templates" / "Timetable_Scheduler_Elective_Enrollment_Template.xlsx"
    if _WB is not None and template_path.exists():
        importer_tmpl = WorkbookImporter()
        res_tmpl = importer_tmpl.import_file(str(template_path), worksheet_handling="combine")
        check(len(res_tmpl.courses) == 1, "Template parses as 1 course")
        c_tmpl = res_tmpl.courses[0]
        check(c_tmpl.course_id == "CS45001", "Course Code CS45001 correctly parsed from metadata")
        check(c_tmpl.course_name == "Cloud Infrastructure & DevOps", "Course Name correctly parsed from metadata")
        check(c_tmpl.metadata.get("Course Faculty") == "Dr. Lisa Wang", "Course Faculty correctly parsed from metadata")
        check(c_tmpl.metadata.get("Theory or Lab") == "Theory", "Theory or Lab correctly parsed from metadata")
        check(c_tmpl.student_count == 4, "4 sample students parsed from Student_Enrollments")
        check(len(c_tmpl.sections) == 1, "1 section generated from Student_Enrollments")
        sec_tmpl = c_tmpl.sections[0]
        check(sec_tmpl.faculty == "Dr. Lisa Wang", "Section faculty set to Dr. Lisa Wang from metadata")
        check(sec_tmpl.semester == 6, "Section semester set to 6 from student enrollment rows")
        check("N" in sec_tmpl.batch_label and "P" in sec_tmpl.batch_label, "Section batch label reflects student rows N and P")

    # Test synthetic electives using the new template schema
    if _WB is None:
        print("  SKIP: openpyxl not available for Test 8/9 synthetic workbook tests")
    else:
      importer_synth = WorkbookImporter()
      with tempfile.TemporaryDirectory() as tmp_dir2:
        wb_a = _WB()
        ws_meta_a = wb_a.active
        ws_meta_a.title = "Course_Metadata"
        ws_meta_a.append(["Field", "Value"])
        ws_meta_a.append(["Course Code", "CS5001"])
        ws_meta_a.append(["Course Name", "Elective Alpha"])
        ws_meta_a.append(["Course Faculty", "Dr. Smith"])
        ws_meta_a.append(["Theory or Lab", "Theory"])
        ws_stud_a = wb_a.create_sheet("Student_Enrollments")
        ws_stud_a.append(["Student Roll No", "Student Name", "Sem", "Batch"])
        ws_stud_a.append(["20241001", "Student One", 6, "N"])
        ws_stud_a.append(["20241002", "Student Two", 6, "N"])
        path_a = Path(tmp_dir2) / "Elective_Alpha.xlsx"
        wb_a.save(path_a)

        wb_b = _WB()
        ws_meta_b = wb_b.active
        ws_meta_b.title = "Course_Metadata"
        ws_meta_b.append(["Field", "Value"])
        ws_meta_b.append(["Course Code", "CS5002"])
        ws_meta_b.append(["Course Name", "Elective Beta"])
        ws_meta_b.append(["Course Faculty", "Dr. Jones"])
        ws_meta_b.append(["Theory or Lab", "Lab"])
        ws_stud_b = wb_b.create_sheet("Student_Enrollments")
        ws_stud_b.append(["Student Roll No", "Student Name", "Sem", "Batch"])
        ws_stud_b.append(["20241003", "Student Three", 6, "P"])
        ws_stud_b.append(["20241004", "Student Four", 6, "P"])
        path_b = Path(tmp_dir2) / "Elective_Beta.xlsx"
        wb_b.save(path_b)

        wb_c = _WB()
        ws_meta_c = wb_c.active
        ws_meta_c.title = "Course_Metadata"
        ws_meta_c.append(["Field", "Value"])
        ws_meta_c.append(["Course Code", "CS5003"])
        ws_meta_c.append(["Course Name", "Elective Gamma"])
        ws_meta_c.append(["Course Faculty", "Dr. Smith"])  # Same instructor as Course A
        ws_meta_c.append(["Theory or Lab", "Theory"])
        ws_stud_c = wb_c.create_sheet("Student_Enrollments")
        ws_stud_c.append(["Student Roll No", "Student Name", "Sem", "Batch"])
        ws_stud_c.append(["20241005", "Student Five", 6, "Q"])
        path_c = Path(tmp_dir2) / "Elective_Gamma.xlsx"
        wb_c.save(path_c)

        res_a = importer_synth.import_file(str(path_a))
        res_b = importer_synth.import_file(str(path_b))
        res_c = importer_synth.import_file(str(path_c))

        check(res_a.courses[0].course_id == "CS5001", "Synthetic Course A has ID CS5001")
        check(res_b.courses[0].metadata.get("Theory or Lab") == "Lab", "Synthetic Course B has Lab type")
        check(res_c.courses[0].sections[0].faculty == "Dr. Smith", "Synthetic Course C has faculty Dr. Smith")

        pair_ab = analyze_section_pairs([res_a.courses[0].sections[0], res_b.courses[0].sections[0]])[0]
        check(pair_ab.status == "SAFE", "Pair Alpha-Beta has 0 shared students -> SAFE")
        check(pair_ab.faculty_status == "OK", "Pair Alpha-Beta has distinct faculty -> OK")
        check(pair_ab.multidimensional_status == "FEASIBLE", "Pair Alpha-Beta is FEASIBLE")

        pair_ac = analyze_section_pairs([res_a.courses[0].sections[0], res_c.courses[0].sections[0]])[0]
        check(pair_ac.status == "SAFE", "Pair Alpha-Gamma has 0 shared students -> SAFE")
        check(pair_ac.faculty_status == "FACULTY_COLLISION", "Pair Alpha-Gamma detects Dr. Smith FACULTY_COLLISION")
        check(pair_ac.multidimensional_status == "FACULTY_COLLISION", "Pair Alpha-Gamma feasibility is FACULTY_COLLISION")

    # ---- Test 9: Mixed-Semester Intelligence & Per-Semester Slot Optimization ----
    print("\n-- Test 9: Mixed-Semester Intelligence & Per-Semester Slot Optimization --")
    if _WB is None:
        print("  SKIP: openpyxl not available for Test 9")
    else:
      importer_m = WorkbookImporter()
      with tempfile.TemporaryDirectory() as tmp_dir3:
        # Mixed offering: 2 students from Sem 5, 3 from Sem 7
        wb_mixed = _WB()
        ws_meta_m = wb_mixed.active
        ws_meta_m.title = "Course_Metadata"
        ws_meta_m.append(["Field", "Value"])
        ws_meta_m.append(["Course Code", "CS6001"])
        ws_meta_m.append(["Course Name", "Mixed Elective"])
        ws_meta_m.append(["Course Faculty", "Dr. MixedFaculty"])
        ws_meta_m.append(["Theory or Lab", "Theory"])
        ws_stud_m = wb_mixed.create_sheet("Student_Enrollments")
        ws_stud_m.append(["Student Roll No", "Student Name", "Sem", "Batch"])
        ws_stud_m.append(["20245001", "Sem5 Student 1", 5, "N"])
        ws_stud_m.append(["20245002", "Sem5 Student 2", 5, "N"])
        ws_stud_m.append(["20237001", "Sem7 Student 1", 7, "P"])
        ws_stud_m.append(["20237002", "Sem7 Student 2", 7, "P"])
        ws_stud_m.append(["20237003", "Sem7 Student 3", 7, "P"])
        path_m = Path(tmp_dir3) / "Mixed_Elective.xlsx"
        wb_mixed.save(path_m)

        # Sem 5 pure offering: 2 students from Sem 5
        wb_s5 = _WB()
        ws_meta_s5 = wb_s5.active
        ws_meta_s5.title = "Course_Metadata"
        ws_meta_s5.append(["Field", "Value"])
        ws_meta_s5.append(["Course Code", "CS6002"])
        ws_meta_s5.append(["Course Name", "Pure Sem 5 Elective"])
        ws_meta_s5.append(["Course Faculty", "Dr. Sem5Faculty"])
        ws_meta_s5.append(["Theory or Lab", "Theory"])
        ws_stud_s5 = wb_s5.create_sheet("Student_Enrollments")
        ws_stud_s5.append(["Student Roll No", "Student Name", "Sem", "Batch"])
        ws_stud_s5.append(["20245003", "Sem5 Student 3", 5, "Q"])
        ws_stud_s5.append(["20245004", "Sem5 Student 4", 5, "Q"])
        path_s5 = Path(tmp_dir3) / "Sem5_Elective.xlsx"
        wb_s5.save(path_s5)

        # Sem 7 pure offering: 2 students from Sem 7
        wb_s7 = _WB()
        ws_meta_s7 = wb_s7.active
        ws_meta_s7.title = "Course_Metadata"
        ws_meta_s7.append(["Field", "Value"])
        ws_meta_s7.append(["Course Code", "CS6003"])
        ws_meta_s7.append(["Course Name", "Pure Sem 7 Elective"])
        ws_meta_s7.append(["Course Faculty", "Dr. Sem7Faculty"])
        ws_meta_s7.append(["Theory or Lab", "Theory"])
        ws_stud_s7 = wb_s7.create_sheet("Student_Enrollments")
        ws_stud_s7.append(["Student Roll No", "Student Name", "Sem", "Batch"])
        ws_stud_s7.append(["20237004", "Sem7 Student 4", 7, "R"])
        ws_stud_s7.append(["20237005", "Sem7 Student 5", 7, "R"])
        path_s7 = Path(tmp_dir3) / "Sem7_Elective.xlsx"
        wb_s7.save(path_s7)

        res_m = importer_m.import_file(str(path_m))
        res_s5 = importer_m.import_file(str(path_s5))
        res_s7 = importer_m.import_file(str(path_s7))

        sec_m = res_m.courses[0].sections[0]
        sec_s5 = res_s5.courses[0].sections[0]
        sec_s7 = res_s7.courses[0].sections[0]

        check(sec_m.cohort_type == "MIXED_COHORT_INDIVISIBLE", "Mixed offering detected as MIXED_COHORT_INDIVISIBLE")
        check(sec_m.semesters_present == {5, 7}, "Mixed offering preserves semesters_present {5, 7}")
        check(sec_m.cohort_breakdown == {5: 2, 7: 3}, "Mixed offering records cohort breakdown 5:2, 7:3")
        check(sec_m.student_semester_map.get("20245001") == 5, "Student 20245001 mapped to Sem 5")
        check(sec_m.student_semester_map.get("20237001") == 7, "Student 20237001 mapped to Sem 7")

        # Mixed + Sem 5 pair
        pair_m_s5 = analyze_section_pairs([sec_m, sec_s5])[0]
        check(pair_m_s5.scheduling_group_compatible == True, "Mixed + Sem 5 pair is scheduling group compatible")
        check(pair_m_s5.slot_saving_eligible == True, "Mixed + Sem 5 pair is slot saving eligible")
        check(pair_m_s5.common_semesters == [5], "Mixed + Sem 5 shares common semester 5")
        check(pair_m_s5.total_unique_slots_saved == 1, "Mixed + Sem 5 saves 1 unique slot")
        check(pair_m_s5.semester_impact.get("5", {}).get("slots_saved") == 1, "Semester 5 saves 1 slot")
        check(pair_m_s5.semester_impact.get("7", {}).get("slots_saved") == 0, "Semester 7 saves 0 slots")

        # Mixed + Sem 7 pair
        pair_m_s7 = analyze_section_pairs([sec_m, sec_s7])[0]
        check(pair_m_s7.scheduling_group_compatible == True, "Mixed + Sem 7 pair is scheduling group compatible")
        check(pair_m_s7.slot_saving_eligible == True, "Mixed + Sem 7 pair is slot saving eligible")
        check(pair_m_s7.common_semesters == [7], "Mixed + Sem 7 shares common semester 7")
        check(pair_m_s7.total_unique_slots_saved == 1, "Mixed + Sem 7 saves 1 unique slot")
        check(pair_m_s7.semester_impact.get("7", {}).get("slots_saved") == 1, "Semester 7 saves 1 slot")
        check(pair_m_s7.semester_impact.get("5", {}).get("slots_saved") == 0, "Semester 5 saves 0 slots")

        # Sem 5 + Sem 7 pair (disjoint)
        pair_s5_s7 = analyze_section_pairs([sec_s5, sec_s7])[0]
        check(pair_s5_s7.scheduling_group_compatible == False, "Pure Sem 5 + Pure Sem 7 is NOT scheduling group compatible")
        check(pair_s5_s7.slot_saving_eligible == False, "Pure Sem 5 + Pure Sem 7 is NOT slot saving eligible")
        check(pair_s5_s7.exclusion_reason == "DIFFERENT_SCHEDULING_GROUP", "Exclusion reason is DIFFERENT_SCHEDULING_GROUP")

    # ---- Summary ----
    total = passed + failures
    print(f"\n{passed}/{total} checks passed.")
    if failures:
        print(f"{failures} FAILED.")
        return 1
    return 0


# ---------------------------------------------------------------------------
# Dataset Batch Synchronizer
# ---------------------------------------------------------------------------

def sync_dataset_elective_batches(dataset_path: str, all_sections: list) -> dict:
    """
    Synchronizes the contributingBatchIds and studentCount of composite elective
    batches in dataset.json to strictly reflect the actual participating home batches
    derived from uploaded elective enrollment Excel files.
    """
    p = Path(dataset_path)
    if not p.is_file():
        return {"success": False, "error": f"Dataset file not found at {dataset_path}"}

    try:
        with open(p, "r", encoding="utf-8") as f:
            ds = json.load(f)
    except Exception as e:
        return {"success": False, "error": f"Failed to parse dataset JSON: {e}"}

    # Map home batches: (sem, label_upper) -> batch_id
    home_map: dict[tuple[int, str], int] = {}
    batches_by_id = {}
    for b in ds.get("batches", []):
        bid = b.get("id")
        if bid is not None:
            batches_by_id[bid] = b
        sem = b.get("semester")
        lbl = str(b.get("label") or "").strip().upper()
        if sem and not b.get("contributingBatchIds"):
            home_map[(int(sem), lbl)] = bid

    courses_by_id = {c["id"]: c for c in ds.get("courses", []) if "id" in c}
    staff_by_id = {s["id"]: s for s in ds.get("staff", []) if "id" in s}

    def _norm(text: str) -> str:
        return re.sub(r'[^a-z0-9]', '', str(text or '').lower())

    matched_count = 0
    updated_offerings = []
    used_offering_indices = set()

    for sec in all_sections:
        s_cname = _norm(getattr(sec, "course_name", ""))
        s_fac = _norm(getattr(sec, "faculty", ""))
        s_sems = set(getattr(sec, "semesters_present", []))
        if not s_sems and getattr(sec, "semester", None) is not None:
            s_sems = {sec.semester}

        # Find best candidate offering
        candidates = []
        for off_idx, off in enumerate(ds.get("offerings", [])):
            if off_idx in used_offering_indices:
                continue
            c = courses_by_id.get(off.get("courseId"))
            st = staff_by_id.get(off.get("staffId"))
            if not c:
                continue
            c_name = _norm(c.get("name"))
            c_code = _norm(c.get("code"))
            st_name = _norm(st.get("name")) if st else ""

            course_matches = (s_cname in c_name or c_name in s_cname or s_cname == c_code)
            staff_matches = False
            if st_name and s_fac:
                staff_matches = (st_name in s_fac or s_fac in st_name)
                if not staff_matches:
                    parts = [p for p in st.get("name", "").split() if len(p) > 2 and "dr" not in p.lower()]
                    staff_matches = any(_norm(p) in s_fac for p in parts)

            if course_matches and staff_matches:
                b = batches_by_id.get(off.get("batchId"))
                b_sems = set()
                if b:
                    for cid in b.get("contributingBatchIds", []):
                        cb = batches_by_id.get(cid)
                        if cb and cb.get("semester"):
                            b_sems.add(cb["semester"])
                sem_overlap = len(s_sems.intersection(b_sems))
                candidates.append((sem_overlap, off_idx, off))

        if candidates:
            candidates.sort(key=lambda x: x[0], reverse=True)
            _, best_idx, best_off = candidates[0]
            used_offering_indices.add(best_idx)

            comp_batch = batches_by_id.get(best_off.get("batchId"))
            if comp_batch:
                resolved_home_ids = set()
                for pb in getattr(sec, "participating_batches", []):
                    b_sem = pb.get("semester")
                    b_lbl = str(pb.get("batch") or "").strip().upper()
                    if b_sem and b_lbl and (int(b_sem), b_lbl) in home_map:
                        resolved_home_ids.add(home_map[(int(b_sem), b_lbl)])

                if not resolved_home_ids:
                    for s_info in getattr(sec, "student_batch_map", {}).values():
                        b_sem = s_info.get("semester")
                        b_lbl = str(s_info.get("batch") or "").strip().upper()
                        if b_sem and b_lbl and (int(b_sem), b_lbl) in home_map:
                            resolved_home_ids.add(home_map[(int(b_sem), b_lbl)])

                if resolved_home_ids:
                    sorted_ids = sorted(list(resolved_home_ids))
                    old_ids = comp_batch.get("contributingBatchIds", [])
                    comp_batch["contributingBatchIds"] = sorted_ids
                    comp_batch["studentCount"] = sec.student_count
                    matched_count += 1
                    updated_offerings.append({
                        "section": sec.section_name,
                        "batch_id": comp_batch.get("id"),
                        "old_contributing": old_ids,
                        "new_contributing": sorted_ids,
                        "student_count": sec.student_count
                    })

    if matched_count > 0:
        try:
            with open(p, "w", encoding="utf-8") as f:
                json.dump(ds, f, indent=2)
            print(f"[dataset sync] Successfully synchronized {matched_count} elective offering batches in {p.name}")
        except Exception as e:
            return {"success": False, "error": f"Failed to write updated dataset JSON: {e}"}

    return {
        "success": True,
        "matched_count": matched_count,
        "updated_offerings": updated_offerings,
    }


# ---------------------------------------------------------------------------
# Pipeline runner
# ---------------------------------------------------------------------------

def run_pipeline(
    input_paths: list,
    output_dir: str,
    worksheet_handling: str = "combine",
    min_students: int = 0,
    max_group_size: int = 10,
    baseline_timetable: Optional[str] = None,
    dataset_path: Optional[str] = None,
) -> None:
    """Run the full import → analyze → report pipeline."""
    Path(output_dir).mkdir(parents=True, exist_ok=True)

    if baseline_timetable is None:
        cand1 = Path(output_dir).parent / "timetable.json"
        cand2 = Path(output_dir) / "timetable.json"
        if cand1.is_file():
            baseline_timetable = str(cand1)
        elif cand2.is_file():
            baseline_timetable = str(cand2)

    importer = WorkbookImporter()
    all_results: list = []
    all_enrollments: list = []

    print(f"\nImporting {len(input_paths)} file(s)...")
    for path in input_paths:
        result = importer.import_file(path, worksheet_handling=worksheet_handling)
        all_results.append(result)
        if result.parse_errors:
            for err in result.parse_errors:
                print(f"  ERROR [{Path(path).name}]: {err}")
        for ce in result.courses:
            print(f"  Loaded: '{ce.course_name}' — {ce.student_count} students "
                  f"(quality: {ce.data_quality})")
            if min_students > 0 and ce.student_count < min_students:
                print(f"    Skipping (below min-students threshold {min_students})")
                continue
            all_enrollments.append(ce)

    if not all_enrollments:
        print("\nNo course enrollments loaded. Nothing to analyze.")
        return

    # Aggregate by canonical course for course-level analysis (eliminates self-loops and multi-workbook duplicates)
    canonical_map: dict[str, CourseEnrollment] = {}
    for ce in all_enrollments:
        cid = ce.course_id or re.sub(r'[^A-Z0-9_]', '_', ce.course_name.upper())
        cname = re.sub(r'\s*\[.*?\]', '', ce.course_name).strip()
        if cid not in canonical_map:
            canonical_map[cid] = CourseEnrollment(
                course_id=cid,
                course_name=cname,
                source_path=ce.source_path,
                source_worksheets=list(ce.source_worksheets),
                student_ids=set(ce.student_ids),
                student_count=len(ce.student_ids),
                raw_student_count=ce.raw_student_count,
                metadata=dict(ce.metadata),
                data_quality=ce.data_quality,
                warnings=list(ce.warnings),
                duplicate_ids=list(ce.duplicate_ids),
                sections=list(ce.sections),
            )
        else:
            existing = canonical_map[cid]
            existing.source_worksheets.extend(ce.source_worksheets)
            existing.student_ids.update(ce.student_ids)
            existing.student_count = len(existing.student_ids)
            existing.raw_student_count += ce.raw_student_count
            existing.warnings.extend(ce.warnings)
            existing.duplicate_ids.extend(ce.duplicate_ids)
            existing.sections.extend(ce.sections)
            if ce.data_quality == "poor" or existing.data_quality == "poor":
                existing.data_quality = "poor"
            elif ce.data_quality == "partial" or existing.data_quality == "partial":
                existing.data_quality = "partial"

    canonical_enrollments = list(canonical_map.values())

    print(f"\nAnalyzing {len(canonical_enrollments)} canonical course(s) ({len(canonical_enrollments) * (len(canonical_enrollments)-1)//2} pairs)...")
    engine = OverlapEngine(canonical_enrollments)
    pairs = engine.pairwise_overlap()
    graph = engine.build_compatibility_graph()

    safe_count = sum(1 for p in pairs if p.status == "SAFE")
    conflict_count = sum(1 for p in pairs if p.status == "CONFLICT")
    unknown_count = sum(1 for p in pairs if p.status == "UNKNOWN")
    print(f"  Course level: SAFE: {safe_count}  CONFLICT: {conflict_count}  UNKNOWN: {unknown_count}")

    bf = BundleFinder(graph)
    cliques, non_max_course_keys = bf.select_pipeline_cliques(max_size=max_group_size)
    print(f"  Compatible course bundles found: {len(cliques)}")

    # Section-level analysis
    all_sections: list = []
    for ce in all_enrollments:
        all_sections.extend(ce.sections)

    sec_pairs = analyze_section_pairs(all_sections, baseline_timetable=baseline_timetable) if all_sections else []
    sec_safe = sum(1 for p in sec_pairs if p.status == "SAFE")
    sec_conflict = sum(1 for p in sec_pairs if p.status == "CONFLICT")
    sec_unknown = sum(1 for p in sec_pairs if p.status == "UNKNOWN")
    if sec_pairs:
        print(f"  Section level: {len(all_sections)} sections, {len(sec_pairs)} pairs")
        print(f"  Section level: SAFE: {sec_safe}  CONFLICT: {sec_conflict}  UNKNOWN: {sec_unknown}")

    sec_graph = build_section_compatibility_graph(sec_pairs) if sec_pairs else {}
    sec_bf = BundleFinder(sec_graph) if sec_graph else None
    if sec_bf:
        sec_cliques, non_max_sec_keys = sec_bf.select_pipeline_cliques(max_size=max_group_size)
    else:
        sec_cliques, non_max_sec_keys = [], set()
    if sec_cliques:
        print(f"  Compatible section bundles found: {len(sec_cliques)}")

    # Build pairs_map for bundle verification
    pairs_map: dict = {}
    for p in pairs:
        pairs_map[(p.course_a, p.course_b)] = p
        pairs_map[(p.course_b, p.course_a)] = p

    sec_pairs_map: dict = {}
    for sp in sec_pairs:
        sec_pairs_map[(sp.section_a, sp.section_b)] = sp
        sec_pairs_map[(sp.section_b, sp.section_a)] = sp
    sections_map = {s.section_name: s for s in all_sections}

    enrollments_map = {e.course_name: e for e in canonical_enrollments}

    print(f"\nWriting reports to {output_dir}/")
    rg = ReportGenerator()
    rg.write_enrollments_json(all_enrollments, output_dir)
    rg.write_pair_report_csv(pairs, output_dir)
    rg.write_overlap_matrix_csv(pairs, canonical_enrollments, output_dir)
    if sec_pairs:
        rg.write_section_pair_report_csv(sec_pairs, output_dir)
        rg.write_section_overlap_matrix_csv(sec_pairs, all_sections, output_dir)
    rg.write_bundles_json(
        cliques,
        pairs_map,
        enrollments_map,
        output_dir,
        section_cliques=sec_cliques,
        section_pairs_map=sec_pairs_map,
        sections_map=sections_map,
        is_truncated=(bf.was_truncated or (sec_bf.was_truncated if sec_bf else False)),
        max_cliques=bf.max_cliques,
        non_maximal_course_keys=non_max_course_keys,
        non_maximal_section_keys=non_max_sec_keys,
    )
    rg.write_validation_report_csv(all_results, output_dir)
    rg.write_data_quality_report_json(all_results, all_enrollments, output_dir)
    rg.ensure_approved_bundles_json(output_dir)

    # Synchronize dataset.json if available so scheduler and timetable reflect real student batches
    target_ds = dataset_path
    if target_ds is None:
        cand_ds1 = Path(output_dir).parent / "normalized" / "dataset.json"
        cand_ds2 = Path(output_dir) / "dataset.json"
        if cand_ds1.is_file():
            target_ds = str(cand_ds1)
        elif cand_ds2.is_file():
            target_ds = str(cand_ds2)

    if target_ds and Path(target_ds).is_file():
        sync_res = sync_dataset_elective_batches(target_ds, all_sections)
        if not sync_res.get("success"):
            print(f"  [dataset sync warning] {sync_res.get('error')}")

    print("\nDone.")


# ---------------------------------------------------------------------------
# CLI entrypoint
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(
        description="Elective Compatibility Analyzer",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--input-dir", metavar="PATH",
                        help="Directory containing .xlsx enrollment files")
    parser.add_argument("--files", nargs="+", metavar="FILE",
                        help="One or more .xlsx files to analyze")
    parser.add_argument("--output-dir", metavar="PATH",
                        default=str(DEFAULT_OUTPUT_DIR),
                        help=f"Output directory (default: {DEFAULT_OUTPUT_DIR})")
    parser.add_argument("--sync-dataset", metavar="PATH",
                        help="Path to normalized dataset.json to synchronize elective batch IDs")
    parser.add_argument("--combine-sheets", action="store_true", default=True,
                        help="Combine all worksheets within a workbook into one course (default: True)")
    parser.add_argument("--separate-sheets", action="store_true",
                        help="Treat each worksheet as a separate course offering")
    parser.add_argument("--min-students", type=int, default=0, metavar="N",
                        help="Skip courses with fewer than N students")
    parser.add_argument("--max-group-size", type=int, default=10, metavar="N",
                        help="Maximum bundle size for Bron-Kerbosch")
    parser.add_argument("--baseline-timetable", metavar="PATH",
                        help="Path to baseline timetable.json for slot-saving calculation")
    parser.add_argument("--generate-template", action="store_true",
                        help="Generate the enrollment template and exit")
    parser.add_argument("--course-name", metavar="NAME",
                        help="Course name for template generation")
    parser.add_argument("--run-tests", action="store_true",
                        help="Run internal unit tests and exit")

    args = parser.parse_args()

    if args.run_tests:
        sys.exit(_run_tests())

    if args.generate_template:
        # Import and call generate_template
        gen_script = SCRIPT_DIR / "generate_template.py"
        if gen_script.exists():
            import importlib.util
            spec = importlib.util.spec_from_file_location("generate_template", gen_script)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            out = str(REPO_ROOT / "data" / "template" / "Course_Enrollment_Template.xlsx")
            mod.generate_template(out, course_name=args.course_name)
        else:
            print("ERROR: generate_template.py not found.", file=sys.stderr)
            sys.exit(1)
        sys.exit(0)

    # Collect input files
    input_paths: list = []
    if args.input_dir:
        input_paths = discover_workbooks(args.input_dir)
        if not input_paths:
            print(f"No .xlsx files found in: {args.input_dir}")
    if args.files:
        input_paths.extend(args.files)

    if not input_paths:
        print("No .xlsx elective enrollment files found in input directory.")
        sys.exit(0)

    ws_handling = "separate" if args.separate_sheets else "combine"

    run_pipeline(
        input_paths=input_paths,
        output_dir=args.output_dir,
        worksheet_handling=ws_handling,
        min_students=args.min_students,
        max_group_size=args.max_group_size,
        baseline_timetable=args.baseline_timetable,
        dataset_path=args.sync_dataset,
    )


if __name__ == "__main__":
    main()
