#!/usr/bin/env python3
"""
generate_templates.py — Generates both canonical Excel templates:
1. course_data_template.xlsx (Course & Curriculum Template)
2. Course_Enrollment_Template.xlsx (Elective Enrollment Template)

Applies styling, comprehensive instructions, and realistic illustrative examples
strictly compatible with normalize.py and elective_analyzer.py.
"""

import os
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.table import Table, TableStyleInfo
from openpyxl.worksheet.datavalidation import DataValidation

def get_palette():
    return {
        "navy_header_fill": PatternFill(fill_type="solid", fgColor="1B365D"),
        "blue_header_fill": PatternFill(fill_type="solid", fgColor="2E75B6"),
        "sub_header_fill": PatternFill(fill_type="solid", fgColor="D9E1F2"),
        "example_fill": PatternFill(fill_type="solid", fgColor="F2F5F9"),
        "white_bold_11": Font(name="Calibri", size=11, bold=True, color="FFFFFF"),
        "white_bold_13": Font(name="Calibri", size=13, bold=True, color="FFFFFF"),
        "black_bold_11": Font(name="Calibri", size=11, bold=True, color="000000"),
        "body_10": Font(name="Calibri", size=10, color="000000"),
        "body_11": Font(name="Calibri", size=11, color="000000"),
        "italic_10": Font(name="Calibri", size=10, italic=True, color="595959"),
        "wrap_align": Alignment(wrap_text=True, vertical="top"),
        "center_align": Alignment(horizontal="center", vertical="center"),
        "thin_border": Border(
            left=Side(style='thin', color='D9D9D9'),
            right=Side(style='thin', color='D9D9D9'),
            top=Side(style='thin', color='D9D9D9'),
            bottom=Side(style='thin', color='D9D9D9')
        )
    }

