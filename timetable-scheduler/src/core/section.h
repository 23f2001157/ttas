#pragma once
#include <optional>
#include <set>
#include <string>
#include <vector>
#include "batch.h"
#include "course.h"
#include "slot.h"
#include "staff.h"

namespace core {

using SectionId = int;

struct RequiredBlock {
    int lengthInPeriods;
    bool isLab;
};

struct Section {
    SectionId id = -1;
    CourseId courseId = -1;
    BatchId batchId = -1;
    StaffId staffId = -1;
    StaffId labFacultyId = -1;
    StaffId labAssistantId = -1;

    std::vector<RequiredBlock> requiredBlocks;

    // One entry per requiredBlocks entry, same order. nullopt = not yet
    // assigned (distinguishes "unassigned" from a genuine Monday-period-0
    // assignment, which a raw Slot couldn't do).
    std::vector<std::optional<Slot>> assignedSlots;

    // Authoritative student enrollment roster (populated from elective analysis)
    std::set<std::string> studentIds;
    bool hasAuthoritativeRoster = false;
    std::string electiveSectionName;
};

}  // namespace core