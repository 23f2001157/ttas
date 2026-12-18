"""
Benchmarking script for the Intelligent Semester-Aware Elective Compatibility & Bundling Engine.
Measures execution time and memory footprint across 100, 500, and 1,000 students.
"""

import os
import sys
import time
import random
from pathlib import Path

# Add project root to path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from elective_analyzer import (
    SectionEnrollment,
    CourseEnrollment,
    build_enrollment_indices,
    analyze_section_pairs,
    build_section_compatibility_graph,
    BundleFinder,
    score_bundle,
    ReportGenerator,
)


def generate_benchmark_dataset(num_students: int, num_offerings: int = 10, seed: int = 42):
    random.seed(seed)
    # Split students into Semester 5 (first half) and Semester 7 (second half)
    half = num_students // 2
    s5_pool = [f"2026_S5_{i:04d}" for i in range(1, half + 1)]
    s7_pool = [f"2026_S7_{i:04d}" for i in range(1, (num_students - half) + 1)]
    
    courses_info = [
        ("CS701", "DevOps", 7, ["Dr. Faculty 1", "Dr. Faculty 2"]),
        ("CS702", "Software Project Management", 7, ["Dr. Faculty 7", "Dr. Faculty 4"]),
        ("CS703", "Image Processing", 7, ["Dr. Faculty 16", "Dr. Faculty 5"]),
        ("CS704", "Responsible AI", 7, ["Dr. Faculty 8", "Dr. Faculty 10"]),
        ("CS501", "Business Analytics", 5, ["Dr. Faculty 10", "Dr. Faculty 2"]),
        ("CS502", "Digital Marketing", 5, ["Dr. Faculty 18", "Dr. Faculty 1"]),
    ]
    
    offerings = []
    sec_idx = 1
    for ccode, cname, sem, faculty_list in courses_info:
        pool = s7_pool if sem == 7 else s5_pool
        # Split pool across sections so sections of same course are disjoint
        pool_chunks = [pool[i::len(faculty_list)] for i in range(len(faculty_list))]
        for f_idx, fac in enumerate(faculty_list):
            if len(offerings) >= num_offerings:
                break
            
            chunk = pool_chunks[f_idx]
            # Take a randomized subset of that section's chunk
            k = max(5, int(len(chunk) * 0.8))
            chosen_students = set(random.sample(chunk, min(k, len(chunk))))
            
            sec_name = f"{cname} [B{f_idx+1} {fac}]"
            sec = SectionEnrollment(
                section_id=f"{ccode}_B{f_idx+1}",
                section_name=sec_name,
                course_name=cname,
                sheet_name="Student_Enrollments",
                source_path=f"{cname}.xlsx",
                faculty=fac,
                batch_label=f"B{f_idx+1}",
                semester=sem,
                student_ids=chosen_students,
                student_count=len(chosen_students),
                raw_student_count=len(chosen_students),
                data_quality="good",
                warnings=[],
                duplicate_ids=[],
                canonical_course_id=ccode,
                offering_id=f"{ccode}_B{f_idx+1}",
                cohort_type="SINGLE_SEMESTER",
                is_indivisible=True,
                semesters_present={sem},
            )
            offerings.append(sec)
            sec_idx += 1
    return offerings


def run_benchmark(num_students: int, num_offerings: int = 10):
    print(f"\n=======================================================")
    print(f" BENCHMARK: {num_students} Students, {num_offerings} Offerings")
    print(f"=======================================================")
    
    t_start = time.perf_counter()
    
    # 1. Dataset generation
    t0 = time.perf_counter()
    offerings = generate_benchmark_dataset(num_students, num_offerings)
    t_gen = time.perf_counter() - t0
    total_enrollments = sum(s.student_count for s in offerings)
    print(f"1. Layer 1 Ingestion: {len(offerings)} offerings, {total_enrollments} total enrollments generated in {t_gen*1000:.2f} ms")
    
    # 2. Inverted index construction
    t1 = time.perf_counter()
    indices = build_enrollment_indices(offerings)
    t_index = time.perf_counter() - t1
    print(f"2. Layer 2 Indexing: Inverted indices for {len(indices.offerings_by_student)} unique students built in {t_index*1000:.2f} ms")
    
    # 3. Pairwise student & faculty compatibility
    t2 = time.perf_counter()
    inventory = {"classrooms": [f"Room {i}" for i in range(1, 10)], "classroom_count": 9}
    pairs = analyze_section_pairs(offerings, resource_inventory=inventory)
    t_pairs = time.perf_counter() - t2
    safe_cnt = sum(1 for p in pairs if p.multidimensional_status == "FEASIBLE")
    student_conf_cnt = sum(1 for p in pairs if p.multidimensional_status == "STUDENT_CONFLICT")
    fac_conf_cnt = sum(1 for p in pairs if p.multidimensional_status == "FACULTY_COLLISION")
    multi_conf_cnt = sum(1 for p in pairs if p.multidimensional_status == "MULTIPLE_CONFLICTS")
    print(f"3. Layer 2 Compatibility: {len(pairs)} pairs analyzed in {t_pairs*1000:.2f} ms")
    print(f"   FEASIBLE: {safe_cnt} | STUDENT_CONFLICT: {student_conf_cnt} | FACULTY_COLLISION: {fac_conf_cnt} | MULTIPLE_CONFLICTS: {multi_conf_cnt}")
    
    # 4. Graph & Bron-Kerbosch maximal cliques
    t3 = time.perf_counter()
    graph = build_section_compatibility_graph(pairs)
    bf = BundleFinder(graph, max_cliques=1000)
    cliques = bf.find_maximal_cliques()
    t_cliques = time.perf_counter() - t3
    print(f"4. Layer 3 Maximal Cliques: {len(cliques)} maximal cliques generated in {t_cliques*1000:.2f} ms")
    
    # 5. Sub-bundle generation and scoring
    t4 = time.perf_counter()
    candidates = bf.find_bounded_candidates(max_size=4)
    sections_map = {s.section_name: s for s in offerings}
    for c in candidates:
        c["score"], c["ranking_reasons"] = score_bundle(c["courses"], sections_map)
    t_sub = time.perf_counter() - t4
    print(f"5. Layer 3 Sub-bundles & Scoring: {len(candidates)} candidate bundles scored in {t_sub*1000:.2f} ms")
    
    total_time = time.perf_counter() - t_start
    print(f"-------------------------------------------------------")
    print(f" TOTAL PIPELINE RUNTIME: {total_time*1000:.2f} ms ({total_time:.4f} s)")
    print(f"=======================================================\n")
    return {
        "num_students": num_students,
        "num_offerings": len(offerings),
        "total_enrollments": total_enrollments,
        "pairs_count": len(pairs),
        "feasible_pairs": safe_cnt,
        "maximal_cliques": len(cliques),
        "candidates": len(candidates),
        "total_ms": total_time * 1000,
    }


def main():
    results = []
    for count in [100, 500, 1000]:
        res = run_benchmark(count, num_offerings=12)
        results.append(res)
    
    print("\nSUMMARY TABLE:")
    print(f"{'Students':<10} | {'Offerings':<10} | {'Pairs':<8} | {'Cliques':<8} | {'Candidates':<10} | {'Runtime (ms)':<12}")
    print("-" * 72)
    for r in results:
        print(f"{r['num_students']:<10} | {r['num_offerings']:<10} | {r['pairs_count']:<8} | {r['maximal_cliques']:<8} | {r['candidates']:<10} | {r['total_ms']:<12.2f}")


if __name__ == "__main__":
    main()
