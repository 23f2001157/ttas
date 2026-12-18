#!/usr/bin/env python3
"""
normalize.py — reads course_data_template.xlsx (Courses sheet) and emits
the JSON schema io/json_loader consumes.

Fixed column layout (this is our own controlled template, not the raw
messy department sheet):
  1 Course Code, 2 Course Name, 3 Theory Hours, 4 Lab Hours,
  5 Theory Faculty, 6 Lab Faculty, 7 Lab Assistant, 8 Student Split-up,
  9 Lab Allotment

There is no Batch column and no Semester column. Everything about which
batch(es) a row schedules against comes entirely from Student Split-up.
When the same course code needs more than one row (e.g. two different
elective offerings, or a cross-listed section), disambiguate them
directly in the Course Name column itself — e.g. "Data Mining 1" /
"Data Mining 2" — rather than via a separate tag column.

Student Split-up format: <semester><batch>(<count>), joined by + for a
mix, e.g.:
  "6N(76)"                     — one home batch (an ordinary core row)
  "6N(55)+6P(30)"              — one offering spanning two batches, same semester
  "6Q(50)+4Q(10)+4P(15)"       — one offering spanning batches across semesters

Each distinct (semester, batch) pair seen in any Student Split-up
becomes a "home batch" record — a real batch whose own calendar can
have collisions. These are deduplicated by (semester, batch): the first
row that mentions a given pair sets its studentCount; later rows
referencing the same pair just reuse that same batch id.

For each row:
  - If Student Split-up has exactly one term, the offering schedules
    directly against that one home batch — no wrapper needed.
  - Otherwise (multiple terms — a cross-batch or cross-semester
    offering), a synthetic "section batch" is created just for this
    row, labeled after the course code and name. Its semester is left
    null (it doesn't have a single one) and its contributingBatchIds
    lists every real home batch it spans — that's what the scheduler
    checks collisions against.

If Student Split-up is blank, there's nothing to schedule this row
against at all, so it's skipped (with a warning) rather than scheduled
under a guessed batch.

Lab Allotment: Ground / First / Second / Third / Any. Defaults to Any
(with a warning) if blank or unrecognized.
"""

import json
import re
import sys
from pathlib import Path

import openpyxl

ROOM_VALUES = {"ground", "first", "second", "third", "any", "class", "classroom"}
SPLIT_TERM_RE = re.compile(r"(\d+)([A-Za-z]+)\(([0-9]+)\)")


class Registry:
    def __init__(self):
        self._next_id = 1
        self._key_to_id = {}
        self.records = []

    def get_or_create(self, key, build_record):
        if key in self._key_to_id:
            return self._key_to_id[key]
        new_id = self._next_id
        self._next_id += 1
        self._key_to_id[key] = new_id
        self.records.append(build_record(new_id))
        return new_id

    def create_new(self, build_record):
        """Always creates a fresh record, never deduplicated by key."""
        new_id = self._next_id
        self._next_id += 1
        self.records.append(build_record(new_id))
        return new_id


def derive_course_type(theory_hours, lab_hours):
    if theory_hours > 0 and lab_hours > 0:
        return "TheoryIntLab"
    if theory_hours > 0:
        return "Theory"
    if lab_hours > 0:
        return "Lab"
    return None


def clean_str(value):
    if value is None:
        return None
    text = str(value).strip()
    return text if text else None


def parse_int_cell(value, warnings, code, row_idx, field_name):
    cleaned = clean_str(value)
    if cleaned is None:
        return 0
    try:
        number = float(cleaned)
        if number != number or number in (float("inf"), float("-inf")):
            raise ValueError(cleaned)
        if number != int(number):
            warnings.append(
                f"[row {row_idx}] {code}: {field_name} {value!r} is not a whole number — truncated to {int(number)}"
            )
        return int(number)
    except (ValueError, TypeError, OverflowError):
        warnings.append(f"[row {row_idx}] {code}: invalid {field_name} {value!r} — defaulting to 0")
        return 0


def parse_split_terms(text):
    """Parses every <semester><batch>(<count>) term in the Student Split-up string."""
    if text is None:
        return []
    return [
        (int(sem), batch, int(count))
        for sem, batch, count in SPLIT_TERM_RE.findall(str(text))
    ]


def parse_split_total(terms):
    return sum(count for _, _, count in terms)



def parse_room(text, warnings, code, row_idx):
    cleaned = clean_str(text)
    if cleaned is None:
        return "Any"
    key = cleaned.strip().lower()
    if key in ("class", "classroom"):
        return "Class"
    if key not in ROOM_VALUES:
        warnings.append(f"[row {row_idx}] {code}: unrecognized Lab Allotment {cleaned!r} — defaulting to Any")
        return "Any"
    return key.capitalize()


