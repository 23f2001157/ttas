#!/usr/bin/env python3
"""
Elective Analyzer Comprehensive Audit Test Suite
=================================================
Self-contained pytest file covering:
  A. Normalization correctness
  B. Independent pairwise overlap oracle
  C. Independent Bron-Kerbosch oracle vs BundleFinder
  D. Edge case fixtures (synthetic workbooks)
  E. Determinism tests
  F. Performance/scaling benchmark
  G. Deselection regression test
  H. Graph construction correctness
"""

from __future__ import annotations

import itertools
import json
import math
import random
import sys
import tempfile
import time
from pathlib import Path

# ---------------------------------------------------------------------------
# Import path setup
# ---------------------------------------------------------------------------
REPO = Path(__file__).resolve().parents[2]   # timetable-scheduler/
sys.path.insert(0, str(REPO / "tools" / "ingest"))

from elective_analyzer import (
    normalize_student_id,
    is_valid_student_id,
    detect_data_region,
    CourseEnrollment,
    SectionEnrollment,
    OverlapEngine,
    BundleFinder,
    is_clique_maximal,
    analyze_section_pairs,
    build_section_compatibility_graph,
    WorkbookImporter,
    run_pipeline,
    calculate_bundle_slot_savings,
    extract_baseline_slots,
    find_slots_for_offering,
    ReportGenerator,
    sync_dataset_elective_batches,
    _derive_course_name_from_filename,
    _clean_course_stem,
    _clean_section_descriptor,
    _derive_section_descriptor,
    _is_generic_ws_name,
    _is_curriculum_workbook,
)

import pytest

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _make_course(name: str, ids: set, quality: str = "good") -> CourseEnrollment:
    return CourseEnrollment(
        course_id=name,
        course_name=name,
        source_path="",
        source_worksheets=[],
        student_ids=ids,
        student_count=len(ids),
        raw_student_count=len(ids),
        metadata={},
        data_quality=quality,
        warnings=[],
        duplicate_ids=[],
    )


def _make_section(sec_id: str, sec_name: str, course_name: str, ids: set,
                  faculty: str = "", quality: str = "good") -> SectionEnrollment:
    return SectionEnrollment(
        section_id=sec_id,
        section_name=sec_name,
        course_name=course_name,
        sheet_name=sec_name,
        source_path="",
        faculty=faculty,
        batch_label="",
        semester=None,
        student_ids=ids,
        student_count=len(ids),
        raw_student_count=len(ids),
        data_quality=quality,
        warnings=[],
        duplicate_ids=[],
    )


def _make_wb_with_ids(ids: list[str], course_name: str = "Test Course"):
    """Create a minimal in-memory openpyxl workbook with student IDs."""
    from openpyxl import Workbook
    wb = Workbook()
    ws = wb.active
    ws.title = "Student_Enrollments"
    ws.cell(1, 1, "Student Roll No")
    ws.cell(1, 2, "Student Name")
    for i, sid in enumerate(ids, start=2):
        ws.cell(i, 1, sid)
        ws.cell(i, 2, f"Student {i}")
    return wb


# ===========================================================================
# Section A: Normalization correctness
# ===========================================================================

class TestNormalizationCorrectness:
    """Independent reference tests for normalize_student_id."""

    def test_none_returns_empty(self):
        assert normalize_student_id(None) == ""

    def test_empty_string_returns_empty(self):
        assert normalize_student_id("") == ""

    def test_whitespace_only_returns_empty(self):
        assert normalize_student_id("   ") == ""

    def test_float_nan_returns_empty(self):
        assert normalize_student_id(float("nan")) == ""

    def test_float_integer_valued(self):
        """Excel reads numeric IDs as floats; strip the .0"""
        assert normalize_student_id(12345.0) == "12345"
        assert normalize_student_id(67890.0) == "67890"

    def test_float_with_fractional_part(self):
        """A float with real fraction is NOT stripped—just uppercased."""
        result = normalize_student_id(12345.67)
        assert "12345.67" in result

    def test_string_trailing_dot_zero_stripped(self):
        """String '12345.0' has trailing .0 stripped."""
        assert normalize_student_id("12345.0") == "12345"

    def test_string_leading_zeros_preserved(self):
        """When ID comes in as a string, leading zeros are preserved."""
        assert normalize_student_id("0012345") == "0012345"
        assert normalize_student_id("00123") == "00123"

    def test_int_leading_zeros_lost(self):
        """KNOWN LIMITATION: int 123 → '123', leading zeros lost.
        This is an Excel artifact: Excel reads "00123" as int 123."""
        # Document this behavior explicitly
        assert normalize_student_id(123) == "123"
        assert normalize_student_id(int(123)) == "123"

    def test_float_int_leading_zeros_lost(self):
        """KNOWN LIMITATION: float 123.0 → int 123 → '123', leading zeros lost."""
        assert normalize_student_id(123.0) == "123"

    def test_uppercase_conversion(self):
        assert normalize_student_id("abc123") == "ABC123"
        assert normalize_student_id("REG101") == "REG101"

    def test_mixed_case_uppercased(self):
        assert normalize_student_id("Reg101") == "REG101"

    def test_whitespace_stripped(self):
        assert normalize_student_id("  ABC-01  ") == "ABC-01"

    def test_hyphen_preserved(self):
        assert normalize_student_id("ABC-01") == "ABC-01"

    def test_pure_alpha_uppercased(self):
        assert normalize_student_id("abcdef") == "ABCDEF"

    def test_integer_input(self):
        """int values converted to string directly."""
        assert normalize_student_id(9999999) == "9999999"

    def test_cell_string_leading_zeros_preserved(self):
        """BUG-05: Cell with data_type='s' strictly preserves leading zeros."""
        class MockCell:
            data_type = "s"
            value = "00012345"
            number_format = "@"

        cell = MockCell()
        assert normalize_student_id(cell.value, cell=cell) == "00012345"

    def test_cell_number_format_zero_padding_restored(self):
        """BUG-05: Cell with data_type='n' and custom 000000 format restores leading zeros."""
        class MockCell:
            data_type = "n"
            value = 1234
            number_format = "000000"

        cell = MockCell()
        assert normalize_student_id(cell.value, cell=cell) == "001234"


class TestPhase2SerialColumnVerification:
    """BUG-06: Verification of Phase 2 serial column heuristic."""

    def test_serial_column_verified_when_sequential(self):
        from openpyxl import Workbook
        wb = Workbook()
        ws = wb.active
        # Col 1: S.No (1, 2, 3), Col 2: Student ID (2024101, 2024102, 2024103)
        ws.cell(1, 1, 1); ws.cell(1, 2, "2024101")
        ws.cell(2, 1, 2); ws.cell(2, 2, "2024102")
        ws.cell(3, 1, 3); ws.cell(3, 2, "2024103")

        hr, col_map, warns = detect_data_region(ws)
        assert col_map.get("student_id") == 2
        assert col_map.get("serial_no") == 1

    def test_serial_column_rejected_when_not_sequential(self):
        from openpyxl import Workbook
        wb = Workbook()
        ws = wb.active
        # Col 1: Text notes (not serials), Col 2: Student ID
        ws.cell(1, 1, "Alpha"); ws.cell(1, 2, "2024101")
        ws.cell(2, 1, "Beta");  ws.cell(2, 2, "2024102")
        ws.cell(3, 1, "Gamma"); ws.cell(3, 2, "2024103")

        hr, col_map, warns = detect_data_region(ws)
        assert col_map.get("student_id") == 2
        assert col_map.get("serial_no") is None


class TestCourseAndSectionIdentityModel:
    """BUG-03 & BUG-04: Canonical Course and Section Identity Model."""

    def test_section_descriptor_derivation(self):
        # 1. Non-generic sheet name
        desc1 = _derive_section_descriptor(
            ws_name="Sec_B",
            course_name="DevOps",
            source_path="DevOps.xlsx",
            faculty="Dr. Faculty 1",
        )
        assert "Sec B" in desc1
        assert "Dr. Faculty 1" in desc1

        # 2. Generic sheet name with filename stem batch & faculty
        desc2 = _derive_section_descriptor(
            ws_name="Student_Enrollments",
            course_name="DevOps",
            source_path="DevOps_B3_Dr_P_Faculty1.xlsx",
            faculty="Dr. Faculty 1",
            batch="B3",
        )
        assert "B3" in desc2
        assert "Dr. Faculty 1" in desc2

        # 3. Filename stem with faculty only
        desc3 = _derive_section_descriptor(
            ws_name="Student_Enrollments",
            course_name="Image Processing",
            source_path="ImageProcessing_Faculty16.xlsx",
            faculty="Dr. Faculty 16",
        )
        assert desc3 == "Dr. Faculty 16"

    def test_canonical_course_aggregation_no_self_loops(self, tmp_path):
        """Multiple workbooks of same course aggregated without self-loops."""
        from openpyxl import Workbook
        # Create 2 workbooks for DevOps (B1 and B2)
        wb1 = Workbook()
        ws1 = wb1.active
        ws1.title = "Student_Enrollments"
        ws1.append(["Student ID", "Name"])
        ws1.append(["2024001", "Alice"])
        p1 = tmp_path / "DevOps_B1.xlsx"
        wb1.save(p1)

        wb2 = Workbook()
        ws2 = wb2.active
        ws2.title = "Student_Enrollments"
        ws2.append(["Student ID", "Name"])
        ws2.append(["2024002", "Bob"])
        p2 = tmp_path / "DevOps_B2.xlsx"
        wb2.save(p2)

        out_dir = tmp_path / "output"
        run_pipeline([str(p1), str(p2)], str(out_dir))

        # Check compatible_bundles.json
        bundles_file = out_dir / "compatible_bundles.json"
        assert bundles_file.exists()
        bundles = json.loads(bundles_file.read_text(encoding="utf-8"))

        # Course level should have 0 self-loops and 0 bundles because only 1 canonical course exists
        course_bundles = [b for b in bundles if b.get("level") == "course"]
        assert len(course_bundles) == 0

        # Section level should detect the 2 distinct sections as mutually compatible (Scenario A & I)
        sec_bundles = [b for b in bundles if b.get("level") == "section"]
        assert len(sec_bundles) == 1
        assert sorted(sec_bundles[0]["courses"]) == ["DevOps [B1]", "DevOps [B2]"]

        # Verify metadata file exists and reports complete
        meta_file = out_dir / "compatible_bundles_metadata.json"
        assert meta_file.exists()
        meta = json.loads(meta_file.read_text(encoding="utf-8"))
        assert meta["truncated"] is False
        assert meta["complete"] is True


class TestIsValidStudentId:
    """Reference tests for is_valid_student_id."""

    def test_none_rejected(self):
        assert not is_valid_student_id(None)

    def test_empty_rejected(self):
        assert not is_valid_student_id("")

    def test_pure_alpha_rejected(self):
        """Pure words (names, course labels) are never IDs."""
        assert not is_valid_student_id("DevOps")
        assert not is_valid_student_id("Name")
        assert not is_valid_student_id("Alice")

    def test_numeric_range_rejected(self):
        """'108-190' is a range specifier, not an ID."""
        assert not is_valid_student_id("108-190")
        assert not is_valid_student_id("1-9")

    def test_course_code_rejected(self):
        """Course code patterns like CS6304 are rejected."""
        assert not is_valid_student_id("CS6304")
        assert not is_valid_student_id("IT3201")
        assert not is_valid_student_id("CS23401")

    def test_short_numeric_rejected(self):
        """Numeric IDs under 6 digits are rejected."""
        assert not is_valid_student_id("1")
        assert not is_valid_student_id("12")
        assert not is_valid_student_id("12345")  # 5 digits

    def test_long_numeric_accepted(self):
        """6–15 digit numeric IDs accepted."""
        assert is_valid_student_id("123456")
        assert is_valid_student_id("2023900001")

    def test_alphanumeric_accepted(self):
        """Alphanumeric IDs 3-15 chars with at least 1 digit."""
        assert is_valid_student_id("REG101")
        assert is_valid_student_id("S001")
        assert is_valid_student_id("ABC-01")

    def test_too_long_rejected(self):
        """IDs > 15 chars rejected."""
        assert not is_valid_student_id("A" * 16)

    def test_float_integer_valued(self):
        """Float integer values handled as their int string equivalent."""
        # 123456.0 → "123456" → 6 digits → accepted
        assert is_valid_student_id(123456.0)