def create_course_template(output_path: str):
    wb = openpyxl.Workbook()
    p = get_palette()

    # Sheet 1: Instructions & Examples
    ws_inst = wb.active
    ws_inst.title = "Instructions & Examples"
    ws_inst.column_dimensions["A"].width = 24
    ws_inst.column_dimensions["B"].width = 38
    ws_inst.column_dimensions["C"].width = 14
    ws_inst.column_dimensions["D"].width = 12
    ws_inst.column_dimensions["E"].width = 24
    ws_inst.column_dimensions["F"].width = 24
    ws_inst.column_dimensions["G"].width = 22
    ws_inst.column_dimensions["H"].width = 22
    ws_inst.column_dimensions["I"].width = 18

    # Title Banner
    ws_inst.merge_cells("A1:I1")
    title_cell = ws_inst["A1"]
    title_cell.value = "Timetable Scheduler — Course Curriculum Template: Instructions & Practical Examples"
    title_cell.fill = p["navy_header_fill"]
    title_cell.font = p["white_bold_13"]
    title_cell.alignment = p["center_align"]
    ws_inst.row_dimensions[1].height = 28

    instructions_text = [
        ("Purpose", "This template is the single source of truth for all course offerings scheduled by the C++ engine. Fill in your department's offerings in the 'Courses' worksheet. There is no separate Batch or Semester column: every batch a course schedules against comes strictly from the 'Student Split-up' column."),
        ("Required Sheet", "The scheduler reads from the 'Courses' worksheet. This 'Instructions & Examples' sheet is ignored by the ingestion pipeline."),
        ("Sentinel Row", "Every timetable requires a ROOM_COUNT row: set Course Code to 'ROOM_COUNT' and put the number of available classrooms in the Course Name column (e.g. Course Code = ROOM_COUNT, Course Name = 5)."),
        ("Student Split-up", "Format: <sem><batch>(<count>), joined by + for mixed cohorts. E.g., '4A(60)' for one cohort, '6A(35)+6B(35)' for cross-batch courses, or '6A(30)+8A(25)' for multi-semester electives."),
        ("Lab Allotments", "Allowed values: 'Ground', 'First', 'Second', 'Third', 'Class', or 'Any'. Use 'Class' for labs requiring classroom allotment (keeps students in their home classroom with minimal movement), or 'Ground'/'First'/'Second'/'Third'/'Any' for physical lab facilities.")
    ]

    r = 3
    for topic, desc in instructions_text:
        ws_inst.cell(row=r, column=1, value=topic).font = p["black_bold_11"]
        ws_inst.merge_cells(start_row=r, start_column=2, end_row=r, end_column=9)
        desc_cell = ws_inst.cell(row=r, column=2, value=desc)
        desc_cell.font = p["body_11"]
        desc_cell.alignment = p["wrap_align"]
        ws_inst.row_dimensions[r].height = 24
        r += 1

    r += 1
    # Examples Header Banner
    ws_inst.merge_cells(f"A{r}:I{r}")
    ex_banner = ws_inst[f"A{r}"]
    ex_banner.value = "REFERENCE EXAMPLES: Supported Course Conditions & Formats (Copy/Adapt into 'Courses' Sheet)"
    ex_banner.fill = p["blue_header_fill"]
    ex_banner.font = p["white_bold_11"]
    ex_banner.alignment = p["center_align"]
    ws_inst.row_dimensions[r].height = 22
    r += 1

    headers = [
        "Course Code", "Course Name", "Theory Hours", "Lab Hours",
        "Theory Faculty", "Lab Faculty", "Lab Assistant", "Student Split-up", "Lab Allotment"
    ]
    for c_idx, h in enumerate(headers, start=1):
        cell = ws_inst.cell(row=r, column=c_idx, value=h)
        cell.fill = p["sub_header_fill"]
        cell.font = p["black_bold_11"]
        cell.border = p["thin_border"]
    ws_inst.row_dimensions[r].height = 20
    r += 1

    # 8 Clear Realistic Examples covering all conditions:
    examples = [
        ("CS34001", "Design and Analysis of Algorithms", 3, 0, "Dr. Sarah Jenkins", "", "", "4A(60)", "Any",
         "Example 1: Theory-Only course, single faculty member, single home cohort."),
        ("CS34008", "Advanced Programming Practice Lab", 0, 3, "", "Prof. David Miller", "Mr. Robert Brown", "4A(60)", "Second",
         "Example 2: Lab-Only offering, separate lab faculty and lab assistant, specific floor allocation."),
        ("CS34002", "Database Systems & Implementation", 3, 3, "Dr. Anita Roy", "Dr. Anita Roy", "Ms. Clara Davis", "4B(65)", "Ground",
         "Example 3: Integrated Theory + Lab course with same theory/lab faculty and lab assistant."),
        ("CS34003", "Computer Networks", 3, 2, "Dr. Marcus Vance", "Dr. Marcus Vance", "", "6A(70)", "First",
         "Example 4: Integrated course delivered entirely by one instructor with First-floor lab constraint."),
        ("CS34004", "Operating Systems Architecture", 3, 3, "Dr. Kevin Zhang", "Prof. Elena Rostova", "Mr. Tariq Ali", "6B(72)", "Third",
         "Example 5: Multiple faculty assignments: theory instructor and lab instructor are distinct faculty."),
        ("CS45001", "Cloud Infrastructure & DevOps", 3, 0, "Dr. Lisa Wang", "", "", "6A(35)+6B(35)", "Any",
         "Example 6: Course allocated across multiple batches (spans 6A and 6B in same semester)."),
        ("CS45012", "Applied Machine Learning", 3, 2, "Dr. Samuel Thorne", "Dr. Samuel Thorne", "", "6A(30)+8A(25)", "Second",
         "Example 7: Multi-semester elective offering spanning Semester 6 and Semester 8 cohorts."),
        ("ROOM_COUNT", "5", "", "", "", "", "", "", "",
         "Example 8: Required room count sentinel row (specifies total classrooms available).")
    ]

    for ex in examples:
        row_data = ex[:9]
        note = ex[9]
        for c_idx, val in enumerate(row_data, start=1):
            cell = ws_inst.cell(row=r, column=c_idx, value=val)
            cell.font = p["body_10"]
            cell.fill = p["example_fill"]
            cell.border = p["thin_border"]
            if c_idx in (3, 4):
                cell.alignment = p["center_align"]
        ws_inst.row_dimensions[r].height = 19
        r += 1

        # Note row
        ws_inst.merge_cells(start_row=r, start_column=1, end_row=r, end_column=9)
        note_cell = ws_inst.cell(row=r, column=1, value=f"   ↳ {note}")
        note_cell.font = p["italic_10"]
        ws_inst.row_dimensions[r].height = 17
        r += 1

    # Sheet 2: Courses (Machine-readable)
    ws_courses = wb.create_sheet("Courses")
    ws_courses.column_dimensions["A"].width = 18
    ws_courses.column_dimensions["B"].width = 38
    ws_courses.column_dimensions["C"].width = 14
    ws_courses.column_dimensions["D"].width = 12
    ws_courses.column_dimensions["E"].width = 24
    ws_courses.column_dimensions["F"].width = 24
    ws_courses.column_dimensions["G"].width = 22
    ws_courses.column_dimensions["H"].width = 20
    ws_courses.column_dimensions["I"].width = 16

    for c_idx, h in enumerate(headers, start=1):
        cell = ws_courses.cell(row=1, column=c_idx, value=h)
        cell.fill = p["blue_header_fill"]
        cell.font = p["white_bold_11"]
        cell.border = p["thin_border"]
    ws_courses.row_dimensions[1].height = 24

    # Sentinel row
    ws_courses.cell(row=2, column=1, value="ROOM_COUNT").font = p["body_11"]
    ws_courses.cell(row=2, column=2, value=5).font = p["body_11"]

    # Starter row skipped by normalizer (CS00000)
    starter = ["CS00000", "Template Starter - Replace With Your Course", 3, 0, "Dr. Faculty Name", "", "", "4A(60)", "Any"]
    for c_idx, val in enumerate(starter, start=1):
        cell = ws_courses.cell(row=3, column=c_idx, value=val)
        cell.font = p["body_11"]
        cell.border = p["thin_border"]

    # Dropdown validation for Lab Allotment (Column I, rows 3..100)
    dv_lab = DataValidation(
        type="list",
        formula1='"Ground,First,Second,Third,Class,Any"',
        allow_blank=True,
        showDropDown=False,
    )
    dv_lab.sqref = "I3:I100"
    ws_courses.add_data_validation(dv_lab)

    wb.save(output_path)
    print(f"Created Course Template at: {output_path}")


