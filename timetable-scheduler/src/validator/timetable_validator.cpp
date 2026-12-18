#include "timetable_validator.h"

#include <algorithm>
#include <sstream>

namespace validator {

namespace {

const char* dayName(int d) {
    static const char* names[] = {"Mon", "Tue", "Wed", "Thu", "Fri"};
    if (d >= 0 && d < 5) return names[d];
    return "UnknownDay";
}

const char* labRoomName(core::LabRoom r) {
    switch (r) {
        case core::LabRoom::Ground: return "Ground";
        case core::LabRoom::First:  return "First";
        case core::LabRoom::Second: return "Second";
        case core::LabRoom::Third:  return "Third";
    }
    return "UnknownLab";
}

}  // namespace

std::string ValidationResult::summary() const {
    std::ostringstream ss;
    if (valid) {
        ss << "Validation PASSED (0 violations). Checked " << checkedSessions
           << " sessions, " << checkedStaffHours << " staff-hours, "
           << checkedRoomHours << " room-hours.";
    } else {
        ss << "Validation FAILED with " << violations.size() << " violation(s):\n";
        for (size_t i = 0; i < violations.size(); ++i) {
            ss << "  [" << (i + 1) << "] " << violations[i].message << "\n";
        }
    }
    return ss.str();
}

ValidationResult validateTimetable(
    const core::Dataset& dataset,
    const std::vector<elective::SameSlotConstraint>& bundleConstraints,
    const std::map<core::SectionId, std::set<std::string>>& sectionStudentEnrollments) {

    ValidationResult result;
    result.valid = true;

    // Trackers indexed by [day][period]
    struct StaffOccupant {
        core::SectionId secId;
        size_t blockIdx;
        core::StaffId staffId;
        std::string role;
    };
    std::vector<StaffOccupant> staffGrid[5][8];

    struct BatchOccupant {
        core::SectionId secId;
        size_t blockIdx;
        core::BatchId batchId;
    };
    std::vector<BatchOccupant> batchGrid[5][8];

    struct RoomOccupant {
        core::SectionId secId;
        size_t blockIdx;
        int roomId;
    };
    std::vector<RoomOccupant> roomGrid[5][8];

    struct LabOccupant {
        core::SectionId secId;
        size_t blockIdx;
        core::LabRoom room;
    };
    std::vector<LabOccupant> labGrid[5][8];

    struct StudentOccupant {
        core::SectionId secId;
        size_t blockIdx;
        std::string studentId;
    };
    std::vector<StudentOccupant> studentGrid[5][8];

    // For classroom stability: batchId -> set of assigned classrooms
    std::map<core::BatchId, std::set<int>> batchTheoryRooms;

    // 1. Inspect every section and block
    for (const auto& sec : dataset.sections()) {
        const auto& course = dataset.course(sec.courseId);
        const auto& batch = dataset.batch(sec.batchId);
        auto occBatches = dataset.occupiedBatches(sec.batchId);

        for (size_t bIdx = 0; bIdx < sec.requiredBlocks.size(); ++bIdx) {
            result.checkedSessions++;
            const auto& block = sec.requiredBlocks[bIdx];

            if (bIdx >= sec.assignedSlots.size() || !sec.assignedSlots[bIdx].has_value()) {
                result.valid = false;
                result.violations.push_back({
                    ViolationType::UnassignedSession,
                    "Section " + std::to_string(sec.id) + " (" + course.code +
                    ") block " + std::to_string(bIdx) + " is unassigned.",
                    -1, -1, sec.id, -1, sec.staffId, -1, sec.batchId
                });
                continue;
            }

            const auto& slot = *sec.assignedSlots[bIdx];
            int day = static_cast<int>(slot.day);
            int startPeriod = slot.period;
            int length = block.lengthInPeriods;

            // Boundary checks
            if (day < 0 || day >= 5 || startPeriod < 0 || startPeriod + length > 8) {
                result.valid = false;
                result.violations.push_back({
                    ViolationType::SessionDurationBoundaryViolation,
                    "Section " + std::to_string(sec.id) + " (" + course.code +
                    ") out of bounds: day=" + std::to_string(day) +
                    " period=" + std::to_string(startPeriod) +
                    " length=" + std::to_string(length),
                    day, startPeriod, sec.id, -1, sec.staffId, -1, sec.batchId
                });
                continue;
            }

            // Break and lunch straddle checks for labs
            if (block.isLab) {
                if (length == 2) {
                    if (startPeriod == 1) {
                        result.valid = false;
                        result.violations.push_back({
                            ViolationType::SessionDurationBoundaryViolation,
                            "Section " + std::to_string(sec.id) + " 2-period lab straddles short break at start=1",
                            day, startPeriod, sec.id, -1, sec.staffId, -1, sec.batchId
                        });
                    } else if (startPeriod == 3) {
                        result.valid = false;
                        result.violations.push_back({
                            ViolationType::SessionDurationBoundaryViolation,
                            "Section " + std::to_string(sec.id) + " 2-period lab straddles lunch break at start=3",
                            day, startPeriod, sec.id, -1, sec.staffId, -1, sec.batchId
                        });
                    }
                } else if (length == 4) {
                    if (startPeriod != 0 && startPeriod != 4) {
                        result.valid = false;
                        result.violations.push_back({
                            ViolationType::SessionDurationBoundaryViolation,
                            "Section " + std::to_string(sec.id) + " 4-period lab must start at 0 or 4, got " +
                            std::to_string(startPeriod),
                            day, startPeriod, sec.id, -1, sec.staffId, -1, sec.batchId
                        });
                    }
                }

                // Lab room checks
                if (course.requiredRoom == core::RoomRequirement::Class) {
                    if (!slot.classroom.has_value()) {
                        result.valid = false;
                        result.violations.push_back({
                            ViolationType::RoomCapacityUnsuitable,
                            "Section " + std::to_string(sec.id) + " (" + course.code +
                            ") is a class-allotted lab but has no classroom assigned.",
                            day, startPeriod, sec.id, -1, sec.staffId, -1, sec.batchId
                        });
                    } else {
                        int cRoom = *slot.classroom;
                        int cCount = static_cast<int>(dataset.classroomCountActual());
                        if (cRoom < 0 || cRoom >= cCount) {
                            result.valid = false;
                            result.violations.push_back({
                                ViolationType::RoomCapacityUnsuitable,
                                "Classroom " + std::to_string(cRoom) + " out of valid bounds [0, " +
                                std::to_string(cCount > 0 ? cCount - 1 : 0) + "]",
                                day, startPeriod, sec.id, -1, -1, cRoom, sec.batchId
                            });
                        } else {
                            // Check classroom availability
                            if (!dataset.isClassroomAvailable(cRoom)) {
                                result.valid = false;
                                result.violations.push_back({
                                    ViolationType::RoomCapacityUnsuitable,
                                    "Classroom " + dataset.classroomName(cRoom) + " is marked unavailable",
                                    day, startPeriod, sec.id, -1, -1, cRoom, sec.batchId
                                });
                            }
                            // Check classroom capacity
                            int cCap = dataset.classroomCapacityAt(cRoom);
                            if ((cCap < 70 && batch.studentCount > cCap) || batch.studentCount > cCap + 20) {
                                result.valid = false;
                                result.violations.push_back({
                                    ViolationType::RoomCapacityUnsuitable,
                                    "Batch " + batch.label + " has " + std::to_string(batch.studentCount) +
                                    " students, exceeding " + dataset.classroomName(cRoom) + " capacity (" +
                                    std::to_string(cCap) + " seats)",
                                    day, startPeriod, sec.id, -1, -1, cRoom, sec.batchId
                                });
                            }
                        }

                        // Track for classroom stability (home batches only)
                        core::BatchId rootBid = dataset.rootBatch(sec.batchId);
                        if (dataset.batch(rootBid).semester >= 0) {
                            batchTheoryRooms[rootBid].insert(cRoom);
                        }

                        // Classroom collision
                        for (int p = startPeriod; p < startPeriod + length; ++p) {
                            result.checkedRoomHours++;
                            for (const auto& occ : roomGrid[day][p]) {
                                if (occ.roomId == cRoom && !(occ.secId == sec.id && occ.blockIdx == bIdx)) {
                                    result.valid = false;
                                    result.violations.push_back({
                                        ViolationType::ClassroomCollision,
                                        "Classroom collision in Room " + std::to_string(cRoom) +
                                        " on " + dayName(day) + " period " + std::to_string(p) +
                                        " between section " + std::to_string(occ.secId) +
                                        " and section " + std::to_string(sec.id),
                                        day, p, occ.secId, sec.id, -1, cRoom, sec.batchId
                                    });
                                }
                            }
                            roomGrid[day][p].push_back({sec.id, bIdx, cRoom});
                        }
                    }
                } else if (!slot.room.has_value()) {
                    result.valid = false;
                    result.violations.push_back({
                        ViolationType::LabRoomCollision,
                        "Section " + std::to_string(sec.id) + " (" + course.code +
                        ") is lab but has no lab room assigned.",
                        day, startPeriod, sec.id, -1, sec.staffId, -1, sec.batchId
                    });
                } else {
                    core::LabRoom lRoom = *slot.room;
                    // Room suitability
                    if (course.requiredRoom == core::RoomRequirement::Ground && lRoom != core::LabRoom::Ground) {
                        result.valid = false;
                        result.violations.push_back({
                            ViolationType::RoomCapacityUnsuitable,
                            "Course " + course.code + " requires Ground lab, got " + labRoomName(lRoom),
                            day, startPeriod, sec.id, -1, -1, static_cast<int>(lRoom), sec.batchId
                        });
                    } else if (course.requiredRoom == core::RoomRequirement::First && lRoom != core::LabRoom::First) {
                        result.valid = false;
                        result.violations.push_back({
                            ViolationType::RoomCapacityUnsuitable,
                            "Course " + course.code + " requires First lab, got " + labRoomName(lRoom),
                            day, startPeriod, sec.id, -1, -1, static_cast<int>(lRoom), sec.batchId
                        });
                    } else if (course.requiredRoom == core::RoomRequirement::Second && lRoom != core::LabRoom::Second) {
                        result.valid = false;
                        result.violations.push_back({
                            ViolationType::RoomCapacityUnsuitable,
                            "Course " + course.code + " requires Second lab, got " + labRoomName(lRoom),
                            day, startPeriod, sec.id, -1, -1, static_cast<int>(lRoom), sec.batchId
                        });
                    } else if (course.requiredRoom == core::RoomRequirement::Third && lRoom != core::LabRoom::Third) {
                        result.valid = false;
                        result.violations.push_back({
                            ViolationType::RoomCapacityUnsuitable,
                            "Course " + course.code + " requires Third lab, got " + labRoomName(lRoom),
                            day, startPeriod, sec.id, -1, -1, static_cast<int>(lRoom), sec.batchId
                        });
                    }

                    // Check lab availability
                    if (!dataset.isLabAvailable(lRoom)) {
                        result.valid = false;
                        result.violations.push_back({
                            ViolationType::RoomCapacityUnsuitable,
                            "Lab " + std::string(labRoomName(lRoom)) + " is marked unavailable",
                            day, startPeriod, sec.id, -1, -1, static_cast<int>(lRoom), sec.batchId
                        });
                    }

                    // Lab capacity check
                    int labCap = dataset.labCapacity(lRoom);
                    if (batch.studentCount > labCap) {
                        result.valid = false;
                        result.violations.push_back({
                            ViolationType::RoomCapacityUnsuitable,
                            "Batch " + batch.label + " has " + std::to_string(batch.studentCount) +
                            " students, exceeding " + dataset.labName(lRoom) + " capacity (" +
                            std::to_string(labCap) + " seats)",
                            day, startPeriod, sec.id, -1, -1, static_cast<int>(lRoom), sec.batchId
                        });
                    }

                    // Lab collision across intervals
                    for (int p = startPeriod; p < startPeriod + length; ++p) {
                        result.checkedRoomHours++;
                        for (const auto& occ : labGrid[day][p]) {
                            if (occ.room == lRoom && !(occ.secId == sec.id && occ.blockIdx == bIdx)) {
                                result.valid = false;
                                result.violations.push_back({
                                    ViolationType::LabRoomCollision,
                                    std::string("Lab collision in ") + labRoomName(lRoom) +
                                    " on " + dayName(day) + " period " + std::to_string(p) +
                                    " between section " + std::to_string(occ.secId) +
                                    " and section " + std::to_string(sec.id),
                                    day, p, occ.secId, sec.id, -1, static_cast<int>(lRoom), sec.batchId
                                });
                            }
                        }
                        labGrid[day][p].push_back({sec.id, bIdx, lRoom});
                    }
                }
            } else {
                // Regular theory session
                if (slot.classroom.has_value()) {
                    int cRoom = *slot.classroom;
                    int cCount = static_cast<int>(dataset.classroomCountActual());
                    if (cRoom < 0 || cRoom >= cCount) {
                        result.valid = false;
                        result.violations.push_back({
                            ViolationType::RoomCapacityUnsuitable,
                            "Classroom " + std::to_string(cRoom) + " out of valid bounds [0, " +
                            std::to_string(cCount > 0 ? cCount - 1 : 0) + "]",
                            day, startPeriod, sec.id, -1, -1, cRoom, sec.batchId
                        });
                    } else {
                        // Check classroom availability
                        if (!dataset.isClassroomAvailable(cRoom)) {
                            result.valid = false;
                            result.violations.push_back({
                                ViolationType::RoomCapacityUnsuitable,
                                "Classroom " + dataset.classroomName(cRoom) + " is marked unavailable",
                                day, startPeriod, sec.id, -1, -1, cRoom, sec.batchId
                            });
                        }
                        // Check classroom capacity
                        int cCap = dataset.classroomCapacityAt(cRoom);
                        if ((cCap < 70 && batch.studentCount > cCap) || batch.studentCount > cCap + 20) {
                            result.valid = false;
                            result.violations.push_back({
                                ViolationType::RoomCapacityUnsuitable,
                                "Batch " + batch.label + " has " + std::to_string(batch.studentCount) +
                                " students, exceeding " + dataset.classroomName(cRoom) + " capacity (" +
                                std::to_string(cCap) + " seats)",
                                day, startPeriod, sec.id, -1, -1, cRoom, sec.batchId
                            });
                        }
                    }

                    // Track for classroom stability (home batches only)
                    core::BatchId rootBid = dataset.rootBatch(sec.batchId);
                    if (dataset.batch(rootBid).semester >= 0) {
                        batchTheoryRooms[rootBid].insert(cRoom);
                    }

                    // Classroom collision
                    for (int p = startPeriod; p < startPeriod + length; ++p) {
                        result.checkedRoomHours++;
                        for (const auto& occ : roomGrid[day][p]) {
                            if (occ.roomId == cRoom && !(occ.secId == sec.id && occ.blockIdx == bIdx)) {
                                result.valid = false;
                                result.violations.push_back({
                                    ViolationType::ClassroomCollision,
                                    "Classroom collision in Room " + std::to_string(cRoom) +
                                    " on " + dayName(day) + " period " + std::to_string(p) +
                                    " between section " + std::to_string(occ.secId) +
                                    " and section " + std::to_string(sec.id),
                                    day, p, occ.secId, sec.id, -1, cRoom, sec.batchId
                                });
                            }
                        }
                        roomGrid[day][p].push_back({sec.id, bIdx, cRoom});
                    }
                }
            }

            // Faculty collisions across intervals
            for (int p = startPeriod; p < startPeriod + length; ++p) {
                result.checkedStaffHours++;
                auto checkAndAddStaff = [&](core::StaffId sId, const std::string& role) {
                    if (sId < 0) return;
                    for (const auto& occ : staffGrid[day][p]) {
                        if (occ.staffId == sId && !(occ.secId == sec.id && occ.blockIdx == bIdx)) {
                            result.valid = false;
                            result.violations.push_back({
                                ViolationType::FacultyCollision,
                                "Faculty collision for staff " + std::to_string(sId) +
                                " (" + dataset.staff(sId).name + ") on " + dayName(day) +
                                " period " + std::to_string(p) + " between section " +
                                std::to_string(occ.secId) + " and section " + std::to_string(sec.id),
                                day, p, occ.secId, sec.id, sId, -1, sec.batchId
                            });
                        }
                    }
                    staffGrid[day][p].push_back({sec.id, bIdx, sId, role});
                };

                // Theory sessions are taught by the primary theory faculty (sec.staffId).
                // Lab sessions are taught by the lab faculty (sec.labFacultyId, falling back to sec.staffId if not set)
                // and lab assistant (sec.labAssistantId).
                if (block.isLab) {
                    core::StaffId labFac = (sec.labFacultyId >= 0) ? sec.labFacultyId : sec.staffId;
                    checkAndAddStaff(labFac, "labFaculty");
                    if (sec.labAssistantId >= 0 && sec.labAssistantId != labFac) {
                        checkAndAddStaff(sec.labAssistantId, "labAssistant");
                    }
                } else {
                    checkAndAddStaff(sec.staffId, "primary");
                }
            }

            // Batch collisions across intervals
            for (int p = startPeriod; p < startPeriod + length; ++p) {
                for (core::BatchId bId : occBatches) {
                    for (const auto& occ : batchGrid[day][p]) {
                        if (occ.batchId == bId && !(occ.secId == sec.id && occ.blockIdx == bIdx)) {
                            // Overlap between two blocks of one section is never exempt
                            // (bundle/roster exemptions only apply across different sections).
                            const bool sameSection = (occ.secId == sec.id);
                            bool sameBundle = false;
                            for (const auto& bc : bundleConstraints) {
                                if (sameSection) break;
                                bool hasSec = false, hasOcc = false;
                                for (int sid : bc.sectionIds) {
                                    if (sid == sec.id) hasSec = true;
                                    if (sid == occ.secId) hasOcc = true;
                                }
                                if (hasSec && hasOcc) {
                                    sameBundle = true;
                                    break;
                                }
                            }
                            if (!sameBundle) {
                                bool exempt = false;
                                if (!sameSection && sec.hasAuthoritativeRoster) {
                                    for (const auto& otherSec : dataset.sections()) {
                                        if (otherSec.id == occ.secId && otherSec.hasAuthoritativeRoster) {
                                            bool hasStudentOverlap = false;
                                            for (const auto& sid : sec.studentIds) {
                                                if (otherSec.studentIds.count(sid)) {
                                                    hasStudentOverlap = true;
                                                    break;
                                                }
                                            }
                                            if (!hasStudentOverlap) {
                                                exempt = true;
                                            }
                                            break;
                                        }
                                    }
                                }
                                if (!exempt && !sameSection) {
                                    auto it1 = sectionStudentEnrollments.find(sec.id);
                                    auto it2 = sectionStudentEnrollments.find(occ.secId);
                                    if (it1 != sectionStudentEnrollments.end() && it2 != sectionStudentEnrollments.end()) {
                                        bool hasStudentOverlap = false;
                                        for (const auto& sid : it1->second) {
                                            if (it2->second.count(sid)) {
                                                hasStudentOverlap = true;
                                                break;
                                            }
                                        }
                                        if (!hasStudentOverlap) exempt = true;
                                    }
                                }
                                if (!exempt) {
                                    result.valid = false;
                                    result.violations.push_back({
                                        ViolationType::BatchCollision,
                                        "Batch collision for batch " + std::to_string(bId) +
                                        " (" + dataset.batch(bId).label + ") on " + dayName(day) +
                                        " period " + std::to_string(p) + " between section " +
                                        std::to_string(occ.secId) + " and section " + std::to_string(sec.id),
                                        day, p, occ.secId, sec.id, -1, -1, bId
                                    });
                                }
                            }
                        }
                    }
                    batchGrid[day][p].push_back({sec.id, bIdx, bId});
                }
            }

            // Student collisions across intervals (if enrollment data provided)
            auto stIt = sectionStudentEnrollments.find(sec.id);
            if (stIt != sectionStudentEnrollments.end()) {
                for (int p = startPeriod; p < startPeriod + length; ++p) {
                    for (const auto& sId : stIt->second) {
                        for (const auto& occ : studentGrid[day][p]) {
                            if (occ.studentId == sId && !(occ.secId == sec.id && occ.blockIdx == bIdx)) {
                                result.valid = false;
                                result.violations.push_back({
                                    ViolationType::StudentCollision,
                                    "Student collision for student " + sId +
                                    " on " + dayName(day) + " period " + std::to_string(p) +
                                    " between section " + std::to_string(occ.secId) +
                                    " and section " + std::to_string(sec.id),
                                    day, p, occ.secId, sec.id, -1, -1, sec.batchId, sId
                                });
                            }
                        }
                        studentGrid[day][p].push_back({sec.id, bIdx, sId});
                    }
                }
            }
        }
    }

    // 2. Classroom Stability Verification
    // If there are at least as many classrooms as home batches, enforce strict 1-to-1 stability
    // (a batch must never hop classrooms). If there are fewer classrooms than batches,
    // batches must share rooms across time, so strict 1-to-1 is mathematically impossible.
    int homeBatchCount = 0;
    for (const auto& b : dataset.batches()) {
        if (b.semester >= 0 && b.contributingBatchIds.empty()) homeBatchCount++;
    }
    int cCountActual = static_cast<int>(dataset.classroomCountActual());
    bool canEnforceStrict1to1 = (cCountActual >= homeBatchCount);

    if (canEnforceStrict1to1) {
        for (const auto& [bId, rooms] : batchTheoryRooms) {
            if (rooms.size() > 1) {
                result.valid = false;
                std::string roomList;
                for (int r : rooms) {
                    if (!roomList.empty()) roomList += ", ";
                    roomList += "Room " + std::to_string(r);
                }
                result.violations.push_back({
                    ViolationType::ClassroomStabilityViolation,
                    "Batch " + std::to_string(bId) + " (" + dataset.batch(bId).label +
                    ") violated stable classroom rule: assigned multiple classrooms (" +
                    roomList + ")",
                    -1, -1, -1, -1, -1, -1, bId
                });
            }
        }
    }

    // 3. Approved Bundle Constraints Verification
    for (const auto& bundle : bundleConstraints) {
        if (bundle.sectionIds.size() < 2) continue;

        core::SectionId sec0 = bundle.sectionIds[0];
        const auto& s0 = dataset.section(sec0);
        size_t blockCount = s0.requiredBlocks.size();

        for (size_t bIdx = 0; bIdx < blockCount; ++bIdx) {
            if (bIdx >= s0.assignedSlots.size() || !s0.assignedSlots[bIdx].has_value()) {
                result.valid = false;
                result.violations.push_back({
                    ViolationType::BundleMisalignment,
                    "Bundle '" + bundle.bundleDescription + "' member " + std::to_string(sec0) +
                    " block " + std::to_string(bIdx) + " unassigned.",
                    -1, -1, sec0, -1, -1, -1, -1
                });
                continue;
            }

            const auto& slot0 = *s0.assignedSlots[bIdx];
            std::set<int> bundleClassrooms;
            std::set<core::StaffId> bundleStaff;
            if (slot0.classroom.has_value()) bundleClassrooms.insert(*slot0.classroom);
            if (s0.staffId >= 0) bundleStaff.insert(s0.staffId);

            for (size_t i = 1; i < bundle.sectionIds.size(); ++i) {
                core::SectionId secI = bundle.sectionIds[i];
                const auto& sI = dataset.section(secI);
                auto peerIdxOpt = elective::findCorrespondingBlockIndex(s0, bIdx, sI);
                if (!peerIdxOpt.has_value()) {
                    continue; // Section sI has no corresponding block of this (isLab, lengthInPeriods) category
                }
                size_t peerIdx = *peerIdxOpt;
                if (peerIdx >= sI.assignedSlots.size() || !sI.assignedSlots[peerIdx].has_value()) {
                    result.valid = false;
                    result.violations.push_back({
                        ViolationType::BundleMisalignment,
                        "Bundle '" + bundle.bundleDescription + "' member " + std::to_string(secI) +
                        " block " + std::to_string(peerIdx) + " unassigned.",
                        -1, -1, secI, -1, -1, -1, -1
                    });
                    continue;
                }

                const auto& slotI = *sI.assignedSlots[peerIdx];
                // Check exact day and period match
                if (slotI.day != slot0.day || slotI.period != slot0.period) {
                    result.valid = false;
                    result.violations.push_back({
                        ViolationType::BundleMisalignment,
                        "Bundle '" + bundle.bundleDescription + "' slot misalignment between section " +
                        std::to_string(sec0) + " (" + dayName(static_cast<int>(slot0.day)) + " p" +
                        std::to_string(slot0.period) + ") and section " + std::to_string(secI) +
                        " (" + dayName(static_cast<int>(slotI.day)) + " p" +
                        std::to_string(slotI.period) + ")",
                        static_cast<int>(slotI.day), slotI.period, sec0, secI, -1, -1, -1
                    });
                }

                // Check distinct classroom requirement
                if (slotI.classroom.has_value()) {
                    if (bundleClassrooms.count(*slotI.classroom)) {
                        result.valid = false;
                        result.violations.push_back({
                            ViolationType::BundleResourceCollision,
                            "Bundle '" + bundle.bundleDescription + "' duplicate classroom: Room " +
                            std::to_string(*slotI.classroom) + " assigned to multiple concurrent electives.",
                            static_cast<int>(slotI.day), slotI.period, sec0, secI, -1, *slotI.classroom, -1
                        });
                    }
                    bundleClassrooms.insert(*slotI.classroom);
                }

                // Check distinct staff requirement
                if (sI.staffId >= 0) {
                    if (bundleStaff.count(sI.staffId)) {
                        result.valid = false;
                        result.violations.push_back({
                            ViolationType::BundleResourceCollision,
                            "Bundle '" + bundle.bundleDescription + "' faculty collision: Staff " +
                            std::to_string(sI.staffId) + " (" + dataset.staff(sI.staffId).name +
                            ") assigned to multiple concurrent electives.",
                            static_cast<int>(slotI.day), slotI.period, sec0, secI, sI.staffId, -1, -1
                        });
                    }
                    bundleStaff.insert(sI.staffId);
                }
            }
        }
    }

    return result;
}

}  // namespace validator