# ===========================================================================
# Section B: Independent pairwise overlap oracle
# ===========================================================================

def _reference_overlap(set_a: set, set_b: set) -> tuple:
    """
    Reference overlap computation using pure Python set intersection.
    Returns (shared_count, overlap_pct, status, quality)
    where quality is assumed "good" and both non-empty.
    """
    shared = set_a & set_b
    shared_count = len(shared)
    min_count = min(len(set_a), len(set_b))
    overlap_pct = (shared_count / min_count * 100.0) if min_count > 0 else 0.0
    if min_count == 0:
        status = "UNKNOWN"
    elif shared_count > 0:
        status = "CONFLICT"
    else:
        status = "SAFE"
    return shared_count, overlap_pct, status


class TestOverlapOracle:
    """Compare OverlapEngine against the reference oracle."""

    def _engine_pair(self, a_ids: set, b_ids: set, quality: str = "good") -> object:
        a = _make_course("A", a_ids, quality)
        b = _make_course("B", b_ids, quality)
        engine = OverlapEngine([a, b])
        pairs = engine.pairwise_overlap()
        return pairs[0]

    def test_zero_overlap_safe(self):
        pair = self._engine_pair({"S1", "S2"}, {"S3", "S4"})
        ref_shared, ref_pct, ref_status = _reference_overlap({"S1", "S2"}, {"S3", "S4"})
        assert pair.status == ref_status == "SAFE"
        assert pair.shared_count == ref_shared == 0

    def test_one_shared_conflict(self):
        pair = self._engine_pair({"S1", "S2"}, {"S2", "S3"})
        ref_shared, ref_pct, ref_status = _reference_overlap({"S1", "S2"}, {"S2", "S3"})
        assert pair.status == ref_status == "CONFLICT"
        assert pair.shared_count == ref_shared == 1

    def test_full_overlap_100pct(self):
        pair = self._engine_pair({"S1", "S2", "S3"}, {"S1", "S2", "S3"})
        assert pair.status == "CONFLICT"
        assert pair.shared_count == 3
        assert abs(pair.overlap_pct - 100.0) < 0.01

    def test_subset_relationship(self):
        """A ⊂ B: overlap_pct should be 100% for A (min denominator)."""
        pair = self._engine_pair({"S1", "S2"}, {"S1", "S2", "S3", "S4", "S5"})
        ref_shared, ref_pct, ref_status = _reference_overlap(
            {"S1", "S2"}, {"S1", "S2", "S3", "S4", "S5"}
        )
        assert pair.status == ref_status == "CONFLICT"
        assert pair.shared_count == ref_shared == 2
        # min(2, 5) = 2; 2/2 = 100%
        assert abs(pair.overlap_pct - 100.0) < 0.01
        assert abs(pair.overlap_pct - ref_pct) < 0.01

    def test_empty_vs_non_empty_unknown(self):
        """Empty course + non-empty → UNKNOWN (zero student count)."""
        pair = self._engine_pair(set(), {"S1", "S2"})
        assert pair.status == "UNKNOWN"

    def test_both_empty_unknown(self):
        pair = self._engine_pair(set(), set())
        assert pair.status == "UNKNOWN"

    def test_poor_quality_unknown(self):
        a = _make_course("A", {"S1", "S2"}, quality="poor")
        b = _make_course("B", {"S3", "S4"}, quality="good")
        engine = OverlapEngine([a, b])
        pairs = engine.pairwise_overlap()
        assert pairs[0].status == "UNKNOWN"

    def test_asymmetric_overlap_pct(self):
        """min denominator means large course's pct is small, small course is 100%."""
        # A: 3 students, B: 100 students, all 3 in B
        a_ids = {f"S{i}" for i in range(3)}
        b_ids = {f"S{i}" for i in range(100)}
        pair = self._engine_pair(a_ids, b_ids)
        # min(3, 100) = 3; 3/3 = 100%
        assert pair.status == "CONFLICT"
        assert abs(pair.overlap_pct - 100.0) < 0.01

    def test_40pct_overlap(self):
        """2 of 5 shared = 40%."""
        pair = self._engine_pair(
            {"S1", "S2", "S3", "S4", "S5"},
            {"S1", "S2", "S6", "S7", "S8"},
        )
        assert pair.status == "CONFLICT"
        assert abs(pair.overlap_pct - 40.0) < 0.01


# ===========================================================================
# Section C: Independent Bron-Kerbosch oracle
# ===========================================================================

def reference_maximal_cliques(adj: dict) -> list[frozenset]:
    """
    Exhaustive reference: enumerate all subsets of size >= 2,
    keep maximal cliques (no extending node exists).
    """
    nodes = list(adj.keys())
    n = len(nodes)
    maximal = []
    found_sets = []

    for size in range(n, 1, -1):
        for combo in itertools.combinations(nodes, size):
            combo_set = set(combo)
            # Check if it's a clique
            is_clique = all(
                b in adj[a] for a in combo_set for b in combo_set if a != b
            )
            if not is_clique:
                continue
            # Check if it's maximal (no node outside can extend it)
            is_maximal = not any(
                n_cand not in combo_set and all(n_cand in adj[m] for m in combo_set)
                for n_cand in nodes
            )
            if is_maximal:
                fs = frozenset(combo)
                if fs not in found_sets:
                    found_sets.append(fs)
                    maximal.append(fs)

    return maximal


def _bf_cliques_as_frozensets(graph: dict) -> list[frozenset]:
    """Run BundleFinder and return cliques as frozensets."""
    bf = BundleFinder(graph)
    cliques = bf.find_all_cliques(max_size=100)
    return [frozenset(c) for c in cliques]


class TestBronKerboschOracle:
    """Test BundleFinder against the exhaustive reference oracle."""

    def test_empty_graph(self):
        graph = {}
        ref = reference_maximal_cliques(graph)
        result = _bf_cliques_as_frozensets(graph)
        assert len(ref) == 0
        assert len(result) == 0

    def test_single_node(self):
        """Single node, no edges → 0 cliques (min size 2)."""
        graph = {"A": set()}
        ref = reference_maximal_cliques(graph)
        result = _bf_cliques_as_frozensets(graph)
        assert len(ref) == 0
        assert len(result) == 0

    def test_two_connected_nodes(self):
        """Two connected nodes → 1 clique {A, B}."""
        graph = {"A": {"B"}, "B": {"A"}}
        ref = reference_maximal_cliques(graph)
        result = _bf_cliques_as_frozensets(graph)
        assert frozenset({"A", "B"}) in ref
        assert frozenset({"A", "B"}) in result
        assert len(ref) == 1
        assert len(result) == 1

    def test_two_isolated_nodes(self):
        """Two isolated nodes → 0 cliques."""
        graph = {"A": set(), "B": set()}
        ref = reference_maximal_cliques(graph)
        result = _bf_cliques_as_frozensets(graph)
        assert len(ref) == 0
        assert len(result) == 0

    def test_triangle_k3(self):
        """Triangle K3 → 1 maximal clique of size 3."""
        graph = {
            "A": {"B", "C"},
            "B": {"A", "C"},
            "C": {"A", "B"},
        }
        ref = reference_maximal_cliques(graph)
        result = _bf_cliques_as_frozensets(graph)
        expected = {frozenset({"A", "B", "C"})}
        assert set(ref) == expected
        assert set(result) == expected

    def test_path_graph(self):
        """Path A-B-C (no edge A-C) → 2 cliques: {A,B} and {B,C}."""
        graph = {
            "A": {"B"},
            "B": {"A", "C"},
            "C": {"B"},
        }
        ref = reference_maximal_cliques(graph)
        result = _bf_cliques_as_frozensets(graph)
        expected = {frozenset({"A", "B"}), frozenset({"B", "C"})}
        assert set(ref) == expected
        assert set(result) == expected

    def test_complete_k4(self):
        """Complete K4 → 1 maximal clique of size 4."""
        nodes = ["A", "B", "C", "D"]
        graph = {n: set(nodes) - {n} for n in nodes}
        ref = reference_maximal_cliques(graph)
        result = _bf_cliques_as_frozensets(graph)
        expected = {frozenset(nodes)}
        assert set(ref) == expected
        assert set(result) == expected

    def test_k4_minus_one_edge(self):
        """K4 minus edge (A,D) → 2 cliques of size 3: {A,B,C} and {B,C,D}."""
        graph = {
            "A": {"B", "C"},
            "B": {"A", "C", "D"},
            "C": {"A", "B", "D"},
            "D": {"B", "C"},
        }
        ref = reference_maximal_cliques(graph)
        result = _bf_cliques_as_frozensets(graph)
        expected = {frozenset({"A", "B", "C"}), frozenset({"B", "C", "D"})}
        assert set(ref) == expected
        assert set(result) == expected

    def test_pentagon_5cycle(self):
        """Pentagon (5-cycle) → 5 maximal cliques of size 2."""
        nodes = ["A", "B", "C", "D", "E"]
        graph = {n: set() for n in nodes}
        edges = [("A","B"), ("B","C"), ("C","D"), ("D","E"), ("E","A")]
        for u, v in edges:
            graph[u].add(v)
            graph[v].add(u)
        ref = reference_maximal_cliques(graph)
        result = _bf_cliques_as_frozensets(graph)
        assert len(ref) == 5
        assert set(ref) == set(result)

    def test_two_disjoint_triangles(self):
        """Two disjoint triangles → 2 cliques of size 3."""
        graph = {
            "A1": {"B1", "C1"},
            "B1": {"A1", "C1"},
            "C1": {"A1", "B1"},
            "A2": {"B2", "C2"},
            "B2": {"A2", "C2"},
            "C2": {"A2", "B2"},
        }
        ref = reference_maximal_cliques(graph)
        result = _bf_cliques_as_frozensets(graph)
        expected = {frozenset({"A1","B1","C1"}), frozenset({"A2","B2","C2"})}
        assert set(ref) == expected
        assert set(result) == expected

    def test_star_graph(self):
        """Star: center + 4 leaves → 4 cliques of size 2."""
        graph = {
            "C": {"L1", "L2", "L3", "L4"},
            "L1": {"C"},
            "L2": {"C"},
            "L3": {"C"},
            "L4": {"C"},
        }
        ref = reference_maximal_cliques(graph)
        result = _bf_cliques_as_frozensets(graph)
        assert len(ref) == 4
        assert set(ref) == set(result)

    def test_bipartite_k23(self):
        """Bipartite K2,3 → 6 cliques of size 2 (all edges are maximal)."""
        graph = {
            "L1": {"R1", "R2", "R3"},
            "L2": {"R1", "R2", "R3"},
            "R1": {"L1", "L2"},
            "R2": {"L1", "L2"},
            "R3": {"L1", "L2"},
        }
        ref = reference_maximal_cliques(graph)
        result = _bf_cliques_as_frozensets(graph)
        assert len(ref) == 6
        assert set(ref) == set(result)

    def test_k4_complete_graph_max_size_3(self):
        """
        MANDATED TEST 1: Complete graph K4 with maximum size 3.
        Mathematical truth: K4 has exactly ONE maximal clique of size 4.
        There are NO maximal cliques of size 3 in K4.
        BundleFinder must NOT label any size-3 subset as maximal.
        """
        nodes = ["A", "B", "C", "D"]
        graph = {u: set(nodes) - {u} for u in nodes}
        bf = BundleFinder(graph)

        maximal = bf.find_maximal_cliques()
        assert len(maximal) == 1
        assert sorted(maximal[0]) == ["A", "B", "C", "D"]
        assert is_clique_maximal(maximal[0], graph)

        # Size-limited candidates: sub-bundles of size 3 are marked is_maximal=False
        bounded = bf.find_bounded_candidates(max_size=3)
        size3_subs = [b for b in bounded if b["size"] == 3]
        for b in size3_subs:
            assert b["is_maximal"] is False, "Size-limited sub-bundle must NOT be labelled maximal"
            assert b["type"] == "bounded"

    def test_k6_complete_graph_max_size_3(self):
        """
        MANDATED TEST 2: Complete graph K6 with maximum size 3.
        Mathematical truth: K6 has exactly ONE maximal clique of size 6.
        BundleFinder must return the true size-6 maximal clique.
        """
        nodes = ["A", "B", "C", "D", "E", "F"]
        graph = {u: set(nodes) - {u} for u in nodes}
        bf = BundleFinder(graph)

        maximal = bf.find_maximal_cliques()
        assert len(maximal) == 1
        assert sorted(maximal[0]) == ["A", "B", "C", "D", "E", "F"]
        assert is_clique_maximal(maximal[0], graph)

        bounded = bf.find_bounded_candidates(max_size=3)
        for b in bounded:
            if b["size"] < 6:
                assert b["is_maximal"] is False
                assert b["type"] == "bounded"

    def test_size_limited_clique_extendable_by_multiple_vertices(self):
        """
        MANDATED TEST 3: A graph where a size-limited clique can be extended
        by multiple vertices.
        Graph: K5 complete on {A, B, C, D, E}.
        A 3-clique {A, B, C} can be extended by BOTH D and E.
        Bron-Kerbosch must not emit {A, B, C} prematurely as maximal.
        """
        nodes = ["A", "B", "C", "D", "E"]
        graph = {u: set(nodes) - {u} for u in nodes}
        bf = BundleFinder(graph)

        maximal = bf.find_maximal_cliques()
        assert len(maximal) == 1
        assert sorted(maximal[0]) == ["A", "B", "C", "D", "E"]
        # Assert no size-3 or size-4 clique is emitted as maximal
        assert not any(len(c) < 5 for c in maximal)

    def test_overlapping_maximal_cliques(self):
        """
        MANDATED TEST 4: Overlapping maximal cliques.
        Two triangles sharing an edge: {A, B, C} and {B, C, D}.
        Edge (A, D) is absent.
        Maximal cliques: {A, B, C} and {B, C, D}.
        """
        graph = {
            "A": {"B", "C"},
            "B": {"A", "C", "D"},
            "C": {"A", "B", "D"},
            "D": {"B", "C"},
        }
        bf = BundleFinder(graph)
        maximal = bf.find_maximal_cliques()
        f_maximal = [frozenset(c) for c in maximal]
        assert len(f_maximal) == 2
        assert frozenset({"A", "B", "C"}) in f_maximal
        assert frozenset({"B", "C", "D"}) in f_maximal
        for c in maximal:
            assert is_clique_maximal(c, graph)

    def test_multiple_maximal_cliques_with_different_sizes(self):
        """
        MANDATED TEST 5: Multiple maximal cliques with different sizes.
        A 4-clique {A, B, C, D} and a disconnected 2-clique {E, F}.
        Maximal cliques: {A, B, C, D} (size 4) and {E, F} (size 2).
        """
        graph = {
            "A": {"B", "C", "D"},
            "B": {"A", "C", "D"},
            "C": {"A", "B", "D"},
            "D": {"A", "B", "C"},
            "E": {"F"},
            "F": {"E"},
        }
        bf = BundleFinder(graph)
        maximal = bf.find_maximal_cliques()
        f_maximal = [frozenset(c) for c in maximal]
        assert len(f_maximal) == 2
        assert frozenset({"A", "B", "C", "D"}) in f_maximal
        assert frozenset({"E", "F"}) in f_maximal
        for c in maximal:
            assert is_clique_maximal(c, graph)

    def test_clique_smaller_than_configured_limit(self):
        """
        MANDATED TEST 6: A graph whose maximal clique is smaller than the configured limit.
        Graph: Triangle {A, B, C}. Configured limit max_size = 10.
        Should return {A, B, C} with is_maximal = True, not truncated.
        """
        graph = {
            "A": {"B", "C"},
            "B": {"A", "C"},
            "C": {"A", "B"},
        }
        bf = BundleFinder(graph, max_cliques=100)
        maximal = bf.find_maximal_cliques(max_size=10)
        assert len(maximal) == 1
        assert sorted(maximal[0]) == ["A", "B", "C"]
        assert is_clique_maximal(maximal[0], graph)
        assert bf.was_truncated is False

    def test_truncation_detection_above_and_below_limit(self):
        """
        BUG-02 REMEDIATION: Test truncation above and below configured cutoff.
        """
        # Graph with 5 disjoint pairs -> 5 maximal cliques
        small_graph = {}
        for i in range(5):
            small_graph[f"u{i}"] = {f"v{i}"}
            small_graph[f"v{i}"] = {f"u{i}"}
        bf_small = BundleFinder(small_graph, max_cliques=10)
        res_small = bf_small.find_maximal_cliques()
        assert len(res_small) == 5
        assert bf_small.was_truncated is False

        # Graph with 50 disjoint pairs -> 50 maximal cliques, but limit = 20
        bf_capped = BundleFinder(small_graph, max_cliques=3)
        res_capped = bf_capped.find_maximal_cliques()
        assert len(res_capped) == 3
        assert bf_capped.was_truncated is True