def find_header_row(ws):
    for r in range(1, min(ws.max_row + 1, 40)):
        row_vals = [clean_str(ws.cell(r, c).value) for c in range(1, ws.max_column + 1)]
        row_lower = [v.lower() for v in row_vals if v]
        if any("course code" in v for v in row_lower) and any("theory" in v for v in row_lower) and any("lab" in v for v in row_lower):
            return r, row_vals
    for r in range(1, min(ws.max_row + 1, 40)):
        row_vals = [clean_str(ws.cell(r, c).value) for c in range(1, ws.max_column + 1)]
        row_lower = [v.lower() for v in row_vals if v]
        if any("course code" in v for v in row_lower) or any("code" in v for v in row_lower):
            return r, row_vals
    return 1, [clean_str(ws.cell(1, c).value) for c in range(1, ws.max_column + 1)]


def detect_columns(ws):
    header_idx, header_row = find_header_row(ws)
    col_map = {}
    for idx, h in enumerate(header_row, start=1):
        if not h:
            continue
        hl = h.lower()
        if "course code" in hl or ("code" in hl and "course" not in col_map):
            col_map["code"] = idx
        elif "course name" in hl or ("name" in hl and "name" not in col_map and "faculty" not in hl):
            col_map["name"] = idx
        elif "theory hours" in hl or ("theory" in hl and "hour" in hl):
            col_map["theory_hours"] = idx
        elif "lab hours" in hl or ("lab" in hl and "hour" in hl):
            col_map["lab_hours"] = idx
        elif "theory faculty" in hl or ("theory" in hl and "fac" in hl):
            col_map["theory_faculty"] = idx
        elif "lab faculty" in hl or ("lab" in hl and "fac" in hl):
            col_map["lab_faculty"] = idx
        elif "assistant" in hl:
            col_map["lab_assistant"] = idx
        elif "split" in hl or "student" in hl:
            col_map["split_up"] = idx
        elif "allotment" in hl or "room" in hl:
            col_map["room_raw"] = idx

    offset = 1 if (header_row and header_row[0] and "batch" in header_row[0].lower()) else 0
    defaults = {
        "code": 1 + offset,
        "name": 2 + offset,
        "theory_hours": 3 + offset,
        "lab_hours": 4 + offset,
        "theory_faculty": 5 + offset,
        "lab_faculty": 6 + offset,
        "lab_assistant": 7 + offset,
        "split_up": 8 + offset,
        "room_raw": 9 + offset,
    }
    for k, v in defaults.items():
        if k not in col_map:
            col_map[k] = v
    return col_map, header_idx


def build_dataset(ws, warnings):
    courses = Registry()
    staff = Registry()
    batches = Registry()
    offerings = []
    cols, header_idx = detect_columns(ws)

    for row_idx in range(header_idx + 1, ws.max_row + 1):
        code = clean_str(ws.cell(row_idx, cols["code"]).value)
        name = clean_str(ws.cell(row_idx, cols["name"]).value)
        theory_hours = ws.cell(row_idx, cols["theory_hours"]).value
        lab_hours = ws.cell(row_idx, cols["lab_hours"]).value
        theory_faculty = clean_str(ws.cell(row_idx, cols["theory_faculty"]).value)
        lab_faculty = clean_str(ws.cell(row_idx, cols["lab_faculty"]).value)
        lab_assistant = clean_str(ws.cell(row_idx, cols["lab_assistant"]).value)
        split_up = ws.cell(row_idx, cols["split_up"]).value
        room_raw = ws.cell(row_idx, cols["room_raw"]).value

        if code is None or code == "CS00000" or str(code).strip().upper().startswith("EX_") or str(code).strip().upper().startswith("EXAMPLE"):
            continue

        if code.upper() == "ROOM_COUNT":
            continue  # handled separately below, not a real course row

        theory_hours = parse_int_cell(theory_hours, warnings, code, row_idx, "Theory Hours")
        lab_hours = parse_int_cell(lab_hours, warnings, code, row_idx, "Lab Hours")
        course_type = derive_course_type(theory_hours, lab_hours)
        if course_type is None:
            warnings.append(f"[row {row_idx}] {code} has zero theory and lab hours — skipped")
            continue

        split_terms = parse_split_terms(split_up)
        if not split_terms:
            warnings.append(
                f"[row {row_idx}] {code}: no Student Split-up — nothing to schedule against, skipped"
            )
            continue

        required_room = parse_room(room_raw, warnings, code, row_idx)

        course_key = (code, name, course_type, theory_hours, lab_hours, required_room)
        course_id = courses.get_or_create(course_key, lambda cid: {
            "id": cid, "code": code, "name": name, "type": course_type,
            "theoryHours": theory_hours, "labHours": lab_hours, "requiredRoom": required_room,
        })

        # --- resolve which real batch(es) this row schedules against ---
        contributing_ids = []
        for sem, term_batch, count in split_terms:
            home_key = (sem, term_batch)
            home_id = batches.get_or_create(home_key, lambda bid, s=sem, t=term_batch, cnt=count: {
                "id": bid, "label": t, "semester": s, "parentId": None,
                "studentCount": cnt, "contributingBatchIds": [],
            })
            contributing_ids.append(home_id)

        if len(split_terms) == 1:
            # Single home batch — schedule directly against it, no wrapper needed.
            batch_id = contributing_ids[0]
        else:
            # Cross-batch/cross-semester offering: create a batch just for
            # this row, referencing every real home batch it must be
            # checked against for collisions.
            section_label = f"{code} - {name}" if name else f"{code} (row {row_idx})"
            total_count = parse_split_total(split_terms)
            batch_id = batches.create_new(lambda bid, lbl=section_label, cnt=total_count, ids=contributing_ids: {
                "id": bid, "label": lbl, "semester": None, "parentId": None,
                "studentCount": cnt, "contributingBatchIds": ids,
            })

        staff_id = None
        if theory_faculty:
            staff_id = staff.get_or_create(theory_faculty, lambda sid, n=theory_faculty: {"id": sid, "name": n})

        lab_faculty_id = None
        if lab_faculty:
            lab_faculty_id = staff.get_or_create(lab_faculty, lambda sid, n=lab_faculty: {"id": sid, "name": n})

        lab_assistant_id = None
        if lab_assistant:
            lab_assistant_id = staff.get_or_create(lab_assistant, lambda sid, n=lab_assistant: {"id": sid, "name": n})

        offerings.append({
            "courseId": course_id,
            "batchId": batch_id,
            "staffId": staff_id,
            "labFacultyId": lab_faculty_id,
            "labAssistantId": lab_assistant_id,
        })

    return {
        "courses": courses.records,
        "staff": staff.records,
        "batches": batches.records,
        "offerings": offerings,
    }


