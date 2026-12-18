#pragma once
#include <map>
#include <set>
#include <string>
#include <vector>

namespace elective {

enum class CompatStatus { Safe, Conflict, Unknown };

struct CourseEnrollment {
    std::string courseId;
    std::string courseName;
    std::string sourcePath;
    std::set<std::string> studentIds;
    int studentCount = 0;
    std::string dataQuality;  // "good", "partial", "poor"
    std::vector<std::string> warnings;
    std::string faculty;
    std::string batchLabel;
    std::string cohortType = "SINGLE_SEMESTER";
    std::set<int> semestersPresent;
    std::map<std::string, int> studentSemesterMap;
    std::map<int, int> cohortBreakdown;
};

struct SemesterImpact {
    int semester = 0;
    int baselineOccupiedSlots = 0;
    int bundledOccupiedSlots = 0;
    int slotsSaved = 0;
    double slotReductionPct = 0.0;
};

struct PairOverlap {
    std::string courseA;
    std::string courseB;
    int countA = 0;
    int countB = 0;
    int sharedCount = 0;
    double overlapPct = 0.0;
    CompatStatus status = CompatStatus::Unknown;
    std::vector<std::string> warnings;
    std::string sectionA;
    std::string sectionB;
    int semA = 0;
    int semB = 0;
    std::string facultyA;
    std::string facultyB;
    std::string cohortTypeA = "SINGLE_SEMESTER";
    std::string cohortTypeB = "SINGLE_SEMESTER";
    std::vector<int> semestersPresentA;
    std::vector<int> semestersPresentB;
    std::vector<int> commonSemesters;
    std::vector<int> affectedSemesters;
    int totalUniqueSlotsSaved = 1;
    std::map<int, SemesterImpact> semesterImpact;
};

struct CompatBundle {
    int bundleId = 0;
    std::vector<std::string> courseNames;
    bool approved = false;
    std::string approvedAt;  // ISO timestamp when approved
};

}  // namespace elective