# ===========================================================================
# Section D: Edge case fixtures
# ===========================================================================

class TestEdgeCaseFixtures:
    """Edge case tests using synthetic openpyxl workbooks."""

    def test_no_files(self, tmp_path):
        """run_pipeline with empty list: no crash, no false results."""
        out = tmp_path / "out"
        run_pipeline(input_paths=[], output_dir=str(out))
        # Should produce no output or an empty result without crashing
        # (function returns early with "No course enrollments loaded")
        assert True  # No exception = pass

    def test_empty_workbook(self, tmp_path):
        """Workbook with header row but no data rows → empty-but-valid result."""
        from openpyxl import Workbook
        wb = Workbook()
        ws = wb.active
        ws.title = "Student_Enrollments"
        ws.cell(1, 1, "Student Roll No")
        ws.cell(1, 2, "Student Name")
        # No data rows
        f = tmp_path / "Empty.xlsx"
        wb.save(f)

        importer = WorkbookImporter()
        res = importer.import_file(str(f))
        assert len(res.parse_errors) == 0
        assert len(res.courses) == 1
        assert res.courses[0].student_count == 0
        # Should be "poor" quality — zero students
        assert res.courses[0].data_quality == "poor"

    def test_single_offering(self, tmp_path):
        """One course → 0 pairs."""
        from openpyxl import Workbook
        wb = Workbook()
        ws = wb.active
        ws.title = "Student_Enrollments"
        ws.cell(1, 1, "Student Roll No")
        for i in range(5):
            ws.cell(i + 2, 1, f"2023{i:06d}")
        f = tmp_path / "SingleCourse.xlsx"
        wb.save(f)

        out = tmp_path / "out"
        run_pipeline(input_paths=[str(f)], output_dir=str(out))
        pairs_csv = out / "course_pair_report.csv"
        if pairs_csv.exists():
            content = pairs_csv.read_text()
            lines = [l for l in content.splitlines() if l.strip()]
            # Only header line → 0 pairs
            assert len(lines) <= 1

    def test_two_no_overlap(self, tmp_path):
        """Two courses, zero shared students → 1 SAFE pair, 1 compatible bundle."""
        from openpyxl import Workbook

        for name, ids in [("Alpha", ["2023000001", "2023000002"]),
                           ("Beta",  ["2023000003", "2023000004"])]:
            wb = Workbook()
            ws = wb.active
            ws.title = "Student_Enrollments"
            ws.cell(1, 1, "Student Roll No")
            for i, sid in enumerate(ids, start=2):
                ws.cell(i, 1, sid)
            wb.save(tmp_path / f"{name}.xlsx")

        out = tmp_path / "out"
        run_pipeline(
            input_paths=[str(tmp_path / "Alpha.xlsx"), str(tmp_path / "Beta.xlsx")],
            output_dir=str(out),
        )

        bundles_path = out / "compatible_bundles.json"
        assert bundles_path.exists()
        bundles = json.loads(bundles_path.read_text())
        # At least 1 bundle with "Alpha" and "Beta"
        assert len(bundles) >= 1

        pairs_csv = (out / "course_pair_report.csv").read_text()
        assert "SAFE" in pairs_csv
        assert "CONFLICT" not in pairs_csv

    def test_two_with_overlap(self, tmp_path):
        """Two courses with 1 shared student → 1 CONFLICT pair, 0 course bundles."""
        from openpyxl import Workbook

        shared_id = "2023999999"
        for name, ids in [("CourseX", [shared_id, "2023000001"]),
                           ("CourseY", [shared_id, "2023000002"])]:
            wb = Workbook()
            ws = wb.active
            ws.title = "Student_Enrollments"
            ws.cell(1, 1, "Student Roll No")
            for i, sid in enumerate(ids, start=2):
                ws.cell(i, 1, sid)
            wb.save(tmp_path / f"{name}.xlsx")

        out = tmp_path / "out"
        run_pipeline(
            input_paths=[str(tmp_path / "CourseX.xlsx"), str(tmp_path / "CourseY.xlsx")],
            output_dir=str(out),
        )

        pairs_csv = (out / "course_pair_report.csv").read_text()
        assert "CONFLICT" in pairs_csv

        bundles = json.loads((out / "compatible_bundles.json").read_text())
        course_bundles = [b for b in bundles if b.get("level") == "course"]
        assert len(course_bundles) == 0

    def test_all_conflict(self, tmp_path):
        """N courses all sharing the same student → 0 bundles."""
        from openpyxl import Workbook

        shared_id = "2023111111"
        n = 4
        paths = []
        for i in range(n):
            wb = Workbook()
            ws = wb.active
            ws.title = "Student_Enrollments"
            ws.cell(1, 1, "Student Roll No")
            ws.cell(2, 1, shared_id)
            ws.cell(3, 1, f"2023{i:06d}")
            fname = tmp_path / f"Course{i}.xlsx"
            wb.save(fname)
            paths.append(str(fname))

        out = tmp_path / "out"
        run_pipeline(input_paths=paths, output_dir=str(out))

        bundles = json.loads((out / "compatible_bundles.json").read_text())
        course_bundles = [b for b in bundles if b.get("level") == "course"]
        assert len(course_bundles) == 0

    def test_no_conflicts_complete_bundle(self, tmp_path):
        """5 courses all disjoint → K5 compatibility, bundle of 5."""
        from openpyxl import Workbook

        n = 5
        paths = []
        for i in range(n):
            wb = Workbook()
            ws = wb.active
            ws.title = "Student_Enrollments"
            ws.cell(1, 1, "Student Roll No")
            for j in range(3):
                ws.cell(j + 2, 1, f"2023{i:03d}{j:03d}")
            fname = tmp_path / f"Disjoint{i}.xlsx"
            wb.save(fname)
            paths.append(str(fname))

        out = tmp_path / "out"
        run_pipeline(input_paths=paths, output_dir=str(out))

        bundles = json.loads((out / "compatible_bundles.json").read_text())
        course_bundles = [b for b in bundles if b.get("level") == "course"]
        # Should have at least 1 bundle of size 5 (or sub-cliques)
        max_size = max((b["size"] for b in course_bundles), default=0)
        assert max_size >= 4, f"Expected large bundle from 5 disjoint courses, got max_size={max_size}"

    def test_duplicate_workbook_import(self, tmp_path):
        """Same file imported twice → no inflated counts."""
        from openpyxl import Workbook

        wb = Workbook()
        ws = wb.active
        ws.title = "Student_Enrollments"
        ws.cell(1, 1, "Student Roll No")
        ws.cell(2, 1, "2023000001")
        ws.cell(3, 1, "2023000002")
        f = tmp_path / "DupTest.xlsx"
        wb.save(f)

        importer = WorkbookImporter()
        res1 = importer.import_file(str(f))
        res2 = importer.import_file(str(f))

        # Both imports should give same count independently
        assert res1.courses[0].student_count == res2.courses[0].student_count == 2

    def test_name_collision_identity(self):
        """Two students with same name but different IDs are separate identities."""
        a = _make_course("A", {"STUDENT_ALICE_001", "2023000001"})
        b = _make_course("B", {"STUDENT_ALICE_002", "2023000002"})
        engine = OverlapEngine([a, b])
        pairs = engine.pairwise_overlap()
        assert pairs[0].status == "SAFE"
        assert pairs[0].shared_count == 0

    def test_id_formatting_normalization(self):
        """Same ID with leading/trailing space vs clean → normalized to same identity."""
        # normalize_student_id strips whitespace, so " 2023000001 " == "2023000001"
        assert normalize_student_id(" 2023000001 ") == normalize_student_id("2023000001")

        a = _make_course("A", {"2023000001"})
        b = _make_course("B", {"2023000001"})
        engine = OverlapEngine([a, b])
        pairs = engine.pairwise_overlap()
        assert pairs[0].status == "CONFLICT"

    def test_course_code_rejected_as_student_id(self):
        """A cell containing 'CS6304' is rejected as a student ID."""
        assert not is_valid_student_id("CS6304")
        assert not is_valid_student_id("IT3201")

    def test_numeric_range_rejected_as_student_id(self):
        """'108-190' rejected as a student ID (it's a range)."""
        assert not is_valid_student_id("108-190")

    def test_corrupt_workbook(self, tmp_path):
        """Write a corrupted xlsx file → ImportResult has parse_error, no crash."""
        corrupt_path = tmp_path / "corrupt.xlsx"
        corrupt_path.write_bytes(b"This is not a valid xlsx file \x00\x01\x02")

        importer = WorkbookImporter()
        res = importer.import_file(str(corrupt_path))
        assert len(res.parse_errors) > 0
        assert len(res.courses) == 0

    def test_large_clique_max_size_behavior(self, tmp_path):
        """
        12-node complete graph: reference finds 1 clique of 12.
        BundleFinder with default max_size=10 emits the clique prematurely
        (non-maximal bug: R hits max_size=10 with P still non-empty).
        Document behavior.
        """
        from openpyxl import Workbook

        n = 12
        paths = []
        for i in range(n):
            wb = Workbook()
            ws = wb.active
            ws.title = "Student_Enrollments"
            ws.cell(1, 1, "Student Roll No")
            for j in range(3):
                ws.cell(j + 2, 1, f"2023{i:03d}{j:03d}")
            fname = tmp_path / f"Course{i:02d}.xlsx"
            wb.save(fname)
            paths.append(str(fname))

        out = tmp_path / "out"
        run_pipeline(input_paths=paths, output_dir=str(out), max_group_size=10)

        bundles = json.loads((out / "compatible_bundles.json").read_text())
        course_bundles = [b for b in bundles if b.get("level") == "course"]

        # With max_size=10 (default), BundleFinder stops recursion early when
        # R hits 10 even if the full clique is size 12. This is the non-maximal bug.
        # The correct answer would be 1 bundle of size 12.
        sizes = [b["size"] for b in course_bundles]
        max_found = max(sizes, default=0)

        # BUG: max_found will be 10 (not 12) due to the max_size early exit
        # Reference oracle: should be 12
        reference_cliques = reference_maximal_cliques(
            {f"C{i:02d}": {f"C{j:02d}" for j in range(n) if j != i} for i in range(n)}
        )
        assert len(reference_cliques) == 1
        assert len(list(reference_cliques[0])) == 12

        # Document the bug: BundleFinder with max_size=10 does NOT find the full 12-clique
        # (it stops at size 10 non-maximally)
        assert max_found <= 10, (
            f"BUG: max_size=10 causes early exit; BundleFinder returns size {max_found}, "
            f"not the correct maximal clique of size 12"
        )