def create_elective_template(
    output_path: str,
    course_code: str = "CS45001",
    course_name: str = "Cloud Infrastructure & DevOps",
    faculty: str = "Dr. Lisa Wang",
    theory_or_lab: str = "Theory",
):
    wb = openpyxl.Workbook()
    p = get_palette()

    # Sheet 1: Instructions & Examples
    ws_inst = wb.active
    ws_inst.title = "Instructions & Examples"
    ws_inst.column_dimensions["A"].width = 24
    ws_inst.column_dimensions["B"].width = 30
    ws_inst.column_dimensions["C"].width = 18
    ws_inst.column_dimensions["D"].width = 14
    ws_inst.column_dimensions["E"].width = 20
    ws_inst.column_dimensions["F"].width = 20
    ws_inst.column_dimensions["G"].width = 24

    # Title Banner
    ws_inst.merge_cells("A1:G1")
    title_cell = ws_inst["A1"]
    title_cell.value = "Timetable Scheduler — Elective Enrollment Template: Instructions & Guidance"
    title_cell.fill = p["navy_header_fill"]
    title_cell.font = p["white_bold_13"]
    title_cell.alignment = p["center_align"]
    ws_inst.row_dimensions[1].height = 28

    instructions_text = [
        ("Architecture", "One workbook represents one elective course offering. Save a separate copy of this workbook for each elective."),
        ("Required Sheets", "1. 'Course_Metadata': Specify course-level attributes: Course Code, Course Name, Course Faculty, and Course Type (Theory, Lab, or Lab Integrated Theory).\n2. 'Student_Enrollments': List enrolled students with Student Roll No, Student Name, Sem, and Batch."),
        ("Data Separation", "Keep course metadata strictly in 'Course_Metadata'. Student details (Student Roll No, Student Name, Sem, Batch) belong strictly in 'Student_Enrollments'."),
        ("Course Categories", "Supports 'Theory', 'Lab', and 'Lab Integrated Theory'. Lab sessions can be scheduled concurrently in the same slot when student cohorts and faculty do not clash."),
        ("Student Roll No", "Student Roll No must be numeric (6-15 digits, e.g. 20240101) or alphanumeric with numbers (e.g. STU202401). Avoid pure alphabetic words, ranges, or course codes."),
        ("Sem & Batch", "Specify the semester number (e.g. 6) and student cohort/section (e.g. N, P, A, B) directly in each student enrollment row."),
        ("Safe Parsing", "This 'Instructions & Examples' sheet is automatically ignored by the elective analyzer and will never contaminate your rosters."),
        ("Scheduling Goal", "The C++ engine detects student overlap and faculty availability. Compatible electives (Theory, Lab, or Lab Integrated Theory) with 0 shared students and distinct faculty can be scheduled concurrently in the same time slot!")
    ]

    r = 3
    for topic, desc in instructions_text:
        ws_inst.cell(row=r, column=1, value=topic).font = p["black_bold_11"]
        ws_inst.merge_cells(start_row=r, start_column=2, end_row=r, end_column=7)
        desc_cell = ws_inst.cell(row=r, column=2, value=desc)
        desc_cell.font = p["body_11"]
        desc_cell.alignment = p["wrap_align"]
        ws_inst.row_dimensions[r].height = 28
        r += 1

    r += 1
    # Examples Banner
    ws_inst.merge_cells(f"A{r}:G{r}")
    ex_banner = ws_inst[f"A{r}"]
    ex_banner.value = "PRACTICAL ENROLLMENT SCENARIOS & COMPATIBILITY EXAMPLES"
    ex_banner.fill = p["blue_header_fill"]
    ex_banner.font = p["white_bold_11"]
    ex_banner.alignment = p["center_align"]
    ws_inst.row_dimensions[r].height = 22
    r += 1

    scenarios = [
        ("Scenario 1: Mutually Compatible Electives (Zero Overlap)",
         "Elective A ('Cloud Computing', Faculty: Dr. Lisa Wang) enrolls Student 20240101 & 20240102 (Sem 6, Batch N).\nElective B ('Cyber Security', Faculty: Dr. James Cole) enrolls Student 20240201 & 20240202 (Sem 6, Batch P).\nResult: 0 shared students and distinct faculty. Both electives can run in the exact same time slot!"),
        ("Scenario 2: Student Overlap Conflict (Infeasible Pair)",
         "Elective A ('Machine Learning') enrolls Student 20240103.\nElective B ('Data Mining') also enrolls Student 20240103.\nResult: 1 shared student. The engine flags a hard Student Conflict and prohibits same-slot scheduling."),
        ("Scenario 3: Faculty Collision (Same Instructor for Simultaneous Electives)",
         "Elective A ('Computer Vision') assigns Dr. Lisa Wang.\nElective B ('Deep Learning') also assigns Dr. Lisa Wang.\nResult: 0 shared students, but faculty collision flags Dr. Lisa Wang cannot teach both at the same time."),
        ("Scenario 4: Duplicate & Malformed Row Handling",
         "If the same Student Roll No is accidentally entered twice in a sheet, the analyzer deduplicates it and logs a warning. If a cell contains a non-ID (like an instructor name or blank), it is skipped safely without corrupting the dataset.")
    ]

    for title, desc in scenarios:
        ws_inst.merge_cells(start_row=r, start_column=1, end_row=r, end_column=7)
        sc_title = ws_inst.cell(row=r, column=1, value=title)
        sc_title.fill = p["sub_header_fill"]
        sc_title.font = p["black_bold_11"]
        ws_inst.row_dimensions[r].height = 20
        r += 1

        ws_inst.merge_cells(start_row=r, start_column=1, end_row=r, end_column=7)
        sc_desc = ws_inst.cell(row=r, column=1, value=desc)
        sc_desc.font = p["body_10"]
        sc_desc.alignment = p["wrap_align"]
        sc_desc.fill = p["example_fill"]
        ws_inst.row_dimensions[r].height = 42
        r += 1

    # Sheet 2: Course_Metadata
    ws_meta = wb.create_sheet("Course_Metadata")
    ws_meta.column_dimensions["A"].width = 28
    ws_meta.column_dimensions["B"].width = 45

    ws_meta.cell(row=1, column=1, value="Field").font = p["white_bold_11"]
    ws_meta.cell(row=1, column=1).fill = p["blue_header_fill"]
    ws_meta.cell(row=1, column=1).border = p["thin_border"]

    ws_meta.cell(row=1, column=2, value="Value").font = p["white_bold_11"]
    ws_meta.cell(row=1, column=2).fill = p["blue_header_fill"]
    ws_meta.cell(row=1, column=2).border = p["thin_border"]
    ws_meta.row_dimensions[1].height = 24

    meta_fields = [
        ("Course Code", course_code),
        ("Course Name", course_name),
        ("Course Faculty", faculty),
        ("Theory or Lab", theory_or_lab),
    ]
    for row_idx, (fld, default_val) in enumerate(meta_fields, start=2):
        c1 = ws_meta.cell(row=row_idx, column=1, value=fld)
        c1.font = p["black_bold_11"]
        c1.border = p["thin_border"]
        c2 = ws_meta.cell(row=row_idx, column=2, value=default_val)
        c2.font = p["body_11"]
        c2.border = p["thin_border"]
        ws_meta.row_dimensions[row_idx].height = 22

    # Dropdown validation for Course Type in Course_Metadata (cell B5)
    dv_type = DataValidation(
        type="list",
        formula1='"Theory,Lab,Lab Integrated Theory"',
        allow_blank=False,
        showDropDown=False,
    )
    dv_type.sqref = "B5"
    ws_meta.add_data_validation(dv_type)

    # Sheet 3: Student_Enrollments
    ws_enroll = wb.create_sheet("Student_Enrollments")
    enroll_headers = ["Student Roll No", "Student Name", "Sem", "Batch"]
    col_widths = [22, 34, 12, 16]

    for c_idx, h in enumerate(enroll_headers, start=1):
        cell = ws_enroll.cell(row=1, column=c_idx, value=h)
        cell.fill = p["blue_header_fill"]
        cell.font = p["white_bold_11"]
        cell.border = p["thin_border"]
        if h in ("Student Roll No", "Sem", "Batch"):
            cell.alignment = p["center_align"]
        ws_enroll.column_dimensions[get_column_letter(c_idx)].width = col_widths[c_idx - 1]
    ws_enroll.row_dimensions[1].height = 24

    # Sample illustrative student rows
    sample_students = [
        ("20240101", "Aarav Sharma", 6, "N"),
        ("20240102", "Diya Patel", 6, "N"),
        ("20240103", "Ishaan Verma", 6, "P"),
        ("20240104", "Ananya Iyer", 6, "P"),
    ]
    for idx, (roll_no, sname, sem, batch) in enumerate(sample_students, start=2):
        c1 = ws_enroll.cell(row=idx, column=1, value=roll_no)
        c1.font = p["body_11"]
        c1.alignment = p["center_align"]
        c1.border = p["thin_border"]

        c2 = ws_enroll.cell(row=idx, column=2, value=sname)
        c2.font = p["body_11"]
        c2.border = p["thin_border"]

        c3 = ws_enroll.cell(row=idx, column=3, value=sem)
        c3.font = p["body_11"]
        c3.alignment = p["center_align"]
        c3.border = p["thin_border"]

        c4 = ws_enroll.cell(row=idx, column=4, value=batch)
        c4.font = p["body_11"]
        c4.alignment = p["center_align"]
        c4.border = p["thin_border"]
        ws_enroll.row_dimensions[idx].height = 20

    # Remaining formatted blank entry rows up to row 51
    for row_idx in range(6, 52):
        ws_enroll.row_dimensions[row_idx].height = 20
        for col_idx in range(1, len(enroll_headers) + 1):
            cell = ws_enroll.cell(row=row_idx, column=col_idx, value="")
            cell.font = p["body_11"]
            cell.border = p["thin_border"]
            if col_idx in (1, 3, 4):
                cell.alignment = p["center_align"]

    table = Table(displayName="StudentEnrollments", ref="A1:D51")
    table.tableStyleInfo = TableStyleInfo(
        name="TableStyleMedium9",
        showFirstColumn=False,
        showLastColumn=False,
        showRowStripes=True,
        showColumnStripes=False,
    )
    ws_enroll.add_table(table)

    # Data validation for Sem: integer 1..8
    dv_sem = DataValidation(
        type="whole",
        operator="between",
        formula1=1,
        formula2=8,
        allow_blank=True,
        error="Semester must be an integer between 1 and 8.",
        errorTitle="Invalid Semester",
    )
    dv_sem.sqref = "C2:C51"
    ws_enroll.add_data_validation(dv_sem)

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    wb.save(output_path)
    print(f"Created Elective Template at: {output_path}")

