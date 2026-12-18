#pragma once
#include <vector>
#include "enrollment_types.h"

namespace elective {

// Pure functions — no state, fully testable.

// Compute the intersection of two student-ID sets.
std::set<std::string> computeSharedStudents(
    const std::set<std::string>& a,
    const std::set<std::string>& b);

// Classify a single pair.
PairOverlap analyzePair(const CourseEnrollment& a, const CourseEnrollment& b);

// All pairwise analyses for a list of courses.
std::vector<PairOverlap> analyzeAllPairs(const std::vector<CourseEnrollment>& courses);

}  // namespace elective