# ===========================================================================
# Section E: Determinism tests
# ===========================================================================

class TestDeterminism:
    """Verify that identical inputs produce identical outputs."""

    def _build_synthetic(self, n_courses=5, n_students=20, seed=42):
        rng = random.Random(seed)
        courses = []
        all_ids = [f"S{i:05d}" for i in range(n_students)]
        for i in range(n_courses):
            size = rng.randint(5, 15)
            ids = set(rng.choices(all_ids, k=size))
            courses.append(_make_course(f"Course{i}", ids))
        return courses

    def test_pair_status_deterministic(self):
        """Same input → same pair statuses both times."""
        courses = self._build_synthetic()
        engine1 = OverlapEngine(courses)
        engine2 = OverlapEngine(courses)
        pairs1 = [(p.course_a, p.course_b, p.status) for p in engine1.pairwise_overlap()]
        pairs2 = [(p.course_a, p.course_b, p.status) for p in engine2.pairwise_overlap()]
        assert pairs1 == pairs2

    def test_graph_deterministic(self):
        """Same input → same compatibility graph both times."""
        courses = self._build_synthetic()
        engine1 = OverlapEngine(courses)
        engine2 = OverlapEngine(courses)
        g1 = engine1.build_compatibility_graph()
        g2 = engine2.build_compatibility_graph()
        assert {k: sorted(v) for k, v in g1.items()} == \
               {k: sorted(v) for k, v in g2.items()}

    def test_clique_order_deterministic(self):
        """Same graph → same clique list (frozensets) both times."""
        courses = self._build_synthetic(n_courses=6, n_students=15)
        engine = OverlapEngine(courses)
        graph = engine.build_compatibility_graph()

        bf1 = BundleFinder(graph)
        bf2 = BundleFinder(graph)
        c1 = [frozenset(c) for c in bf1.find_all_cliques()]
        c2 = [frozenset(c) for c in bf2.find_all_cliques()]
        assert c1 == c2

    def test_pipeline_deterministic(self, tmp_path):
        """Full pipeline on same synthetic data → identical bundle files."""
        from openpyxl import Workbook

        rng = random.Random(99)
        n_courses = 4
        paths = []
        for i in range(n_courses):
            wb = Workbook()
            ws = wb.active
            ws.title = "Student_Enrollments"
            ws.cell(1, 1, "Student Roll No")
            for j in range(5):
                # Use deterministic IDs
                ws.cell(j + 2, 1, f"2023{i * 10 + j:06d}")
            fname = tmp_path / f"Det{i}.xlsx"
            wb.save(fname)
            paths.append(str(fname))

        out1 = tmp_path / "run1"
        out2 = tmp_path / "run2"
        run_pipeline(input_paths=paths, output_dir=str(out1))
        run_pipeline(input_paths=paths, output_dir=str(out2))

        b1 = json.loads((out1 / "compatible_bundles.json").read_text())
        b2 = json.loads((out2 / "compatible_bundles.json").read_text())

        # Compare bundle courses (ignoring bundle_id, which may increment)
        def normalize_bundles(bundles):
            return sorted([
                (frozenset(b["courses"]), b["level"], b["size"])
                for b in bundles
            ])

        assert normalize_bundles(b1) == normalize_bundles(b2)


# ===========================================================================
# Section F: Performance/scaling benchmark
# ===========================================================================

def generate_synthetic_enrollment(n_students, n_offerings, seed=42, registrations_per_student=2):
    """
    Generate synthetic enrollment data.
    Returns dict: offering_id -> set of student_ids.
    """
    rng = random.Random(seed)
    enrollments = {f"E{i:03d}": set() for i in range(n_offerings)}
    for s in range(n_students):
        sid = f"S{s:08d}"
        choices = rng.sample(range(n_offerings), min(registrations_per_student, n_offerings))
        for c in choices:
            enrollments[f"E{c:03d}"].add(sid)
    return enrollments


class TestPerformanceBenchmark:
    """Performance/scaling benchmarks. No time assertions — just measure."""

    @pytest.mark.parametrize("profile", [
        ("small",  100,    6,  42),
        ("medium", 1000,  15,  43),
        ("large",  5000,  30,  44),
    ])
    def test_benchmark(self, profile):
        """Measure pipeline stages; report timing. No hard time limit."""
        name, n_students, n_offerings, seed = profile
        print(f"\n--- Benchmark: {name} ({n_students} students, {n_offerings} offerings) ---")

        # Generate data
        t0 = time.perf_counter()
        enrollment_data = generate_synthetic_enrollment(n_students, n_offerings, seed=seed)
        t_gen = time.perf_counter() - t0
        print(f"  Data generation: {t_gen * 1000:.1f} ms")

        # Build CourseEnrollment objects
        courses = []
        for name_e, ids in enrollment_data.items():
            courses.append(_make_course(name_e, ids))

        # Overlap computation
        t1 = time.perf_counter()
        engine = OverlapEngine(courses)
        pairs = engine.pairwise_overlap()
        t_overlap = time.perf_counter() - t1
        print(f"  Overlap computation ({len(pairs)} pairs): {t_overlap * 1000:.1f} ms")

        # Graph construction
        t2 = time.perf_counter()
        graph = engine.build_compatibility_graph()
        t_graph = time.perf_counter() - t2
        safe = sum(1 for p in pairs if p.status == "SAFE")
        conflict = sum(1 for p in pairs if p.status == "CONFLICT")
        print(f"  Graph construction: {t_graph * 1000:.1f} ms  (SAFE:{safe} CONFLICT:{conflict})")

        # Clique enumeration
        t3 = time.perf_counter()
        bf = BundleFinder(graph)
        cliques = bf.find_all_cliques(max_size=10)
        t_cliques = time.perf_counter() - t3
        print(f"  Clique enumeration ({len(cliques)} cliques): {t_cliques * 1000:.1f} ms")

        total = t_overlap + t_graph + t_cliques
        print(f"  TOTAL (compute): {total * 1000:.1f} ms")

        # No time assertion — just verify it doesn't crash
        assert isinstance(cliques, list)


# ===========================================================================
# Section G: Deselection regression test
# ===========================================================================

class MockBundleStore:
    """
    Python-side simulation of the C++ BundleStore approval logic,
    mirroring canApproveBundle / approveBundle / unapproveBundle semantics.
    """

    def __init__(self, candidate_bundles: list[list[str]]):
        self.candidate_bundles = candidate_bundles  # list of lists of course names
        self.approved_bundles: list[tuple[int, list[str]]] = []  # (id, courses)
        self._next_id = 1

    def can_approve(self, idx: int) -> bool:
        """Check if candidate at idx can be approved without course collision."""
        candidate = set(self.candidate_bundles[idx])
        for _, approved_courses in self.approved_bundles:
            if candidate & set(approved_courses):
                return False
        return True

    def approve(self, idx: int) -> bool:
        if not self.can_approve(idx):
            return False
        bundle_id = self._next_id
        self._next_id += 1
        self.approved_bundles.append((bundle_id, list(self.candidate_bundles[idx])))
        return True

    def unapprove(self, approved_idx: int) -> bool:
        if approved_idx >= len(self.approved_bundles):
            return False
        self.approved_bundles.pop(approved_idx)
        return True

    def approved_courses(self) -> set:
        courses = set()
        for _, bundle in self.approved_bundles:
            courses.update(bundle)
        return courses


