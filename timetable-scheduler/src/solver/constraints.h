#pragma once
#include <optional>
#include <vector>
#include<set>
#include <utility>
#include <string>
#include "../core/dataset.h"
#include "../core/slot.h"
#include "../elective/elective_io.h"

namespace solver {

std::vector<int> validPeriodStarts(int lengthInPeriods, bool isLab);
std::vector<core::Slot> generateDomain(const core::RequiredBlock& block);

bool isSlotLegal(const core::Dataset& dataset, const core::Section& section,
                  size_t blockIndex, const core::Slot& slot,
                  const std::vector<elective::SameSlotConstraint>& bundleConstraints = {});

// Finds a lab room satisfying `requirement` (or any capacity-appropriate
// free room, if Any) for the given day/period window, excluding
// excludeSectionId's own existing bookings. studentCount gates whether
// the First floor (capacity < 40) is even eligible. Returns nullopt if
// no valid room is free — including the case where the specific
// requirement itself can't hold this many students.
std::optional<core::LabRoom> pickFreeLabRoom(const core::Dataset& dataset, core::Day day,
                                              int startPeriod, int lengthInPeriods,
                                              core::SectionId excludeSectionId,
                                              core::RoomRequirement requirement,
                                              int studentCount);

std::optional<int> findBatchHomeClassroom(const core::Dataset& dataset, core::SectionId sectionId);

std::optional<int> pickFreeClassroom(const core::Dataset& dataset, core::Day day, int startPeriod,
                                      int lengthInPeriods, core::SectionId excludeSectionId,
                                      int studentCount = 0);

struct CollisionEndpoint {
    core::SectionId sectionId;
    int blockIndex;
};

struct CollisionPair {
    CollisionEndpoint a;
    CollisionEndpoint b;
    std::string reason;  // "same batch" / "same staff" / "same lab room" / "same classroom"
};

// Full pairwise collision detail — powers both the red highlight and the
// "colliding with X because Y" hover tooltips / summary bar.
std::vector<CollisionPair> findCollisionPairs(const core::Dataset& dataset,
                                              const std::vector<elective::SameSlotConstraint>& bundleConstraints = {});

}  // namespace solver