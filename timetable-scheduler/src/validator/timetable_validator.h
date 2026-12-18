#pragma once

#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include "../core/dataset.h"
#include "../elective/elective_io.h"

namespace validator {

enum class ViolationType {
    UnassignedSession,
    FacultyCollision,
    BatchCollision,
    ClassroomCollision,
    LabRoomCollision,
    RoomCapacityUnsuitable,
    ClassroomStabilityViolation,
    SessionDurationBoundaryViolation,
    BundleMisalignment,
    BundleResourceCollision,
    StudentCollision,
};

struct Violation {
    ViolationType type;
    std::string message;
    int day = -1;
    int period = -1;
    core::SectionId sectionA = -1;
    core::SectionId sectionB = -1;
    core::StaffId staffId = -1;
    int roomId = -1;
    core::BatchId batchId = -1;
    std::string studentId;
};

struct ValidationResult {
    bool valid = true;
    std::vector<Violation> violations;
    int checkedSessions = 0;
    int checkedStaffHours = 0;
    int checkedRoomHours = 0;

    std::string summary() const;
};

// Independent Post-Solve Timetable Validator
// Verifies all hard constraints independently of the solver's internal search logic.
ValidationResult validateTimetable(
    const core::Dataset& dataset,
    const std::vector<elective::SameSlotConstraint>& bundleConstraints = {},
    const std::map<core::SectionId, std::set<std::string>>& sectionStudentEnrollments = {});

}  // namespace validator