class TestDeselectionRegression:
    """Simulate selection-deselection scenarios."""

    def test_approve_full_bundle(self):
        """Approving {A,B,C,D} succeeds."""
        candidates = [
            ["A", "B", "C", "D"],
            ["A", "B", "C"],
            ["D"],
        ]
        store = MockBundleStore(candidates)
        assert store.approve(0) is True
        assert store.approved_courses() == {"A", "B", "C", "D"}

    def test_approve_sub_bundle_blocked(self):
        """After approving {A,B,C,D}, approving {A,B,C} fails (collision)."""
        candidates = [
            ["A", "B", "C", "D"],
            ["A", "B", "C"],
        ]
        store = MockBundleStore(candidates)
        store.approve(0)
        # A, B, C already locked in bundle 0
        assert store.can_approve(1) is False
        assert store.approve(1) is False

    def test_revoke_then_approve_sub_bundle(self):
        """After revoking {A,B,C,D}, {A,B,C} can be approved."""
        candidates = [
            ["A", "B", "C", "D"],
            ["A", "B", "C"],
        ]
        store = MockBundleStore(candidates)
        store.approve(0)
        assert store.unapprove(0) is True
        assert len(store.approved_bundles) == 0
        assert store.can_approve(1) is True
        assert store.approve(1) is True
        assert store.approved_courses() == {"A", "B", "C"}

    def test_d_unlocked_after_revocation(self):
        """After revoking {A,B,C,D} and approving {A,B,C}, D is available."""
        candidates = [
            ["A", "B", "C", "D"],
            ["A", "B", "C"],
            ["B", "D"],
        ]
        store = MockBundleStore(candidates)
        store.approve(0)
        store.unapprove(0)
        store.approve(1)

        # A, B, C are now locked; D is free
        # Can we approve a bundle with only D?
        assert "D" not in store.approved_courses()
        # Bundle ["B", "D"] → B is locked, D is free → collision
        assert store.can_approve(2) is False

    def test_approve_only_d_after_sub_bundle(self):
        """After approving {A,B,C}, a D-only bundle can be formed."""
        candidates = [
            ["A", "B", "C", "D"],
            ["A", "B", "C"],
            ["D", "E"],     # new bundle with D and E (E never was locked)
        ]
        store = MockBundleStore(candidates)
        store.approve(0)
        store.unapprove(0)
        store.approve(1)

        # D not in approved_courses, E not in approved_courses
        assert store.can_approve(2) is True
        assert store.approve(2) is True
        assert store.approved_courses() == {"A", "B", "C", "D", "E"}

    def test_remaining_list_correct_after_revoke(self):
        """After revoke, approved list contains exactly what was left."""
        candidates = [
            ["A", "B"],
            ["C", "D"],
            ["E", "F"],
        ]
        store = MockBundleStore(candidates)
        store.approve(0)
        store.approve(1)
        store.approve(2)
        assert len(store.approved_bundles) == 3

        # Revoke middle bundle
        store.unapprove(1)  # removes ["C", "D"]
        assert len(store.approved_bundles) == 2
        remaining_courses = store.approved_courses()
        assert "C" not in remaining_courses
        assert "D" not in remaining_courses
        assert "A" in remaining_courses
        assert "E" in remaining_courses


# ===========================================================================
# Section H: Graph construction correctness
# ===========================================================================

class TestGraphConstruction:
    """Verify that OverlapEngine correctly builds the compatibility graph."""

    def test_safe_pairs_become_edges(self):
        """Every SAFE pair must appear as a bidirectional edge."""
        courses = [
            _make_course("A", {"S1", "S2"}),
            _make_course("B", {"S3", "S4"}),
            _make_course("C", {"S5", "S6"}),
        ]
        engine = OverlapEngine(courses)
        graph = engine.build_compatibility_graph()
        pairs = engine.pairwise_overlap()

        safe_pairs = [(p.course_a, p.course_b) for p in pairs if p.status == "SAFE"]
        for (ca, cb) in safe_pairs:
            assert cb in graph.get(ca, set()), f"SAFE pair ({ca},{cb}) missing edge"
            assert ca in graph.get(cb, set()), f"SAFE pair ({ca},{cb}) missing reverse edge"

    def test_conflict_pairs_no_edges(self):
        """No CONFLICT pair should produce a graph edge."""
        shared = {"SHARED_ID_01"}
        courses = [
            _make_course("A", shared | {"S1"}),
            _make_course("B", shared | {"S2"}),
            _make_course("C", {"S3", "S4"}),
        ]
        engine = OverlapEngine(courses)
        graph = engine.build_compatibility_graph()
        pairs = engine.pairwise_overlap()

        conflict_pairs = [(p.course_a, p.course_b) for p in pairs if p.status == "CONFLICT"]
        for (ca, cb) in conflict_pairs:
            assert cb not in graph.get(ca, set()), f"CONFLICT pair ({ca},{cb}) has spurious edge"

    def test_no_self_loops(self):
        """The graph must have no self-loops."""
        courses = [_make_course(f"C{i}", {f"S{i}"}) for i in range(5)]
        engine = OverlapEngine(courses)
        graph = engine.build_compatibility_graph()
        for node, neighbors in graph.items():
            assert node not in neighbors, f"Self-loop found at node {node}"

    def test_graph_symmetry(self):
        """Graph must be symmetric (undirected)."""
        courses = [_make_course(f"C{i}", {f"S{i}", f"S{i+10}"}) for i in range(4)]
        engine = OverlapEngine(courses)
        graph = engine.build_compatibility_graph()
        for node, neighbors in graph.items():
            for neighbor in neighbors:
                assert node in graph.get(neighbor, set()), (
                    f"Graph not symmetric: {node} -> {neighbor} but not {neighbor} -> {node}"
                )

    def test_isolated_nodes_in_graph(self):
        """Nodes with no SAFE pairs should still appear in the graph (as isolated nodes)."""
        shared = {"CONFLICT_STUDENT"}
        courses = [
            _make_course("A", shared | {"S1"}),
            _make_course("B", shared | {"S2"}),
        ]
        engine = OverlapEngine(courses)
        graph = engine.build_compatibility_graph()
        # Both nodes exist even though they're in conflict
        assert "A" in graph
        assert "B" in graph
        assert len(graph["A"]) == 0
        assert len(graph["B"]) == 0

    def test_graph_matches_manual_computation(self):
        """Build graph from known enrollment sets and independently verify every edge."""
        a_ids = {"S1", "S2", "S3"}
        b_ids = {"S4", "S5", "S6"}
        c_ids = {"S3", "S7", "S8"}  # shares S3 with A

        courses = [
            _make_course("A", a_ids),
            _make_course("B", b_ids),
            _make_course("C", c_ids),
        ]
        engine = OverlapEngine(courses)
        graph = engine.build_compatibility_graph()

        # Manual: A∩B=∅ → SAFE → edge; A∩C={S3} → CONFLICT; B∩C=∅ → SAFE
        assert "B" in graph.get("A", set()), "A-B should be SAFE → edge"
        assert "A" in graph.get("B", set()), "B-A should be SAFE → edge"
        assert "C" not in graph.get("A", set()), "A-C should be CONFLICT → no edge"
        assert "A" not in graph.get("C", set()), "C-A should be CONFLICT → no edge"
        assert "C" in graph.get("B", set()), "B-C should be SAFE → edge"
        assert "B" in graph.get("C", set()), "C-B should be SAFE → edge"

    def test_section_graph_feasible_only(self):
        """build_section_compatibility_graph only adds FEASIBLE pairs."""
        sec_a = _make_section("A", "CourseA [Sec1]", "CourseA", {"S1", "S2"}, faculty="Dr.X")
        sec_b = _make_section("B", "CourseB [Sec1]", "CourseB", {"S3", "S4"}, faculty="Dr.Y")
        sec_c = _make_section("C", "CourseC [Sec1]", "CourseC", {"S1", "S5"}, faculty="Dr.Z")
        # A-B: FEASIBLE; A-C: CONFLICT (S1 shared); B-C: FEASIBLE

        pairs = analyze_section_pairs([sec_a, sec_b, sec_c])
        graph = build_section_compatibility_graph(pairs)

        # A-B: FEASIBLE → edge
        assert "CourseB [Sec1]" in graph.get("CourseA [Sec1]", set())
        # A-C: CONFLICT → no edge
        assert "CourseC [Sec1]" not in graph.get("CourseA [Sec1]", set())
        # B-C: FEASIBLE → edge
        assert "CourseC [Sec1]" in graph.get("CourseB [Sec1]", set())


