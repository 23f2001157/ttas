#!/usr/bin/env python3
"""
run_benchmarks.py — Profiling and benchmark runner for the elective compatibility analyzer.

Measures stage-by-stage execution time, peak memory usage, and result metrics across:
  - Small (100 students, 6 offerings)
  - Medium (1,000 students, 15 offerings)
  - Large (5,000 students, 30 offerings)
  - Heavy (10,000 students, 40 offerings)
  - Real dataset (12 files in Elective_Enrollment/)

Outputs benchmark results to JSON and prints a formatted summary table.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import tracemalloc
from pathlib import Path
from typing import Any, Dict, List

REPO = Path(__file__).resolve().parents[2]  # timetable-scheduler/
sys.path.insert(0, str(REPO / "tools" / "ingest"))

from elective_analyzer import (
    BundleFinder,
    CourseEnrollment,
    OverlapEngine,
    ReportGenerator,
    WorkbookImporter,
    analyze_section_pairs,
    build_section_compatibility_graph,
    discover_workbooks,
)
from generate_test_datasets import generate_profile


def benchmark_pipeline(input_paths: List[str], output_dir: str, name: str) -> Dict[str, Any]:
    """Execute each pipeline stage individually and record execution time and memory."""
    os.makedirs(output_dir, exist_ok=True)
    tracemalloc.start()
    total_start = time.perf_counter()

    timings = {}
    metrics = {
        "dataset_name": name,
        "input_files_count": len(input_paths),
    }

    # Stage 1: Workbook reading & parsing (Import)
    s1_start = time.perf_counter()
    importer = WorkbookImporter()
    import_results = []
    all_enrollments = []
    all_sections = []
    total_raw_rows = 0

    for path in input_paths:
        res = importer.import_file(path, worksheet_handling="combine")
        import_results.append(res)
        for ce in res.courses:
            all_enrollments.append(ce)
            total_raw_rows += ce.raw_student_count
            all_sections.extend(ce.sections)

    s1_time = time.perf_counter() - s1_start
    timings["1_import_and_parse"] = round(s1_time, 4)
    metrics["total_enrollment_rows"] = total_raw_rows
    metrics["courses_count"] = len(all_enrollments)
    metrics["sections_count"] = len(all_sections)

    # Stage 2: Pairwise overlap analysis (Canonical Course level)
    s2_start = time.perf_counter()
    canonical_map = {}
    for ce in all_enrollments:
        cid = ce.course_id or ce.course_name
        cname = ce.course_name.split(" [")[0].strip()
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
            canonical_map[cid].student_ids.update(ce.student_ids)
            canonical_map[cid].student_count = len(canonical_map[cid].student_ids)
            canonical_map[cid].raw_student_count += ce.raw_student_count
            canonical_map[cid].sections.extend(ce.sections)
    canonical_enrollments = list(canonical_map.values())
    engine = OverlapEngine(canonical_enrollments)
    pairs = engine.pairwise_overlap()
    s2_time = time.perf_counter() - s2_start
    timings["2_course_pairwise_overlap"] = round(s2_time, 4)

    metrics["course_pairs_count"] = len(pairs)
    metrics["course_safe_pairs"] = sum(1 for p in pairs if p.status == "SAFE")
    metrics["course_conflict_pairs"] = sum(1 for p in pairs if p.status == "CONFLICT")
    metrics["course_unknown_pairs"] = sum(1 for p in pairs if p.status == "UNKNOWN")

    # Stage 3: Compatibility graph construction (Course level)
    s3_start = time.perf_counter()
    graph = engine.build_compatibility_graph()
    s3_time = time.perf_counter() - s3_start
    timings["3_course_graph_construction"] = round(s3_time, 4)
    metrics["course_graph_nodes"] = len(graph)
    metrics["course_graph_edges"] = sum(len(v) for v in graph.values()) // 2

    # Stage 4: Maximal clique generation (Course level)
    s4_start = time.perf_counter()
    bf = BundleFinder(graph)
    course_cliques = bf.find_all_cliques(max_size=10)
    s4_time = time.perf_counter() - s4_start
    timings["4_course_bron_kerbosch"] = round(s4_time, 4)
    metrics["course_cliques_count"] = len(course_cliques)

    # Stage 5: Section-level pairwise overlap
    s5_start = time.perf_counter()
    sec_pairs = analyze_section_pairs(all_sections) if all_sections else []
    s5_time = time.perf_counter() - s5_start
    timings["5_section_pairwise_overlap"] = round(s5_time, 4)
    metrics["section_pairs_count"] = len(sec_pairs)
    metrics["section_safe_pairs"] = sum(1 for p in sec_pairs if p.status == "SAFE")
    metrics["section_feasible_pairs"] = sum(
        1 for p in sec_pairs if p.multidimensional_status == "FEASIBLE"
    )

    # Stage 6: Section-level graph & clique generation
    s6_start = time.perf_counter()
    sec_graph = build_section_compatibility_graph(sec_pairs) if sec_pairs else {}
    sec_bf = BundleFinder(sec_graph) if sec_graph else None
    sec_cliques = sec_bf.find_maximal_cliques(max_size=10) if sec_bf else []
    s6_time = time.perf_counter() - s6_start
    timings["6_section_graph_and_cliques"] = round(s6_time, 4)
    metrics["section_cliques_count"] = len(sec_cliques)

    # Stage 7: Report serialization and disk write
    s7_start = time.perf_counter()
    rg = ReportGenerator()
    pairs_map = {}
    for p in pairs:
        pairs_map[(p.course_a, p.course_b)] = p
        pairs_map[(p.course_b, p.course_a)] = p
    sec_pairs_map = {}
    for sp in sec_pairs:
        sec_pairs_map[(sp.section_a, sp.section_b)] = sp
        sec_pairs_map[(sp.section_b, sp.section_a)] = sp
    sections_map = {s.section_name: s for s in all_sections}
    enrollments_map = {e.course_name: e for e in canonical_enrollments}

    rg.write_enrollments_json(all_enrollments, output_dir)
    rg.write_pair_report_csv(pairs, output_dir)
    rg.write_overlap_matrix_csv(pairs, canonical_enrollments, output_dir)
    if sec_pairs:
        rg.write_section_pair_report_csv(sec_pairs, output_dir)
        rg.write_section_overlap_matrix_csv(sec_pairs, all_sections, output_dir)
    rg.write_bundles_json(
        course_cliques,
        pairs_map,
        enrollments_map,
        output_dir,
        section_cliques=sec_cliques,
        section_pairs_map=sec_pairs_map,
        sections_map=sections_map,
        is_truncated=(bf.was_truncated or (sec_bf.was_truncated if sec_bf else False)),
        max_cliques=bf.max_cliques,
    )
    rg.write_validation_report_csv(import_results, output_dir)
    rg.ensure_approved_bundles_json(output_dir)

    s7_time = time.perf_counter() - s7_start
    timings["7_serialization_and_io"] = round(s7_time, 4)

    total_time = time.perf_counter() - total_start
    current_mem, peak_mem = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    timings["total_runtime"] = round(total_time, 4)
    metrics["peak_memory_mb"] = round(peak_mem / (1024 * 1024), 2)
    metrics["timings_seconds"] = timings

    return metrics


def run_all_benchmarks(base_temp_dir: Path) -> List[Dict[str, Any]]:
    """Runs benchmarks across real and synthetic datasets."""
    results = []

    # 1. Real Elective_Enrollment dataset
    real_dir = Path("Elective_Enrollment")
    if real_dir.exists():
        real_files = discover_workbooks(str(real_dir))
        if real_files:
            print("\n==========================================")
            print(f"BENCHMARK: Real Dataset ({len(real_files)} files)")
            print("==========================================")
            out_real = str(base_temp_dir / "bench_real")
            m_real = benchmark_pipeline(real_files, out_real, "Real_Dataset_12_Files")
            results.append(m_real)

    # Synthetic profiles
    bench_configs = [
        ("small", 100, 6),
        ("medium", 1000, 15),
        ("large", 5000, 30),
        ("heavy", 10000, 40),
    ]

    for p_name, n_students, n_offerings in bench_configs:
        print("\n==========================================")
        print(f"BENCHMARK: Synthetic Profile '{p_name}' ({n_students} students, {n_offerings} offerings)")
        print("==========================================")
        p_dir = base_temp_dir / f"dataset_{p_name}"
        generate_profile(p_name, p_dir, max_students=n_students)
        files = discover_workbooks(str(p_dir))
        out_bench = str(base_temp_dir / f"bench_{p_name}")
        m_synth = benchmark_pipeline(files, out_bench, f"Synthetic_{p_name}")
        results.append(m_synth)

    return results


def print_summary_table(results: List[Dict[str, Any]]) -> None:
    """Print ASCII comparison table of all benchmark results."""
    print("\n" + "=" * 105)
    print(f"{'ELECTIVE ANALYZER PERFORMANCE BENCHMARK SUMMARY':^105}")
    print("=" * 105)
    header = (
        f"{'Dataset / Profile':<25} | {'Students':<8} | {'Courses':<8} | "
        f"{'Pairs':<8} | {'Safe':<6} | {'Bundles':<8} | {'Peak MB':<8} | {'Total Sec':<10}"
    )
    print(header)
    print("-" * 105)
    for r in results:
        # Approximate students from total rows / 2 or rows
        tot_rows = r.get("total_enrollment_rows", 0)
        tot_courses = r.get("courses_count", 0)
        pairs_cnt = r.get("course_pairs_count", 0)
        safe_cnt = r.get("course_safe_pairs", 0)
        bundles_cnt = r.get("course_cliques_count", 0) + r.get("section_cliques_count", 0)
        peak_mb = r.get("peak_memory_mb", 0.0)
        tot_sec = r["timings_seconds"]["total_runtime"]
        line = (
            f"{r['dataset_name']:<25} | {tot_rows:<8} | {tot_courses:<8} | "
            f"{pairs_cnt:<8} | {safe_cnt:<6} | {bundles_cnt:<8} | {peak_mb:<8.2f} | {tot_sec:<10.3f}"
        )
        print(line)
    print("=" * 105)

    print("\nSTAGE BREAKDOWN (Seconds):")
    stage_header = f"{'Dataset':<25} | {'Import':<8} | {'Pairs':<8} | {'Graph':<8} | {'Clique':<8} | {'SecPairs':<8} | {'SecCliq':<8} | {'I/O':<8}"
    print(stage_header)
    print("-" * 105)
    for r in results:
        t = r["timings_seconds"]
        s_line = (
            f"{r['dataset_name']:<25} | "
            f"{t.get('1_import_and_parse', 0):<8.3f} | "
            f"{t.get('2_course_pairwise_overlap', 0):<8.3f} | "
            f"{t.get('3_course_graph_construction', 0):<8.3f} | "
            f"{t.get('4_course_bron_kerbosch', 0):<8.3f} | "
            f"{t.get('5_section_pairwise_overlap', 0):<8.3f} | "
            f"{t.get('6_section_graph_and_cliques', 0):<8.3f} | "
            f"{t.get('7_serialization_and_io', 0):<8.3f}"
        )
        print(s_line)
    print("=" * 105)


def main():
    parser = argparse.ArgumentParser(description="Run elective analyzer benchmarks")
    parser.add_argument(
        "--output-json",
        default="/tmp/elective_audit_benchmark_results.json",
        help="Path to output JSON summary",
    )
    args = parser.parse_args()

    base_temp = Path("/tmp/elective_audit_runner")
    base_temp.mkdir(parents=True, exist_ok=True)

    results = run_all_benchmarks(base_temp)
    print_summary_table(results)

    with open(args.output_json, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)
    print(f"\nSaved benchmark metrics to: {args.output_json}")


if __name__ == "__main__":
    main()
