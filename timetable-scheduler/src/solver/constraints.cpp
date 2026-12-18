#include "constraints.h"
#include <iostream>
#include <unordered_set>
#include <unordered_map>
#include "../elective/elective_io.h"

namespace solver {

using core::Dataset;
using core::Day;
using core::LabRoom;
using core::RoomRequirement;
using core::Section;
using core::SectionId;
using core::Slot;

constexpr int FIRST_FLOOR_CAPACITY = 40;

std::vector<int> validPeriodStarts(int lengthInPeriods, bool isLab) {
    std::vector<int> starts;
    if (!isLab) {
        for (int p = 0; p <= 7; ++p) starts.push_back(p);
        return starts;
    }
    auto tryHalf = [&](int halfStart, int halfEnd) {
        for (int p = halfStart; p + lengthInPeriods - 1 <= halfEnd; ++p) {
            if (lengthInPeriods == 2 && halfStart == 0 && p == 1) continue;
            starts.push_back(p);
        }
    };
    tryHalf(0, 3);
    tryHalf(4, 7);
    return starts;
}

std::vector<Slot> generateDomain(const core::RequiredBlock& block) {
    std::vector<Slot> domain;
    static const Day days[] = {Day::Mon, Day::Tue, Day::Wed, Day::Thu, Day::Fri};
    for (Day day : days) {
        for (int start : validPeriodStarts(block.lengthInPeriods, block.isLab)) {
            domain.push_back(Slot{day, start, std::nullopt});
        }
    }
    return domain;
}

namespace {
LabRoom toSpecificRoom(RoomRequirement req) {
    switch (req) {
        case RoomRequirement::Ground: return LabRoom::Ground;
        case RoomRequirement::First:  return LabRoom::First;
        case RoomRequirement::Second: return LabRoom::Second;
        case RoomRequirement::Third:  return LabRoom::Third;
        default: return LabRoom::Ground;  // unreachable for Any
    }
}
}  // namespace

std::optional<LabRoom> pickFreeLabRoom(const Dataset& dataset, Day day, int startPeriod,
                                        int lengthInPeriods, SectionId excludeSectionId,
                                        RoomRequirement requirement, int studentCount) {
    std::vector<LabRoom> candidates;
    if (requirement == RoomRequirement::Any) {
        candidates = {LabRoom::Ground, LabRoom::Second, LabRoom::Third, LabRoom::First};
    } else {
        LabRoom specific = toSpecificRoom(requirement);
        candidates = {specific};
    }

    // One pass over every other lab block that overlaps [startPeriod, startPeriod+length)
    // on `day`, recording which lab rooms are taken. (Previously this rescanned all
    // sections once per candidate room and per period.)
    const int endPeriod = startPeriod + lengthInPeriods;  // exclusive
    bool busy[4] = {false, false, false, false};
    for (const auto& other : dataset.sections()) {
        if (other.id == excludeSectionId) continue;
        for (size_t i = 0; i < other.assignedSlots.size(); ++i) {
            if (!other.assignedSlots[i].has_value()) continue;
            const auto& otherSlot = other.assignedSlots[i].value();
            const auto& otherBlock = other.requiredBlocks[i];
            if (!otherBlock.isLab || otherSlot.day != day) continue;
            if (!otherSlot.room.has_value()) continue;
            if (otherSlot.period < endPeriod && startPeriod < otherSlot.period + otherBlock.lengthInPeriods) {
                busy[static_cast<int>(otherSlot.room.value())] = true;
            }
        }
    }

    for (LabRoom room : candidates) {
        if (!dataset.isLabAvailable(room)) continue;
        if (studentCount > 0 && dataset.labCapacity(room) < studentCount) continue;
        if (!busy[static_cast<int>(room)]) return room;
    }
    return std::nullopt;
}

std::optional<int> findBatchHomeClassroom(const Dataset& dataset, SectionId sectionId) {
    if (sectionId < 0) return std::nullopt;
    const Section* sec = nullptr;
    for (const auto& s : dataset.sections()) {
        if (s.id == sectionId) { sec = &s; break; }
    }
    if (!sec) return std::nullopt;
    core::BatchId rootB = dataset.rootBatch(sec->batchId);
    const auto& b = dataset.batch(rootB);
    if (!b.contributingBatchIds.empty() || b.semester == -1) {
        return std::nullopt; // Composite/elective batches are not fixed home batches
    }
    for (const auto& otherSec : dataset.sections()) {
        const int* found = nullptr;
        for (size_t i = 0; i < otherSec.assignedSlots.size(); ++i) {
            if (!otherSec.assignedSlots[i].has_value()) continue;
            if (otherSec.assignedSlots[i]->classroom.has_value()) {
                found = &otherSec.assignedSlots[i]->classroom.value();
                break;
            }
        }
        if (!found) continue;
        if (dataset.rootBatch(otherSec.batchId) != rootB) continue;
        return *found;
    }
    return std::nullopt;
}

std::optional<int> pickFreeClassroom(const Dataset& dataset, Day day, int startPeriod,
                                      int lengthInPeriods, SectionId excludeSectionId, int studentCount) {
    // Classrooms already booked by other sections during [startPeriod, startPeriod+length)
    // on `day`: computed once per call instead of rescanning every section per candidate room.
    const int endPeriod = startPeriod + lengthInPeriods;  // exclusive

    // Classroom list resolved once per call. Dataset::classroom(i)/isClassroomAvailable(i)/
    // classroomCapacityAt(i) each rescan every room, which made this function O(rooms^2).
    std::vector<const core::Room*> classrooms;
    for (const auto& r : dataset.rooms()) {
        if (r.kind == "classroom") classrooms.push_back(&r);
    }
    const size_t cCountAll = dataset.rooms().empty() ? dataset.classroomCountActual() : classrooms.size();
    const int defaultCap = dataset.classroomCapacity > 0 ? dataset.classroomCapacity : 80;

    std::vector<bool> busyRoom(cCountAll + 1, false);
    std::unordered_set<int> busyOutOfRange;
    for (const auto& other : dataset.sections()) {
        if (other.id == excludeSectionId) continue;
        for (size_t i = 0; i < other.assignedSlots.size(); ++i) {
            if (!other.assignedSlots[i].has_value()) continue;
            const auto& otherSlot = other.assignedSlots[i].value();
            if (otherSlot.day != day || !otherSlot.classroom.has_value()) continue;
            const auto& otherBlock = other.requiredBlocks[i];
            if (otherSlot.period < endPeriod && startPeriod < otherSlot.period + otherBlock.lengthInPeriods) {
                int r = otherSlot.classroom.value();
                if (r >= 0 && static_cast<size_t>(r) < busyRoom.size()) busyRoom[static_cast<size_t>(r)] = true;
                else busyOutOfRange.insert(r);
            }
        }
    }

    auto isRoomEligible = [&](int cand) {
        // Same answers as Dataset::isClassroomAvailable / classroomCapacityAt, without rescanning rooms.
        const core::Room* room = (cand >= 0 && static_cast<size_t>(cand) < classrooms.size()) ? classrooms[static_cast<size_t>(cand)] : nullptr;
        if (room && !room->available) return false;
        if (studentCount > 0) {
            int cap = room ? (room->capacity > 0 ? room->capacity : 80) : defaultCap;
            if (cap < 70 && studentCount > cap) return false;
            if (studentCount > cap + 20) return false;
        }
        if (cand >= 0 && static_cast<size_t>(cand) < busyRoom.size()) return !busyRoom[static_cast<size_t>(cand)];
        return busyOutOfRange.count(cand) == 0;
    };

    // If this section's batch already has a committed home classroom, prefer it strictly!
    auto homeRoom = findBatchHomeClassroom(dataset, excludeSectionId);
    if (homeRoom.has_value()) {
        if (isRoomEligible(homeRoom.value())) return homeRoom.value();

        // If there are fewer classrooms than home batches (pigeonhole constraint),
        // strict 1-to-1 dedicated rooms are mathematically impossible when batches overlap in time.
        // In that case, allow assigning another available eligible classroom so scheduling succeeds!
        int homeBatchCount = 0;
        for (const auto& b : dataset.batches()) {
            if (b.semester >= 0 && b.contributingBatchIds.empty()) homeBatchCount++;
        }
        int cCount = static_cast<int>(cCountAll);
        if (cCount < homeBatchCount) {
            for (int candidate = 0; candidate < cCount; ++candidate) {
                if (isRoomEligible(candidate)) return candidate;
            }
        }
        return std::nullopt; // Stable room not free/eligible at this slot -> slot is illegal
    }

    int cCount = static_cast<int>(cCountAll);
    std::vector<bool> roomUsedAsHome(cCount, false);
    {
        // One pass over the sections: the home classroom of a (non-composite)
        // root batch is the first classroom found on any of its assigned blocks.
        // This yields exactly the rooms findBatchHomeClassroom() would report
        // for every section, without rescanning all sections once per section
        // (that O(sections^2) rescan was ~90% of solve time).
        std::unordered_map<core::BatchId, int> firstRoomByRoot;
        for (const auto& otherSec : dataset.sections()) {
            // Only sections that already hold a classroom matter; look that up first so the
            // (hash-based) root-batch resolution is skipped for every unassigned section.
            const int* found = nullptr;
            for (const auto& slotOpt : otherSec.assignedSlots) {
                if (slotOpt.has_value() && slotOpt->classroom.has_value()) {
                    found = &slotOpt->classroom.value();
                    break;
                }
            }
            if (!found) continue;
            firstRoomByRoot.emplace(dataset.rootBatch(otherSec.batchId), *found);
        }
        for (const auto& [rootB, room] : firstRoomByRoot) {
            const auto& rb = dataset.batch(rootB);
            if (!rb.contributingBatchIds.empty() || rb.semester == -1) continue;  // composite: no home room
            if (room >= 0 && room < cCount) roomUsedAsHome[room] = true;
        }
    }

    for (int candidate = 0; candidate < cCount; ++candidate) {
        if (!roomUsedAsHome[candidate] && isRoomEligible(candidate)) return candidate;
    }

    // If all rooms are claimed, allow non-overlapping reuse by different batches
    for (int candidate = 0; candidate < cCount; ++candidate) {
        if (isRoomEligible(candidate)) return candidate;
    }

    return std::nullopt;
}

bool isSlotLegal(const Dataset& dataset, const Section& section, size_t blockIndex, const Slot& slot,
                 const std::vector<elective::SameSlotConstraint>& bundleConstraints) {
    const auto& block = section.requiredBlocks[blockIndex];
    const auto& ourBatches = dataset.occupiedBatches(section.batchId);

    auto overlaps = [](const std::vector<core::BatchId>& a, const std::vector<core::BatchId>& b) {
        for (auto x : a) for (auto y : b) if (x == y) return true;
        return false;
    };
    auto contains = [](const std::vector<core::BatchId>& v, core::BatchId x) {
        for (auto e : v) if (e == x) return true;
        return false;
    };

    // The checks below do not depend on *which* overlapping period triggers them, so a
    // single interval-overlap test per existing block replaces the old per-period rescan
    // (same outcome, 1-4x fewer passes over every section).
    const int candEndExcl = slot.period + block.lengthInPeriods;
    {
        for (const auto& other : dataset.sections()) {
            for (size_t i = 0; i < other.assignedSlots.size(); ++i) {
                if (!other.assignedSlots[i].has_value()) continue;
                if (other.id == section.id && i == blockIndex) continue;

                const auto& otherSlot = other.assignedSlots[i].value();
                const auto& otherBlock = other.requiredBlocks[i];
                if (otherSlot.day != slot.day) continue;

                if (!(otherSlot.period < candEndExcl && slot.period < otherSlot.period + otherBlock.lengthInPeriods)) continue;

                // Two blocks of the very same section can never run at once,
                // whatever bundle/roster exemptions or staff data say.
                if (other.id == section.id) return false;

                const auto& theirBatches = dataset.occupiedBatches(other.batchId);
                if (overlaps(ourBatches, theirBatches)) {
                    bool sameBundle = false;
                    for (const auto& bc : bundleConstraints) {
                        bool hasSec = false, hasOther = false;
                        for (int sid : bc.sectionIds) {
                            if (sid == section.id) hasSec = true;
                            if (sid == other.id) hasOther = true;
                        }
                        if (hasSec && hasOther) {
                            sameBundle = true;
                            break;
                        }
                    }
                    if (!sameBundle) {
                        if (section.hasAuthoritativeRoster && other.hasAuthoritativeRoster) {
                            bool hasStudentConflict = false;
                            for (const auto& sid : section.studentIds) {
                                if (other.studentIds.count(sid)) {
                                    hasStudentConflict = true;
                                    break;
                                }
                            }
                            if (hasStudentConflict) return false;
                        } else {
                            return false;
                        }
                    }
                }

                auto sameStaff = [](core::StaffId a, core::StaffId b) { return a != -1 && a == b; };
                core::StaffId ourPrimary = block.isLab ? (section.labFacultyId >= 0 ? section.labFacultyId : section.staffId) : section.staffId;
                core::StaffId ourSecondary = block.isLab ? section.labAssistantId : -1;
                core::StaffId theirPrimary = otherBlock.isLab ? (other.labFacultyId >= 0 ? other.labFacultyId : other.staffId) : other.staffId;
                core::StaffId theirSecondary = otherBlock.isLab ? other.labAssistantId : -1;
                if (sameStaff(ourPrimary, theirPrimary)) return false;
                if (sameStaff(ourPrimary, theirSecondary)) return false;
                if (sameStaff(ourSecondary, theirPrimary)) return false;
                if (sameStaff(ourSecondary, theirSecondary)) return false;
            }
        }
    }

    // --- lab room feasibility ---
    if (block.isLab) {
        int studentCount = dataset.batch(section.batchId).studentCount;
        auto requirement = dataset.course(section.courseId).requiredRoom;
        if (requirement == core::RoomRequirement::Class) {
            auto classroom = pickFreeClassroom(dataset, slot.day, slot.period, block.lengthInPeriods,
                                                section.id, studentCount);
            if (!classroom.has_value()) return false;
        } else {
            auto room = pickFreeLabRoom(dataset, slot.day, slot.period, block.lengthInPeriods,
                                         section.id, requirement, studentCount);
            if (!room.has_value()) return false;
        }
    }

    // --- classroom feasibility (theory only) ---
    if (!block.isLab) {
        int studentCount = dataset.batch(section.batchId).studentCount;
        auto classroom = pickFreeClassroom(dataset, slot.day, slot.period, block.lengthInPeriods, section.id, studentCount);
        if (!classroom.has_value()) return false;
    }

    // --- same-section, same-day clustering (max 2 sessions/day, no back-to-back) ---
    {
        int sameDaySessionCount = 0;
        int candStart = slot.period;
        int candEnd = slot.period + block.lengthInPeriods - 1;
        for (size_t i = 0; i < section.assignedSlots.size(); ++i) {
            if (i == blockIndex || !section.assignedSlots[i].has_value()) continue;
            const auto& otherSlot = section.assignedSlots[i].value();
            if (otherSlot.day != slot.day) continue;
            ++sameDaySessionCount;
            const auto& otherBlock = section.requiredBlocks[i];
            int otherStart = otherSlot.period;
            int otherEnd = otherSlot.period + otherBlock.lengthInPeriods - 1;
            if (candStart == otherEnd + 1 || otherStart == candEnd + 1) return false;
        }
        if (sameDaySessionCount >= 2) return false;
    }

    // --- at most one 4-hour lab per day for the same core home batch ---
    if (block.isLab && block.lengthInPeriods >= 4) {
        for (core::BatchId homeBatch : ourBatches) {
            for (const auto& other : dataset.sections()) {
                if (other.id == section.id) continue;
                const auto& theirBatches = dataset.occupiedBatches(other.batchId);
                if (!contains(theirBatches, homeBatch)) continue;
                for (size_t i = 0; i < other.assignedSlots.size(); ++i) {
                    if (!other.assignedSlots[i].has_value()) continue;
                    if (other.assignedSlots[i]->day != slot.day) continue;
                    if (other.requiredBlocks[i].isLab && other.requiredBlocks[i].lengthInPeriods >= 4) return false;
                }
            }
        }
    }

    // --- same staff cannot be in two places at the same time is already checked in interval overlap above ---

    return true;
}

std::vector<CollisionPair> findCollisionPairs(const Dataset& dataset,
                                              const std::vector<elective::SameSlotConstraint>& bundleConstraints) {
    std::vector<CollisionPair> pairs;
    const auto& sections = dataset.sections();

    for (size_t a = 0; a < sections.size(); ++a) {
        for (size_t ai = 0; ai < sections[a].assignedSlots.size(); ++ai) {
            if (!sections[a].assignedSlots[ai].has_value()) continue;
            const auto& slotA = sections[a].assignedSlots[ai].value();
            const auto& blockA = sections[a].requiredBlocks[ai];
            auto batchesA = dataset.occupiedBatches(sections[a].batchId);

            for (size_t b = a; b < sections.size(); ++b) {
                size_t biStart = (b == a) ? ai + 1 : 0;
                for (size_t bi = biStart; bi < sections[b].assignedSlots.size(); ++bi) {
                    if (!sections[b].assignedSlots[bi].has_value()) continue;
                    const auto& slotB = sections[b].assignedSlots[bi].value();
                    const auto& blockB = sections[b].requiredBlocks[bi];
                    if (slotA.day != slotB.day) continue;

                    bool timeOverlaps = false;
                    for (int oa = 0; oa < blockA.lengthInPeriods && !timeOverlaps; ++oa)
                        for (int ob = 0; ob < blockB.lengthInPeriods; ++ob)
                            if (slotA.period + oa == slotB.period + ob) { timeOverlaps = true; break; }
                    if (!timeOverlaps) continue;

                    std::string reason;
                    auto batchesB = dataset.occupiedBatches(sections[b].batchId);
                    bool sameBundle = false;
                    for (const auto& bc : bundleConstraints) {
                        bool hasA = false, hasB = false;
                        for (int sid : bc.sectionIds) {
                            if (sid == sections[a].id) hasA = true;
                            if (sid == sections[b].id) hasB = true;
                        }
                        if (hasA && hasB) { sameBundle = true; break; }
                    }
                    if (!sameBundle) {
                        if (sections[a].hasAuthoritativeRoster && sections[b].hasAuthoritativeRoster) {
                            bool hasStudentOverlap = false;
                            for (const auto& sid : sections[a].studentIds) {
                                if (sections[b].studentIds.count(sid)) {
                                    hasStudentOverlap = true;
                                    break;
                                }
                            }
                            if (hasStudentOverlap) reason = "student conflict";
                        } else {
                            for (auto x : batchesA) for (auto y : batchesB) if (x == y) reason = "same batch";
                        }
                    }

                    auto sameStaff = [](core::StaffId x, core::StaffId y) { return x != -1 && x == y; };
                    core::StaffId aPrimary = blockA.isLab ? (sections[a].labFacultyId >= 0 ? sections[a].labFacultyId : sections[a].staffId) : sections[a].staffId;
                    core::StaffId aSecondary = blockA.isLab ? sections[a].labAssistantId : -1;
                    core::StaffId bPrimary = blockB.isLab ? (sections[b].labFacultyId >= 0 ? sections[b].labFacultyId : sections[b].staffId) : sections[b].staffId;
                    core::StaffId bSecondary = blockB.isLab ? sections[b].labAssistantId : -1;
                    if (reason.empty() && (sameStaff(aPrimary, bPrimary) || sameStaff(aPrimary, bSecondary) ||
                                            sameStaff(aSecondary, bPrimary) || sameStaff(aSecondary, bSecondary)))
                        reason = "same staff";

                    if (reason.empty() && blockA.isLab && blockB.isLab &&
                        slotA.room.has_value() && slotB.room.has_value() && slotA.room.value() == slotB.room.value())
                        reason = "same lab room";

                    if (reason.empty() && !blockA.isLab && !blockB.isLab &&
                        slotA.classroom.has_value() && slotB.classroom.has_value() &&
                        slotA.classroom.value() == slotB.classroom.value())
                        reason = "same classroom";

                    if (!reason.empty()) {
                        pairs.push_back(CollisionPair{
                            {sections[a].id, static_cast<int>(ai)},
                            {sections[b].id, static_cast<int>(bi)},
                            reason
                        });
                    }
                }
            }
        }
    }
    return pairs;
}

}  // namespace solver