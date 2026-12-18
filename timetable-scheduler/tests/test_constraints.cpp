#include <cassert>
#include <iostream>
#include "../src/core/dataset.h"
#include "../src/solver/constraints.h"

using core::Batch;
using core::Course;
using core::CourseType;
using core::Dataset;
using core::Day;
using core::LabRoom;
using core::RequiredBlock;
using core::RoomRequirement;
using core::Section;
using core::Slot;
using core::Staff;

namespace {

int testsRun = 0;
int testsFailed = 0;

void check(bool condition, const std::string& label) {
    ++testsRun;
    if (!condition) {
        ++testsFailed;
        std::cerr << "FAILED: " << label << "\n";
    } else {
        std::cout << "ok: " << label << "\n";
    }
}

bool contains(const std::vector<int>& v, int x) {
    for (int e : v) if (e == x) return true;
    return false;
}

// Registers a placeholder Course (Any room, generous hours so it never
// itself trips capacity/cap edge cases) and returns its id.
core::CourseId addDummyCourse(Dataset& dataset, core::CourseId id) {
    Course course;
    course.id = id;
    course.code = "TEST";
    course.name = "Test Course";
    course.type = CourseType::Theory;
    course.theoryHours = 1;
    course.labHours = 0;
    course.requiredRoom = RoomRequirement::Any;
    dataset.addCourse(course);
    return id;
}

// Adds a section WITH an already-assigned block, so isSlotLegal has
// something real to collide against.
core::SectionId addAssignedSection(Dataset& dataset, core::SectionId id, core::CourseId courseId,
                                    core::BatchId batchId, core::StaffId staffId, Day day, int period,
                                    int length, bool isLab, std::optional<LabRoom> room = std::nullopt) {
    Section section;
    section.id = id;
    section.courseId = courseId;
    section.batchId = batchId;
    section.staffId = staffId;
    section.labFacultyId = staffId;
    section.labAssistantId = -1;
    section.requiredBlocks = {RequiredBlock{length, isLab}};
    Slot slot{day, period, room};
    section.assignedSlots = {slot};
    dataset.addSection(section);
    return id;
}

// Adds a section that's NOT yet assigned (empty assignedSlots) — this is
// what a "candidate about to be placed" actually looks like in real
// solver usage, since it's always already registered in dataset.sections()
// before isSlotLegal is ever called on it.
core::SectionId addUnassignedSection(Dataset& dataset, core::SectionId id, core::CourseId courseId,
                                      core::BatchId batchId, core::StaffId staffId, int length, bool isLab) {
    Section section;
    section.id = id;
    section.courseId = courseId;
    section.batchId = batchId;
    section.staffId = staffId;
    section.labFacultyId = staffId;
    section.labAssistantId = -1;
    section.requiredBlocks = {RequiredBlock{length, isLab}};
    section.assignedSlots = {std::nullopt};
    dataset.addSection(section);
    return id;
}

}  // namespace