if __name__ == "__main__":
    base_dir = os.path.dirname(os.path.abspath(__file__))
    # base_dir = .../timetable-scheduler/tools/ingest
    # repo_root = .../timetable-autoscheduler
    repo_root = os.path.dirname(os.path.dirname(os.path.dirname(base_dir)))

    # Destinations
    dest_course_repo = os.path.join(repo_root, "timetable-scheduler", "data", "template", "course_data_template.xlsx")
    dest_course_pub1 = os.path.join(repo_root, "screenshot-perfect", "public", "templates", "Timetable_Scheduler_Course_Template.xlsx")
    dest_course_pub2 = os.path.join(repo_root, "screenshot-perfect", "public", "templates", "Cadence_Course_Template.xlsx")

    dest_elective_repo = os.path.join(repo_root, "timetable-scheduler", "data", "template", "Course_Enrollment_Template.xlsx")
    dest_elective_repo2 = os.path.join(repo_root, "timetable-scheduler", "tools", "data", "template", "Course_Enrollment_Template.xlsx")
    dest_elective_pub1 = os.path.join(repo_root, "screenshot-perfect", "public", "templates", "Timetable_Scheduler_Elective_Enrollment_Template.xlsx")
    dest_elective_pub2 = os.path.join(repo_root, "screenshot-perfect", "public", "templates", "Cadence_Elective_Enrollment_Template.xlsx")
    dest_elective_synth = os.path.join(repo_root, "synthetic_excels", "Cadence_Elective_Enrollment_Template.xlsx")
    dest_elective_out1 = os.path.join(repo_root, "screenshot-perfect", ".output", "public", "templates", "Timetable_Scheduler_Elective_Enrollment_Template.xlsx")
    dest_elective_out2 = os.path.join(repo_root, "screenshot-perfect", ".output", "public", "templates", "Cadence_Elective_Enrollment_Template.xlsx")

    create_course_template(dest_course_repo)
    create_course_template(dest_course_pub1)
    create_course_template(dest_course_pub2)

    elective_dests = [
        dest_elective_repo,
        dest_elective_repo2,
        dest_elective_pub1,
        dest_elective_pub2,
        dest_elective_synth,
    ]
    if os.path.isdir(os.path.dirname(dest_elective_out1)):
        elective_dests.append(dest_elective_out1)
    if os.path.isdir(os.path.dirname(dest_elective_out2)):
        elective_dests.append(dest_elective_out2)

    for edest in elective_dests:
        create_elective_template(edest)

    print("All canonical templates successfully built and synchronized!")
