#include "overlap_engine.h"
#include <algorithm>
#include <iterator>

namespace elective {

std::set<std::string> computeSharedStudents(
    const std::set<std::string>& a,
    const std::set<std::string>& b)
{
    std::set<std::string> result;
    std::set_intersection(
        a.begin(), a.end(),
        b.begin(), b.end(),
        std::inserter(result, result.begin()));
    return result;
}

PairOverlap analyzePair(const CourseEnrollment& a, const CourseEnrollment& b)
{
    PairOverlap p;
    p.courseA = a.courseName;
    p.courseB = b.courseName;
    p.countA = a.studentCount;
    p.countB = b.studentCount;

    auto shared = computeSharedStudents(a.studentIds, b.studentIds);
    p.sharedCount = static_cast<int>(shared.size());

    // overlapPct = shared / min(countA, countB) * 100; 0.0 if either is 0
    int minCount = std::min(p.countA, p.countB);
    if (minCount > 0) {
        p.overlapPct = (static_cast<double>(p.sharedCount) / minCount) * 100.0;
    } else {
        p.overlapPct = 0.0;
    }

    // Status rules (strict):
    // UNKNOWN if either quality=="poor" OR count==0
    // CONFLICT if shared > 0
    // SAFE only if shared==0 AND both quality in {"good","partial"} AND both count > 0
    if (a.dataQuality == "poor" || b.dataQuality == "poor" ||
        a.studentCount == 0 || b.studentCount == 0) {
        p.status = CompatStatus::Unknown;
        if (a.studentCount == 0 || b.studentCount == 0) {
            p.warnings.push_back("One or both courses have zero enrolled students.");
        }
        if (a.dataQuality == "poor" || b.dataQuality == "poor") {
            p.warnings.push_back("One or both courses have poor data quality.");
        }
    } else if (p.sharedCount > 0) {
        p.status = CompatStatus::Conflict;
    } else {
        p.status = CompatStatus::Safe;
    }

    return p;
}

std::vector<PairOverlap> analyzeAllPairs(const std::vector<CourseEnrollment>& courses)
{
    std::vector<PairOverlap> results;
    results.reserve(courses.size() * (courses.size() - 1) / 2);
    for (std::size_t i = 0; i < courses.size(); ++i) {
        for (std::size_t j = i + 1; j < courses.size(); ++j) {
            results.push_back(analyzePair(courses[i], courses[j]));
        }
    }
    return results;
}

}  // namespace elective