def main():
    if len(sys.argv) != 3:
        print("usage: normalize.py <course_data_template.xlsx> <output.json>")
        sys.exit(1)

    file_path = Path(sys.argv[1])
    if file_path.suffix.lower() == ".csv":
        import csv
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Courses"
        with open(file_path, "r", encoding="utf-8", errors="replace") as f:
            reader = csv.reader(f)
            for row in reader:
                ws.append(row)
    else:
        wb = openpyxl.load_workbook(file_path, data_only=True)
        if "Courses" in wb.sheetnames:
            ws = wb["Courses"]
        else:
            # Find first non-instructional sheet or fallback to active
            candidates = [s for s in wb.sheetnames if not any(k in s.lower() for k in ("instruction", "readme", "example", "guide"))]
            ws = wb[candidates[0]] if candidates else wb.active

    warnings = []
    dataset = build_dataset(ws, warnings)
    cols, header_idx = detect_columns(ws)
    
    # Check for ROOM_COUNT sentinel row
    val = None
    for row_idx in range(header_idx + 1, ws.max_row + 1):
        for c_idx in (cols.get("code", 1), 1, 2):
            cell_v = ws.cell(row_idx, c_idx).value
            if cell_v and str(cell_v).strip().upper() == "ROOM_COUNT":
                val = ws.cell(row_idx, c_idx + 1).value
                break
        if val is not None:
            break

    if val is not None:
        try:
            classroom_count = int(float(val))
        except (ValueError, TypeError, OverflowError):
            warnings.append(f"ROOM_COUNT {val!r} is not a number — defaulting to 5")
            classroom_count = 5
        if classroom_count < 1:
            warnings.append(f"ROOM_COUNT {val!r} must be at least 1 — defaulting to 5")
            classroom_count = 5
    else:
        # If not explicitly specified, allocate at least one classroom per home batch (minimum 5)
        home_batches = [
            b for b in dataset["batches"]
            if (b.get("semester") if b.get("semester") is not None else -1) >= 0
            and not b.get("contributingBatchIds")
        ]
        classroom_count = max(5, len(home_batches))

    dataset["classroomCount"] = classroom_count
    dataset["classroomCapacity"] = 80

    rooms = []
    for c in range(classroom_count):
        rooms.append({
            "id": f"Classroom {c}",
            "name": f"Classroom {c}",
            "kind": "classroom",
            "capacity": 80,
            "available": True,
            "source": "source",
        })
    rooms.append({"id": "Ground Lab", "name": "Ground Lab", "kind": "lab", "labType": "Ground", "capacity": 100, "available": True, "source": "source"})
    rooms.append({"id": "First Lab", "name": "First Lab", "kind": "lab", "labType": "First", "capacity": 36, "available": True, "source": "source"})
    rooms.append({"id": "Second Lab", "name": "Second Lab", "kind": "lab", "labType": "Second", "capacity": 100, "available": True, "source": "source"})
    rooms.append({"id": "Third Lab", "name": "Third Lab", "kind": "lab", "labType": "Third", "capacity": 100, "available": True, "source": "source"})
    dataset["rooms"] = rooms

    output_path = Path(sys.argv[2])
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with open(output_path, "w") as f:
        json.dump(dataset, f, indent=2)

    print(f"Parsed {len(dataset['courses'])} courses, {len(dataset['staff'])} staff, "
          f"{len(dataset['batches'])} batches, {len(dataset['offerings'])} offerings")
    if warnings:
        print(f"\n{len(warnings)} warnings:")
        for w in warnings:
            print(f"  - {w}")


if __name__ == "__main__":
    main()