"""Regression tests for the curriculum ingest (normalize.py) and its hand-off to
the C++ engine (timetable_cli). Run with:  python -m pytest tests/test_normalize_pipeline.py
"""
import json
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]
INGEST = REPO / "tools" / "ingest"
sys.path.insert(0, str(INGEST / "vendor"))
sys.path.insert(0, str(INGEST))

import openpyxl  # noqa: E402  (vendored)

CLI = REPO / "build" / ("timetable_cli.exe" if sys.platform == "win32" else "timetable_cli")
HEADER = ["Course Code", "Course Name", "Theory Hours", "Lab Hours", "Theory Faculty",
          "Lab Faculty", "Lab Assistant", "Student Split-up", "Lab Allotment"]


def make_workbook(path, rows, extra=()):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Courses"
    ws.append(HEADER)
    for r in list(rows) + list(extra):
        ws.append(r)
    wb.save(path)


def normalize(tmp_path, rows, extra=()):
    src, dst = tmp_path / "in.xlsx", tmp_path / "out.json"
    make_workbook(src, rows, extra)
    proc = subprocess.run([sys.executable, "-B", str(INGEST / "normalize.py"), str(src), str(dst)],
                          capture_output=True, text=True, env={"PYTHONPATH": str(INGEST / "vendor"), "PATH": ""})
    assert proc.returncode == 0, proc.stderr
    return json.loads(dst.read_text()), proc.stdout, dst


@pytest.mark.parametrize("bad", [0, -3, "abc"])
def test_invalid_room_count_falls_back_to_default(tmp_path, bad):
    ds, out, _ = normalize(tmp_path, [["CS1", "Math", 3, 0, "Dr. A", "", "", "3A(40)", "Any"]],
                           extra=[["ROOM_COUNT", bad]])
    assert ds["classroomCount"] == 5
    assert sum(1 for r in ds["rooms"] if r["kind"] == "classroom") == 5
    assert "ROOM_COUNT" in out


def test_fractional_hours_are_reported_not_silently_truncated(tmp_path):
    ds, out, _ = normalize(tmp_path, [["CS1", "Math", 3.5, 0, "Dr. A", "", "", "3A(40)", "Any"]])
    assert ds["courses"][0]["theoryHours"] == 3
    assert "not a whole number" in out


@pytest.mark.skipif(not CLI.exists(), reason="timetable_cli is not built")
def test_non_ascii_names_survive_normalize_to_engine_roundtrip(tmp_path):
    rows = [["CS1", "Données – Analyse", 3, 2, "Dr. José Müller", "Dr. José Müller", "", "3A(40)", "Any"]]
    _, _, dst = normalize(tmp_path, rows)
    # python writes \u00e9 escapes; the engine must decode them back to real characters
    assert "\\u00e9" in dst.read_text()
    out = subprocess.run([str(CLI), "solve", "--dataset", str(dst), "--data-dir", str(tmp_path / "none"),
                          "--output", str(tmp_path / "tt.json")], capture_output=True, text=True)
    assert out.returncode == 0, out.stdout + out.stderr
    tt = json.loads(out.stdout)
    sec = tt["sections"][0]
    assert sec["courseName"] == "Données – Analyse"
    assert sec["faculty"][0]["name"] == "Dr. José Müller"


@pytest.mark.skipif(not CLI.exists(), reason="timetable_cli is not built")
def test_unschedulable_lab_length_is_reported_by_name(tmp_path):
    _, _, dst = normalize(tmp_path, [["LAB9", "Marathon Lab", 0, 6, "Dr. A", "Dr. A", "", "3A(40)", "Any"]])
    out = subprocess.run([str(CLI), "solve", "--dataset", str(dst), "--data-dir", str(tmp_path / "none"),
                          "--output", str(tmp_path / "tt.json")], capture_output=True, text=True)
    assert out.returncode == 2
    assert "LAB9" in json.loads(out.stdout)["error"]