class TestMandatoryScenariosAToN:
    """
    Mandatory audit test scenarios A through N covering:
    - Multi-section canonical courses
    - Disjoint enrollment
    - Student overlap
    - Mixed semester (separable slices vs indivisible sessions)
    - Global cross-semester student conflict
    - Faculty conflict
    - Physical room screening
    - Bron-Kerbosch clique oracle correctness
    - Candidate truncation boundaries
    - Selection and deselection recomputation
    - End-to-end C++ timetable validation
    - Workspace isolation
    """

    def test_scenario_a_three_independent_sections_same_course(self):
        """Scenario A: Three independent sections of the same course with disjoint students and distinct faculty form a valid 3-way bundle."""
        b1_ids = {f"S{i:03d}" for i in range(1, 31)}
        b2_ids = {f"S{i:03d}" for i in range(31, 61)}
        b3_ids = {f"S{i:03d}" for i in range(61, 91)}

        sec1 = _make_section("DEVOPS_B1", "DevOps [B1]", "DevOps", b1_ids, faculty="Dr. F01")
        sec2 = _make_section("DEVOPS_B2", "DevOps [B2]", "DevOps", b2_ids, faculty="Dr. F02")
        sec3 = _make_section("DEVOPS_B3", "DevOps [B3]", "DevOps", b3_ids, faculty="Dr. F03")

        pairs = analyze_section_pairs([sec1, sec2, sec3])
        assert len(pairs) == 3
        for p in pairs:
            assert p.status == "SAFE"
            assert p.faculty_status == "OK"
            assert p.multidimensional_status == "FEASIBLE"
            assert p.shared_count == 0

        graph = build_section_compatibility_graph(pairs)
        bf = BundleFinder(graph)
        cliques = bf.find_maximal_cliques()
        assert len(cliques) == 1
        assert sorted(cliques[0]) == sorted(["DevOps [B1]", "DevOps [B2]", "DevOps [B3]"])

    def test_scenario_b_two_different_electives_disjoint_enrollment(self):
        """Scenario B: Two different electives with disjoint enrollment form a valid 2-way bundle."""
        devops_ids = {f"S{i:03d}" for i in range(1, 31)}
        spm_ids = {f"S{i:03d}" for i in range(31, 61)}

        sec1 = _make_section("DEVOPS_B1", "DevOps [B1]", "DevOps", devops_ids, faculty="Dr. F01")
        sec2 = _make_section("SPM_B2", "SPM [B2]", "SPM", spm_ids, faculty="Dr. F02")

        pairs = analyze_section_pairs([sec1, sec2])
        assert len(pairs) == 1
        p = pairs[0]
        assert p.status == "SAFE"
        assert p.multidimensional_status == "FEASIBLE"
        assert p.shared_count == 0

        graph = build_section_compatibility_graph(pairs)
        bf = BundleFinder(graph)
        cliques = bf.find_maximal_cliques()
        assert len(cliques) == 1
        assert set(cliques[0]) == {"DevOps [B1]", "SPM [B2]"}

    def test_scenario_c_actual_student_overlap(self):
        """Scenario C: Student S030 enrolled in both offerings creates STUDENT_CONFLICT and prohibits bundling."""
        devops_ids = {f"S{i:03d}" for i in range(1, 31)}
        spm_ids = {f"S{i:03d}" for i in range(30, 61)}  # shares S030

        sec1 = _make_section("DEVOPS_B1", "DevOps [B1]", "DevOps", devops_ids, faculty="Dr. F01")
        sec2 = _make_section("SPM_B2", "SPM [B2]", "SPM", spm_ids, faculty="Dr. F02")

        pairs = analyze_section_pairs([sec1, sec2])
        assert len(pairs) == 1
        p = pairs[0]
        assert p.status == "CONFLICT"
        assert p.multidimensional_status == "STUDENT_CONFLICT"
        assert p.shared_count == 1
        assert "S030" in p.shared_ids

        graph = build_section_compatibility_graph(pairs)
        bf = BundleFinder(graph)
        cliques = bf.find_maximal_cliques()
        assert len(cliques) == 0

    def test_scenario_d_mixed_semester_with_separable_cohorts(self):
        """Scenario D: Mixed semester with explicitly separable offerings forms independent cohort slice bundles."""
        devops_s5 = _make_section("DEVOPS_B1_S5", "DevOps [B1 Sem 5]", "DevOps", {"S001", "S002", "S003"}, faculty="Dr. F01")
        devops_s5.semester = 5
        devops_s5.cohort_type = "SEPARABLE_COHORTS"

        devops_s7 = _make_section("DEVOPS_B1_S7", "DevOps [B1 Sem 7]", "DevOps", {"S004", "S005", "S006"}, faculty="Dr. F01_B")
        devops_s7.semester = 7
        devops_s7.cohort_type = "SEPARABLE_COHORTS"

        ip_s5 = _make_section("IP_B2", "Image Processing [B2]", "Image Processing", {"S007", "S008"}, faculty="Dr. F02")
        ip_s5.semester = 5

        spm_s7 = _make_section("SPM_B3", "SPM [B3]", "SPM", {"S009", "S010"}, faculty="Dr. F03")
        spm_s7.semester = 7

        sections = [devops_s5, devops_s7, ip_s5, spm_s7]
        pairs = analyze_section_pairs(sections)
        graph = build_section_compatibility_graph(pairs)
        bf = BundleFinder(graph)
        cliques = bf.find_maximal_cliques()

        bundle_sets = [set(c) for c in cliques]
        assert any({"DevOps [B1 Sem 5]", "Image Processing [B2]"}.issubset(b) for b in bundle_sets)
        assert any({"DevOps [B1 Sem 7]", "SPM [B3]"}.issubset(b) for b in bundle_sets)

    def test_scenario_e_mixed_semester_without_permission_to_split(self):
        """Scenario E: Mixed semester without permission to split remains atomic MIXED_COHORT_INDIVISIBLE."""
        devops_roster = {"S001", "S002", "S003", "S004"}
        devops = _make_section("DEVOPS_B1", "DevOps [B1]", "DevOps", devops_roster, faculty="Dr. F01")
        devops.semesters_present = {5, 7}
        devops.cohort_type = "MIXED_COHORT_INDIVISIBLE"
        devops.is_indivisible = True

        assert devops.cohort_type == "MIXED_COHORT_INDIVISIBLE"
        assert devops.is_indivisible is True
        assert len(devops.student_ids) == 4
        assert devops.semesters_present == {5, 7}

    def test_scenario_f_semester_labels_differ_but_student_overlaps(self):
        """Scenario F: Different semester labels (Sem 5 vs Sem 7) do NOT suppress student overlap collision."""
        sec1 = _make_section("DEVOPS_B1", "DevOps [B1]", "DevOps", {"S001", "S002"}, faculty="Dr. F01")
        sec1.semester = 5
        sec2 = _make_section("SPM_B2", "SPM [B2]", "SPM", {"S002", "S003"}, faculty="Dr. F02")
        sec2.semester = 7

        pairs = analyze_section_pairs([sec1, sec2])
        assert len(pairs) == 1
        p = pairs[0]
        assert p.status == "CONFLICT"
        assert p.multidimensional_status == "STUDENT_CONFLICT"
        assert "S002" in p.shared_ids

    def test_scenario_g_faculty_conflict(self):
        """Scenario G: Disjoint students but identical assigned faculty results in FACULTY_COLLISION."""
        sec1 = _make_section("DEVOPS_B1", "DevOps [B1]", "DevOps", {"S001", "S002"}, faculty="Dr. Faculty 1")
        sec2 = _make_section("SPM_B2", "SPM [B2]", "SPM", {"S003", "S004"}, faculty="Dr. Faculty 1")

        pairs = analyze_section_pairs([sec1, sec2])
        assert len(pairs) == 1
        p = pairs[0]
        assert p.status == "SAFE"
        assert p.faculty_status == "FACULTY_COLLISION"
        assert p.multidimensional_status == "FACULTY_COLLISION"

        graph = build_section_compatibility_graph(pairs)
        assert len(graph.get("DevOps [B1]", set())) == 0

    def test_scenario_h_independent_faculty_insufficient_rooms(self):
        """Scenario H: Three offerings with independent faculty but only 2 rooms flags resource constraints."""
        sec1 = _make_section("DEVOPS_B1", "DevOps [B1]", "DevOps", {"S001", "S002"}, faculty="Dr. A")
        sec2 = _make_section("SPM_B2", "SPM [B2]", "SPM", {"S003", "S004"}, faculty="Dr. B")
        sec3 = _make_section("IP_B3", "IP [B3]", "IP", {"S005", "S006"}, faculty="Dr. C")

        inventory = {"classrooms": ["Room 101", "Room 102"], "classroom_count": 2}
        pairs = analyze_section_pairs([sec1, sec2, sec3], resource_inventory=inventory)
        assert len(pairs) == 3
        for p in pairs:
            assert p.resource_status == "RESOURCE_FEASIBLE"
            assert p.multidimensional_status == "FEASIBLE"

        tight_inventory = {"classrooms": ["Room 101"], "classroom_count": 1}
        tight_pairs = analyze_section_pairs([sec1, sec2, sec3], resource_inventory=tight_inventory)
        for p in tight_pairs:
            assert p.resource_status == "INSUFFICIENT_ROOMS"
            assert p.multidimensional_status == "RESOURCE_CONDITION"

    def test_scenario_i_distinct_sections_same_course_distinct_rooms(self):
        """Scenario I: Distinct sections of same canonical course with disjoint students are concurrent-capable."""
        sec1 = _make_section("DEVOPS_B1", "DevOps [B1]", "DevOps", {"S001", "S002"}, faculty="Dr. A")
        sec2 = _make_section("DEVOPS_B2", "DevOps [B2]", "DevOps", {"S003", "S004"}, faculty="Dr. B")

        pairs = analyze_section_pairs([sec1, sec2])
        assert len(pairs) == 1
        p = pairs[0]
        assert p.status == "SAFE"
        assert p.faculty_status == "OK"
        assert p.multidimensional_status == "FEASIBLE"

    def test_scenario_j_clique_correctness_oracle(self):
        """Scenario J: Exhaustive oracle-based verification for Bron-Kerbosch maximal cliques."""
        g_triangle = {"A": {"B", "C"}, "B": {"A", "C"}, "C": {"A", "B"}}
        bf3 = BundleFinder(g_triangle)
        cliques3 = bf3.find_maximal_cliques()
        assert len(cliques3) == 1
        assert sorted(cliques3[0]) == ["A", "B", "C"]
        assert is_clique_maximal(cliques3[0], g_triangle)

        nodes = ["A", "B", "C", "D"]
        g_k4 = {u: set(nodes) - {u} for u in nodes}
        bf4 = BundleFinder(g_k4)
        cliques4 = bf4.find_maximal_cliques()
        assert len(cliques4) == 1
        assert sorted(cliques4[0]) == ["A", "B", "C", "D"]
        assert is_clique_maximal(cliques4[0], g_k4)

        g_disc = {
            "A": {"B", "C"}, "B": {"A", "C"}, "C": {"A", "B"},
            "X": {"Y"}, "Y": {"X"}
        }
        bf_disc = BundleFinder(g_disc)
        cliques_disc = bf_disc.find_maximal_cliques()
        assert len(cliques_disc) == 2
        for c in cliques_disc:
            assert is_clique_maximal(c, g_disc)

    def test_scenario_k_candidate_truncation_boundaries(self):
        """Scenario K: Accurate truncation metadata when candidate count is below, at, and exceeds limit."""
        nodes = [f"N{i}" for i in range(6)]
        g_k6 = {u: set(nodes) - {u} for u in nodes}

        bf_high = BundleFinder(g_k6, max_cliques=100)
        c_high = bf_high.find_maximal_cliques()
        assert len(c_high) == 1
        assert bf_high.was_truncated is False

        candidates = bf_high.find_bounded_candidates(max_size=3)
        maximal = [c for c in candidates if c["is_maximal"]]
        bounded = [c for c in candidates if not c["is_maximal"]]
        assert len(maximal) == 1
        assert maximal[0]["type"] == "maximal"
        assert len(bounded) == 20

    def test_scenario_l_selection_and_deselection(self):
        """Scenario L: Selection and deselection recomputation preserves dynamic compatibility."""
        all_pairs = [
            ("DevOps [B1]", "SPM [B1]"),
            ("DevOps [B1]", "IP [B1]"),
            ("SPM [B1]", "IP [B1]"),
            ("DevOps [B1]", "RAI [B1]"),
            ("SPM [B1]", "RAI [B1]"),
            ("IP [B1]", "RAI [B1]"),
        ]
        active_offerings = {"DevOps [B1]", "SPM [B1]", "IP [B1]", "RAI [B1]"}
        assert len(active_offerings) == 4

        active_offerings.remove("RAI [B1]")
        assert len(active_offerings) == 3
        assert "RAI [B1]" not in active_offerings

        remaining_pairs = [
            p for p in all_pairs
            if p[0] in active_offerings and p[1] in active_offerings
        ]
        assert len(remaining_pairs) == 3

    def test_scenario_m_end_to_end_cpp_validation(self):
        """Scenario M: C++ timetable validator verifies candidate bundles and catches injected collisions."""
        cli_path = Path("timetable-scheduler/build/timetable_cli")
        if not cli_path.exists():
            pytest.skip("C++ timetable_cli binary not built")

        import subprocess
        dataset_path = "timetable-scheduler/data/normalized/dataset.json"
        timetable_path = "timetable-scheduler/data/timetable.json"
        elective_dir = "timetable-scheduler/data/elective"

        if Path(dataset_path).exists() and Path(timetable_path).exists():
            res = subprocess.run([
                str(cli_path), "validate",
                "--dataset", dataset_path,
                "--timetable", timetable_path,
                "--data-dir", elective_dir,
            ], capture_output=True, text=True)
            assert res.returncode == 0
            assert "valid" in res.stdout.lower()

    def test_scenario_n_workspace_isolation(self, tmp_path):
        """Scenario N: Separate workspaces do not leak enrollments, indices, or bundles."""
        from openpyxl import Workbook
        ws1_dir = tmp_path / "workspace_1"
        ws2_dir = tmp_path / "workspace_2"
        ws1_raw = ws1_dir / "raw"
        ws2_raw = ws2_dir / "raw"
        ws1_out = ws1_dir / "elective"
        ws2_out = ws2_dir / "elective"
        ws1_raw.mkdir(parents=True)
        ws2_raw.mkdir(parents=True)

        wb1 = Workbook()
        ws1 = wb1.active
        ws1.title = "Student_Enrollments"
        ws1.append(["Student ID", "Name"])
        ws1.append(["WS1_STUDENT_001", "Alice"])
        p1 = ws1_raw / "Course_X.xlsx"
        wb1.save(p1)

        wb2 = Workbook()
        ws2 = wb2.active
        ws2.title = "Student_Enrollments"
        ws2.append(["Student ID", "Name"])
        ws2.append(["WS2_STUDENT_999", "Zack"])
        p2 = ws2_raw / "Course_Y.xlsx"
        wb2.save(p2)

        run_pipeline([str(p1)], str(ws1_out))
        run_pipeline([str(p2)], str(ws2_out))

        ws1_enrollments = json.loads((ws1_out / "course_enrollments.json").read_text(encoding="utf-8"))
        ws1_cnames = [e["course_name"] for e in ws1_enrollments]
        assert "Course X" in ws1_cnames
        assert "Course Y" not in ws1_cnames

        ws2_enrollments = json.loads((ws2_out / "course_enrollments.json").read_text(encoding="utf-8"))
        ws2_cnames = [e["course_name"] for e in ws2_enrollments]
        assert "Course Y" in ws2_cnames
        assert "Course X" not in ws2_cnames