int main() {
    // --- validPeriodStarts: theory (length 1) ---
    {
        auto starts = solver::validPeriodStarts(1, false);
        check(starts.size() == 8, "Theory(len1): all 8 periods valid");
    }

    // --- validPeriodStarts: 2hr lab must not straddle the short break ---
    {
        auto starts = solver::validPeriodStarts(2, true);
        check(!contains(starts, 1), "Lab(len2): start=1 excluded (would straddle short break)");
        check(contains(starts, 0), "Lab(len2): start=0 valid (pre-break)");
        check(contains(starts, 2), "Lab(len2): start=2 valid (post-break, pre-lunch)");
        check(contains(starts, 4), "Lab(len2): start=4 valid (post-lunch)");
        check(contains(starts, 6), "Lab(len2): start=6 valid (post-lunch)");
        check(!contains(starts, 3), "Lab(len2): start=3 excluded (would straddle lunch)");
        check(!contains(starts, 7), "Lab(len2): start=7 excluded (would run past period 7)");
    }

    // --- validPeriodStarts: 4hr lab may straddle the short break but not lunch ---
    {
        auto starts = solver::validPeriodStarts(4, true);
        check(contains(starts, 0), "Lab(len4): start=0 valid (spans the short break, fine)");
        check(!contains(starts, 1), "Lab(len4): start=1 excluded (would straddle lunch)");
        check(!contains(starts, 2), "Lab(len4): start=2 excluded (would straddle lunch)");
        check(contains(starts, 4), "Lab(len4): start=4 valid (post-lunch)");
        check(starts.size() == 2, "Lab(len4): exactly 2 valid starts (0 and 4)");
    }

    // --- generateDomain: 5 days x valid starts ---
    {
        RequiredBlock theoryBlock{1, false};
        auto domain = solver::generateDomain(theoryBlock);
        check(domain.size() == 5 * 8, "generateDomain(theory): 5 days x 8 periods = 40");
    }

    // --- isSlotLegal: batch collision ---
    {
        Dataset dataset;
        dataset.classroomCount = 5;
        dataset.addBatch(Batch{1, "5-N", 5, 80, std::nullopt});
        addDummyCourse(dataset, 1);

        addAssignedSection(dataset, 100, 1, 1, 1, Day::Mon, 2, 1, false);
        addUnassignedSection(dataset, 200, 1, 1, 2, 1, false);
        Section& candidate = dataset.sections()[1];  // the id=200 one just added

        Slot clash{Day::Mon, 2, std::nullopt};
        check(!solver::isSlotLegal(dataset, candidate, 0, clash),
              "isSlotLegal: same batch, same slot -> illegal");

        Slot noClash{Day::Mon, 3, std::nullopt};
        check(solver::isSlotLegal(dataset, candidate, 0, noClash),
              "isSlotLegal: same batch, different period -> legal");
    }

    // --- isSlotLegal: staff collision, and -1 (unassigned) never clashes ---
    {
        Dataset dataset;
        dataset.classroomCount = 5;
        dataset.addBatch(Batch{1, "5-N", 5, 80, std::nullopt});
        dataset.addBatch(Batch{2, "5-P", 5, 80, std::nullopt});
        addDummyCourse(dataset, 1);

        addAssignedSection(dataset, 100, 1, 1, 7, Day::Tue, 4, 1, false);
        addUnassignedSection(dataset, 200, 1, 2, 7, 1, false);
        Section& candidate = dataset.sections()[1];

        Slot clash{Day::Tue, 4, std::nullopt};
        check(!solver::isSlotLegal(dataset, candidate, 0, clash),
              "isSlotLegal: same staff, same slot, different batch -> illegal");

        candidate.staffId = -1;
        candidate.labFacultyId = -1;
        check(solver::isSlotLegal(dataset, candidate, 0, clash),
              "isSlotLegal: unassigned staff (-1) never clashes");
    }

    // --- isSlotLegal: lab room capacity (max 3 "Any"-eligible concurrent, since First is capacity-gated) ---
    {
        Dataset dataset;
        dataset.classroomCount = 5;
        dataset.addBatch(Batch{1, "5-N", 5, 80, std::nullopt});
        dataset.addBatch(Batch{2, "5-P", 5, 80, std::nullopt});
        dataset.addBatch(Batch{3, "5-Q", 5, 80, std::nullopt});
        dataset.addBatch(Batch{4, "6-N", 6, 80, std::nullopt});
        addDummyCourse(dataset, 1);

        addAssignedSection(dataset, 100, 1, 1, 10, Day::Mon, 0, 4, true, LabRoom::Ground);
        addAssignedSection(dataset, 101, 1, 2, 11, Day::Mon, 0, 4, true, LabRoom::Second);
        addAssignedSection(dataset, 102, 1, 3, 12, Day::Mon, 0, 4, true, LabRoom::Third);

        addUnassignedSection(dataset, 200, 1, 4, 13, 4, true);
        Section& candidate = dataset.sections()[3];

        Slot slot{Day::Mon, 0, std::nullopt};
        check(!solver::isSlotLegal(dataset, candidate, 0, slot),
              "isSlotLegal: 3 labs already running -> 4th is illegal (capacity)");

        check(!solver::pickFreeLabRoom(dataset, Day::Mon, 0, 4, /*excludeSectionId=*/200,
                                        RoomRequirement::Any, /*studentCount=*/50).has_value(),
              "pickFreeLabRoom: no rooms free when all 3 non-First labs occupied and student count excludes First");
    }

    // --- pickFreeLabRoom: finds the one free room ---
    {
        Dataset dataset;
        dataset.classroomCount = 5;
        dataset.addBatch(Batch{1, "5-N", 5, 80, std::nullopt});
        dataset.addBatch(Batch{2, "5-P", 5, 80, std::nullopt});
        addDummyCourse(dataset, 1);

        addAssignedSection(dataset, 100, 1, 1, 10, Day::Wed, 4, 2, true, LabRoom::Ground);
        addAssignedSection(dataset, 101, 1, 2, 11, Day::Wed, 4, 2, true, LabRoom::Second);

        auto room = solver::pickFreeLabRoom(dataset, Day::Wed, 4, 2, /*excludeSectionId=*/200,
                                             RoomRequirement::Any, /*studentCount=*/50);
        check(room.has_value() && room.value() == LabRoom::Third,
              "pickFreeLabRoom: returns the one unoccupied non-First room (Third)");
    }

    // --- pickFreeLabRoom: First floor respects its capacity cap ---
    {
        Dataset dataset;
        dataset.classroomCount = 5;
        auto room = solver::pickFreeLabRoom(dataset, Day::Thu, 0, 2, /*excludeSectionId=*/999,
                                             RoomRequirement::First, /*studentCount=*/60);
        check(!room.has_value(), "pickFreeLabRoom: First requirement infeasible when studentCount >= 40");

        auto room2 = solver::pickFreeLabRoom(dataset, Day::Thu, 0, 2, /*excludeSectionId=*/999,
                                              RoomRequirement::First, /*studentCount=*/20);
        check(room2.has_value() && room2.value() == LabRoom::First,
              "pickFreeLabRoom: First requirement succeeds when studentCount < 40 and it's free");
    }

    // --- RoomRequirement::Class: lab allotted to batch's home classroom ---
    {
        Dataset dataset;
        dataset.classroomCount = 5;
        dataset.addBatch(Batch{1, "5-A", 5, 60, std::nullopt});
        dataset.addBatch(Batch{2, "5-B", 5, 60, std::nullopt});

        // Theory course
        Course cTheory{1, "CS101", "Theory", CourseType::Theory, 3, 0, RoomRequirement::Any};
        dataset.addCourse(cTheory);

        // Lab course requiring Class (classroom)
        Course cLab{2, "CS102", "ClassLab", CourseType::Lab, 0, 2, RoomRequirement::Class};
        dataset.addCourse(cLab);

        // Batch 1 has a theory section committed in Classroom 2
        Section secTheory;
        secTheory.id = 10;
        secTheory.courseId = 1;
        secTheory.batchId = 1;
        secTheory.staffId = 5;
        secTheory.requiredBlocks = {RequiredBlock{1, false}};
        Slot sTheory{Day::Mon, 0, std::nullopt, 2}; // Assigned to classroom 2
        secTheory.assignedSlots = {sTheory};
        dataset.addSection(secTheory);

        // Check home classroom identification
        auto homeRoom = solver::findBatchHomeClassroom(dataset, 10);
        check(homeRoom.has_value() && homeRoom.value() == 2,
              "findBatchHomeClassroom: identifies Classroom 2 as Batch 1 home classroom");

        // Section for ClassLab
        Section secLab;
        secLab.id = 20;
        secLab.courseId = 2;
        secLab.batchId = 1;
        secLab.staffId = 6;
        secLab.labFacultyId = 6;
        secLab.labAssistantId = -1;
        secLab.requiredBlocks = {RequiredBlock{2, true}};
        secLab.assignedSlots = {std::nullopt};
        dataset.addSection(secLab);

        // pickFreeClassroom on Tuesday period 4 should pick home classroom 2
        auto freeCr = solver::pickFreeClassroom(dataset, Day::Tue, 4, 2, 20, 60);
        check(freeCr.has_value() && freeCr.value() == 2,
              "pickFreeClassroom: allots batch home classroom (2) for minimal movement");

        // isSlotLegal on Tue period 4 with Class requirement
        Slot candSlot{Day::Tue, 4, std::nullopt, std::nullopt};
        check(solver::isSlotLegal(dataset, secLab, 0, candSlot),
              "isSlotLegal: class-lab is legal when home classroom is free");

        // Now occupy Classroom 2 at Tue period 4 with Batch 2
        Section secOther;
        secOther.id = 30;
        secOther.courseId = 1;
        secOther.batchId = 2;
        secOther.staffId = 7;
        secOther.requiredBlocks = {RequiredBlock{1, false}};
        Slot sOther{Day::Tue, 4, std::nullopt, 2}; // Occupies Classroom 2
        secOther.assignedSlots = {sOther};
        dataset.addSection(secOther);

        // When home classroom is occupied, home stability prevents moving to another classroom
        check(!solver::isSlotLegal(dataset, secLab, 0, candSlot),
              "isSlotLegal: class-lab rejected when batch home classroom is occupied (enforces home stability)");
    }

    std::cout << "\n" << (testsRun - testsFailed) << "/" << testsRun << " checks passed\n";
    return testsFailed == 0 ? 0 : 1;
}