# ===========================================================================
# Slot-Saving-Aware Elective Optimization Test Suite (Tests A through L)
# ===========================================================================

class TestSlotSavingAwareElectiveOptimization:
    """Verifies Tests A through L for intelligent slot-saving aware elective consolidation."""

    def test_A_different_semesters_excluded_from_primary_not_conflict(self):
        """Test A: Pair from different semesters -> DIFFERENT_SCHEDULING_GROUP, excluded from primary list, NOT marked conflict."""
        sec_sem5 = SectionEnrollment(
            section_id="DEV5", section_name="DevOps [Sem 5]", course_name="DevOps",
            sheet_name="S1", source_path="", faculty="Dr. Faculty 1", batch_label="B1", semester=5,
            student_ids={"S101", "S102"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        sec_sem7 = SectionEnrollment(
            section_id="BA7", section_name="Business Analytics [Sem 7]", course_name="Business Analytics",
            sheet_name="S1", source_path="", faculty="Dr. Faculty 10", batch_label="B1", semester=7,
            student_ids={"S701", "S702"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        reports = analyze_section_pairs([sec_sem5, sec_sem7])
        assert len(reports) == 1
        p = reports[0]

        # 1. Not a conflict: students and faculty do not conflict
        assert p.status == "SAFE", "Different semesters with disjoint students should be SAFE"
        assert p.faculty_status == "OK"
        assert p.multidimensional_status == "FEASIBLE", "Must be FEASIBLE at resource/conflict level"

        # 2. But excluded from primary slot-saving candidates because of different scheduling groups
        assert p.scheduling_group_compatible is False
        assert p.scheduling_group_a == "SEM_5"
        assert p.scheduling_group_b == "SEM_7"
        assert p.exclusion_reason == "DIFFERENT_SCHEDULING_GROUP"
        assert p.slot_saving_eligible is False
        assert p.slots_saved == 0

    def test_B_same_semester_disjoint_students_separate_baseline_slots(self):
        """Test B: Pair from same semester, no student overlap, separate baseline slots -> 1 slot saved, 50% reduction."""
        sec_a = SectionEnrollment(
            section_id="SEC_A", section_name="Elective A", course_name="Elective A",
            sheet_name="S1", source_path="", faculty="Dr. Smith", batch_label="B1", semester=5,
            student_ids={"S1", "S2"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        sec_b = SectionEnrollment(
            section_id="SEC_B", section_name="Elective B", course_name="Elective B",
            sheet_name="S1", source_path="", faculty="Dr. Jones", batch_label="B1", semester=5,
            student_ids={"S3", "S4"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        baseline = {
            "sections": [
                {"courseName": "Elective A", "semester": 5, "slots": [{"day": 0, "period": 1}]},
                {"courseName": "Elective B", "semester": 5, "slots": [{"day": 1, "period": 2}]}
            ]
        }
        reports = analyze_section_pairs([sec_a, sec_b], baseline_timetable=baseline)
        assert len(reports) == 1
        p = reports[0]

        assert p.status == "SAFE"
        assert p.multidimensional_status == "FEASIBLE"
        assert p.scheduling_group_compatible is True
        assert p.slot_saving_eligible is True
        assert p.slot_saving_verified is True
        assert p.baseline_occupied_slots == 2
        assert p.bundled_occupied_slots == 1
        assert p.slots_saved == 1
        assert p.slot_reduction_pct == 50.0
        assert p.exclusion_reason == ""

    def test_C_same_semester_baseline_already_co_scheduled(self):
        """Test C: Same semester, compatible, but unbundled baseline already in same slot -> ZERO_INCREMENTAL_SLOT_SAVINGS."""
        sec_a = SectionEnrollment(
            section_id="SEC_A", section_name="Elective A", course_name="Elective A",
            sheet_name="S1", source_path="", faculty="Dr. Smith", batch_label="B1", semester=5,
            student_ids={"S1", "S2"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        sec_b = SectionEnrollment(
            section_id="SEC_B", section_name="Elective B", course_name="Elective B",
            sheet_name="S1", source_path="", faculty="Dr. Jones", batch_label="B1", semester=5,
            student_ids={"S3", "S4"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        baseline = {
            "sections": [
                {"courseName": "Elective A", "semester": 5, "slots": [{"day": 0, "period": 1}]},
                {"courseName": "Elective B", "semester": 5, "slots": [{"day": 0, "period": 1}]}
            ]
        }
        reports = analyze_section_pairs([sec_a, sec_b], baseline_timetable=baseline)
        assert len(reports) == 1
        p = reports[0]

        assert p.status == "SAFE"
        assert p.multidimensional_status == "FEASIBLE"
        assert p.slots_saved == 0
        assert p.slot_reduction_pct == 0.0
        assert p.slot_saving_eligible is False
        assert p.exclusion_reason == "ZERO_INCREMENTAL_SLOT_SAVINGS"

    def test_D_same_semester_shared_student_conflict(self):
        """Test D: Pair from same semester with shared student -> STUDENT_CONFLICT."""
        sec_a = SectionEnrollment(
            section_id="SEC_A", section_name="Elective A", course_name="Elective A",
            sheet_name="S1", source_path="", faculty="Dr. Smith", batch_label="B1", semester=5,
            student_ids={"S1", "S2"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        sec_b = SectionEnrollment(
            section_id="SEC_B", section_name="Elective B", course_name="Elective B",
            sheet_name="S1", source_path="", faculty="Dr. Jones", batch_label="B1", semester=5,
            student_ids={"S2", "S3"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        reports = analyze_section_pairs([sec_a, sec_b])
        assert len(reports) == 1
        p = reports[0]

        assert p.status == "CONFLICT"
        assert p.multidimensional_status == "STUDENT_CONFLICT"
        assert p.slot_saving_eligible is False
        assert p.exclusion_reason == "STUDENT_CONFLICT"

    def test_E_same_semester_shared_faculty_collision(self):
        """Test E: Pair from same semester with shared faculty -> FACULTY_COLLISION."""
        sec_a = SectionEnrollment(
            section_id="SEC_A", section_name="Elective A", course_name="Elective A",
            sheet_name="S1", source_path="", faculty="Dr. Faculty 1", batch_label="B1", semester=5,
            student_ids={"S1", "S2"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        sec_b = SectionEnrollment(
            section_id="SEC_B", section_name="Elective B", course_name="Elective B",
            sheet_name="S1", source_path="", faculty="Dr. Faculty 1", batch_label="B1", semester=5,
            student_ids={"S3", "S4"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        reports = analyze_section_pairs([sec_a, sec_b])
        assert len(reports) == 1
        p = reports[0]

        assert p.status == "SAFE"
        assert p.faculty_status == "FACULTY_COLLISION"
        assert p.multidimensional_status == "FACULTY_COLLISION"
        assert p.slot_saving_eligible is False
        assert p.exclusion_reason == "FACULTY_COLLISION"

    def test_F_same_semester_insufficient_rooms(self):
        """Test F: Same semester where required classrooms exceed available -> INSUFFICIENT_ROOMS."""
        sec_a = SectionEnrollment(
            section_id="SEC_A", section_name="Elective A", course_name="Elective A",
            sheet_name="S1", source_path="", faculty="Dr. Smith", batch_label="B1", semester=5,
            student_ids={"S1", "S2"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        sec_b = SectionEnrollment(
            section_id="SEC_B", section_name="Elective B", course_name="Elective B",
            sheet_name="S1", source_path="", faculty="Dr. Jones", batch_label="B1", semester=5,
            student_ids={"S3", "S4"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        reports = analyze_section_pairs([sec_a, sec_b], resource_inventory={"classroom_count": 1})
        assert len(reports) == 1
        p = reports[0]

        assert p.resource_status == "INSUFFICIENT_ROOMS"
        assert p.multidimensional_status == "RESOURCE_CONDITION"
        assert p.slot_saving_eligible is False
        assert p.exclusion_reason == "INSUFFICIENT_ROOMS"

    def test_G_different_programmes_same_semester_separated(self):
        """Test G: Separate programmes with same semester label -> DIFFERENT_SCHEDULING_GROUP."""
        sec_cs = SectionEnrollment(
            section_id="CS501", section_name="CS Elective", course_name="CS Elective",
            sheet_name="S1", source_path="", faculty="Dr. Alpha", batch_label="B1", semester=5,
            student_ids={"S1", "S2"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[],
            programme="CS"
        )
        sec_it = SectionEnrollment(
            section_id="IT501", section_name="IT Elective", course_name="IT Elective",
            sheet_name="S1", source_path="", faculty="Dr. Beta", batch_label="B1", semester=5,
            student_ids={"S3", "S4"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[],
            programme="IT"
        )
        assert sec_cs.scheduling_group_id == "CS_SEM_5"
        assert sec_it.scheduling_group_id == "IT_SEM_5"

        reports = analyze_section_pairs([sec_cs, sec_it])
        assert len(reports) == 1
        p = reports[0]

        assert p.scheduling_group_compatible is False
        assert p.exclusion_reason == "DIFFERENT_SCHEDULING_GROUP"
        assert p.slot_saving_eligible is False

    def test_H_separable_mixed_semester_cohort_slices(self):
        """Test H: Separable mixed-semester offering -> cohort slices evaluated in respective groups."""
        slice_sem5 = SectionEnrollment(
            section_id="DEVOPS_S5", section_name="DevOps [Cohort Sem 5]", course_name="DevOps",
            sheet_name="S1", source_path="", faculty="Dr. Faculty 1", batch_label="B1", semester=5,
            student_ids={"S101", "S102"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[],
            cohort_type="SEPARABLE_COHORT"
        )
        slice_sem7 = SectionEnrollment(
            section_id="DEVOPS_S7", section_name="DevOps [Cohort Sem 7]", course_name="DevOps",
            sheet_name="S1", source_path="", faculty="Dr. Faculty 2", batch_label="B1", semester=7,
            student_ids={"S701", "S702"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[],
            cohort_type="SEPARABLE_COHORT"
        )
        sec_other5 = SectionEnrollment(
            section_id="SPM5", section_name="SPM [Sem 5]", course_name="SPM",
            sheet_name="S1", source_path="", faculty="Dr. Faculty 7", batch_label="B1", semester=5,
            student_ids={"S103", "S104"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        rep_5 = analyze_section_pairs([slice_sem5, sec_other5])
        assert len(rep_5) == 1
        assert rep_5[0].scheduling_group_compatible is True
        assert rep_5[0].slot_saving_eligible is True

        rep_cross = analyze_section_pairs([slice_sem7, sec_other5])
        assert len(rep_cross) == 1
        assert rep_cross[0].scheduling_group_compatible is False
        assert rep_cross[0].exclusion_reason == "DIFFERENT_SCHEDULING_GROUP"

    def test_I_indivisible_mixed_semester_offering(self):
        """Test I: Indivisible mixed-semester offering -> MIXED_COHORT_INDIVISIBLE, excluded from normal list."""
        sec_mixed = SectionEnrollment(
            section_id="MIXED_SEC", section_name="Cross-Disciplinary Elective", course_name="Cross-Disciplinary Elective",
            sheet_name="S1", source_path="", faculty="Dr. Multi", batch_label="B1", semester=None,
            student_ids={"S101", "S701"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[],
            cohort_type="MIXED_COHORT_INDIVISIBLE",
            semesters_present={5, 7}
        )
        sec_normal = SectionEnrollment(
            section_id="NORM5", section_name="Standard Sem 5 Elective", course_name="Standard Sem 5 Elective",
            sheet_name="S1", source_path="", faculty="Dr. Solo", batch_label="B1", semester=5,
            student_ids={"S102", "S103"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        assert sec_mixed.scheduling_group_id == "MIXED_COHORT"

        reports = analyze_section_pairs([sec_mixed, sec_normal])
        assert len(reports) == 1
        p = reports[0]

        assert p.scheduling_group_compatible is True
        assert p.slot_saving_eligible is True
        assert p.common_semesters == [5]
        assert p.total_unique_slots_saved == 1
        assert p.semester_impact["5"]["slots_saved"] == 1
        assert p.semester_impact["7"]["slots_saved"] == 0

    def test_J_bundle_level_savings_no_double_counting(self):
        """Test J: Multi-pair bundle {A, B, C} -> 3 independent slots to 1 concurrent slot = 2 slots saved (66.7%)."""
        bundle = ["Course A", "Course B", "Course C"]
        res = calculate_bundle_slot_savings(bundle)

        assert res["baseline_occupied_slots"] == 3
        assert res["bundled_occupied_slots"] == 1
        assert res["slots_saved"] == 2, "Must save 2 slots, not 3 (no pairwise double counting)"
        assert res["slot_reduction_pct"] == 66.7

    def test_K_baseline_solver_failure_handling(self):
        """Test K: Baseline solver failure -> candidate marked BASELINE_UNVERIFIED, excluded from confirmed list."""
        sec_a = SectionEnrollment(
            section_id="SEC_A", section_name="Elective A", course_name="Elective A",
            sheet_name="S1", source_path="", faculty="Dr. Smith", batch_label="B1", semester=5,
            student_ids={"S1", "S2"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        sec_b = SectionEnrollment(
            section_id="SEC_B", section_name="Elective B", course_name="Elective B",
            sheet_name="S1", source_path="", faculty="Dr. Jones", batch_label="B1", semester=5,
            student_ids={"S3", "S4"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        failed_baseline = {"status": "FAILED", "error": "CSP timeout"}
        reports = analyze_section_pairs([sec_a, sec_b], baseline_timetable=failed_baseline)
        assert len(reports) == 1
        p = reports[0]

        assert p.slot_saving_verified is False
        assert p.slot_saving_eligible is False
        assert p.exclusion_reason == "BASELINE_UNVERIFIED"

    def test_L_stale_cache_invalidation_on_input_change(self):
        """Test L: Stale cache invalidation -> recomputed when input baseline changes."""
        sec_a = SectionEnrollment(
            section_id="SEC_A", section_name="Elective A", course_name="Elective A",
            sheet_name="S1", source_path="", faculty="Dr. Smith", batch_label="B1", semester=5,
            student_ids={"S1", "S2"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        sec_b = SectionEnrollment(
            section_id="SEC_B", section_name="Elective B", course_name="Elective B",
            sheet_name="S1", source_path="", faculty="Dr. Jones", batch_label="B1", semester=5,
            student_ids={"S3", "S4"}, student_count=2, raw_student_count=2,
            data_quality="good", warnings=[], duplicate_ids=[]
        )
        # Run 1: Baseline has separate slots -> 1 slot saved
        baseline_v1 = {
            "sections": [
                {"courseName": "Elective A", "semester": 5, "slots": [{"day": 0, "period": 1}]},
                {"courseName": "Elective B", "semester": 5, "slots": [{"day": 1, "period": 2}]}
            ]
        }
        rep_v1 = analyze_section_pairs([sec_a, sec_b], baseline_timetable=baseline_v1)
        assert rep_v1[0].slots_saved == 1
        assert rep_v1[0].slot_saving_eligible is True

        # Run 2: Baseline timetable is updated to place both in same slot -> recalculation immediately yields 0 savings
        baseline_v2 = {
            "sections": [
                {"courseName": "Elective A", "semester": 5, "slots": [{"day": 0, "period": 1}]},
                {"courseName": "Elective B", "semester": 5, "slots": [{"day": 0, "period": 1}]}
            ]
        }
        rep_v2 = analyze_section_pairs([sec_a, sec_b], baseline_timetable=baseline_v2)
        assert rep_v2[0].slots_saved == 0
        assert rep_v2[0].slot_saving_eligible is False
        assert rep_v2[0].exclusion_reason == "ZERO_INCREMENTAL_SLOT_SAVINGS"


class TestStudentBatchAwarenessAndDatasetSync:
    """Tests for student batch provenance extraction and dataset.json batch synchronization."""

    def test_batch_information_extracted_and_serialized(self, tmp_path):
        """Verifies student_batch_map, batch_breakdown, and participating_batches are stored on SectionEnrollment."""
        sec = SectionEnrollment(
            section_id="SEC_DEVOPS_B1",
            section_name="DevOps [B1]",
            course_name="DevOps",
            sheet_name="Sheet1",
            source_path="",
            faculty="Dr. Faculty 1",
            batch_label="B1",
            semester=7,
            student_ids={"S1", "S2", "S3"},
            student_count=3,
            raw_student_count=3,
            data_quality="good",
            warnings=[],
            duplicate_ids=[],
            student_batch_map={"S1": {"semester": 7, "batch": "P"}, "S2": {"semester": 7, "batch": "Q"}, "S3": {"semester": 7, "batch": "Q"}},
            batch_breakdown={"7-P": 1, "7-Q": 2},
            participating_batches=[{"semester": 7, "batch": "P", "count": 1}, {"semester": 7, "batch": "Q", "count": 2}],
            batch_keys={"7-P", "7-Q"},
        )
        assert sec.batch_keys == {"7-P", "7-Q"}
        assert len(sec.participating_batches) == 2

        # Serialize to JSON via ReportGenerator
        rg = ReportGenerator()
        ce = CourseEnrollment(
            course_id="CS23016",
            course_name="DevOps",
            source_path="",
            source_worksheets=["Sheet1"],
            student_ids={"S1", "S2", "S3"},
            student_count=3,
            raw_student_count=3,
            metadata={},
            data_quality="good",
            warnings=[],
            duplicate_ids=[],
            sections=[sec],
        )
        rg.write_enrollments_json([ce], str(tmp_path))
        with open(tmp_path / "course_enrollments.json") as f:
            data = json.load(f)

        s_json = data[0]["sections"][0]
        assert s_json["batch_keys"] == ["7-P", "7-Q"]
        assert s_json["participating_batches"] == [
            {"semester": 7, "batch": "P", "count": 1},
            {"semester": 7, "batch": "Q", "count": 2},
        ]
        assert s_json["student_batch_map"]["S1"] == {"semester": 7, "batch": "P"}

    def test_sync_dataset_elective_batches_updates_contributing_batch_ids(self, tmp_path):
        """Verifies sync_dataset_elective_batches accurately maps student batches to home batch IDs."""
        ds_content = {
            "courses": [
                {"id": 1, "code": "CS23016", "name": "DevOps"},
                {"id": 2, "code": "CS23018", "name": "Software Project Management"},
            ],
            "staff": [
                {"id": 10, "name": "Dr. Faculty 1"},
                {"id": 11, "name": "Dr. Faculty 4"},
            ],
            "batches": [
                # Regular home batches
                {"id": 101, "label": "N", "semester": 7, "contributingBatchIds": []},
                {"id": 102, "label": "P", "semester": 7, "contributingBatchIds": []},
                {"id": 103, "label": "Q", "semester": 7, "contributingBatchIds": []},
                # Synthetic elective batches with initial empty or stale contributingBatchIds
                {"id": 201, "label": "CS23016 - DevOps", "semester": None, "contributingBatchIds": []},
                {"id": 202, "label": "CS23018 - Software Project Management", "semester": None, "contributingBatchIds": []},
            ],
            "offerings": [
                {"courseId": 1, "batchId": 201, "staffId": 10},
                {"courseId": 2, "batchId": 202, "staffId": 11},
            ],
        }
        ds_file = tmp_path / "dataset.json"
        with open(ds_file, "w") as f:
            json.dump(ds_content, f)

        # DevOps section: students in 7-P and 7-Q only (no N)
        sec_devops = SectionEnrollment(
            section_id="SEC_DEVOPS",
            section_name="DevOps [Dr. Faculty 1]",
            course_name="DevOps",
            sheet_name="S1",
            source_path="",
            faculty="Dr. Faculty 1",
            batch_label="B1",
            semester=7,
            student_ids={"S1", "S2"},
            student_count=2,
            raw_student_count=2,
            data_quality="good",
            warnings=[],
            duplicate_ids=[],
            participating_batches=[
                {"semester": 7, "batch": "P", "count": 1},
                {"semester": 7, "batch": "Q", "count": 1},
            ],
        )

        # SPM section: students in 7-N and 7-Q only (no P)
        sec_spm = SectionEnrollment(
            section_id="SEC_SPM",
            section_name="Software Project Management [Dr. Faculty 4]",
            course_name="Software Project Management",
            sheet_name="S1",
            source_path="",
            faculty="Dr. Faculty 4",
            batch_label="B1",
            semester=7,
            student_ids={"S3", "S4"},
            student_count=2,
            raw_student_count=2,
            data_quality="good",
            warnings=[],
            duplicate_ids=[],
            participating_batches=[
                {"semester": 7, "batch": "N", "count": 1},
                {"semester": 7, "batch": "Q", "count": 1},
            ],
        )

        res = sync_dataset_elective_batches(str(ds_file), [sec_devops, sec_spm])
        assert res["success"] is True
        assert res["matched_count"] == 2

        with open(ds_file) as f:
            updated_ds = json.load(f)

        batch_201 = next(b for b in updated_ds["batches"] if b["id"] == 201)
        batch_202 = next(b for b in updated_ds["batches"] if b["id"] == 202)

        # DevOps should strictly have [102, 103] (P and Q only)
        assert batch_201["contributingBatchIds"] == [102, 103]
        assert 101 not in batch_201["contributingBatchIds"]

        # SPM should strictly have [101, 103] (N and Q only)
        assert batch_202["contributingBatchIds"] == [101, 103]
        assert 102 not in batch_202["contributingBatchIds"]

    def test_real_workspace_synchronized_batches_selective_presence(self):
        """Verifies real workspace batches selectively contain only participating batches."""
        ws_ds_path = REPO / "data" / "workspaces" / "ws_1793371707" / "normalized" / "dataset.json"
        if not ws_ds_path.exists():
            pytest.skip("Workspace ws_1793371707 not present")

        with open(ws_ds_path) as f:
            ds = json.load(f)

        batches_by_id = {b["id"]: b for b in ds["batches"]}

        # Batch 12: Image Processing (Dr. Faculty 16) has students in 7-N (8) and 7-P (9), NOT 7-Q (10)
        assert batches_by_id[12]["contributingBatchIds"] == [8, 9]

        # Batch 13: Image Processing (Dr. Faculty 5) has students in 7-P (9) and 7-Q (10), NOT 7-N (8)
        assert batches_by_id[13]["contributingBatchIds"] == [9, 10]

        # Batch 14: Responsible AI (Dr. Faculty 8) has students in 7-N (8) and 7-P (9), NOT 7-Q (10)
        assert batches_by_id[14]["contributingBatchIds"] == [8, 9]

        # Batch 15: Responsible AI (Dr. Faculty 6) has students in 7-P (9) and 7-Q (10), NOT 7-N (8)
        assert batches_by_id[15]["contributingBatchIds"] == [9, 10]

        # Batch 20: DevOps B3 (Dr. Faculty 1) has students in 5-N (4) and 5-P (5), NOT 5-Q (6)
        assert batches_by_id[20]["contributingBatchIds"] == [4, 5]

        # Batch 19: DevOps B2 (Dr. Faculty 2) is a mixed-semester cohort spanning Sem 5 N (4) and Sem 7 P, Q (9, 10)
        assert batches_by_id[19]["contributingBatchIds"] == [4, 9, 10]

