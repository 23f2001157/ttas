#include <cassert>
#include <iostream>
#include "../src/core/course.h"
#include "../src/prep/section_builder.h"

using core::Course;
using core::CourseType;
using core::RequiredBlock;
using prep::deriveRequiredBlocks;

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

Course makeCourse(CourseType type, int theoryHours, int labHours) {
    return Course{/*id=*/1, "CS00000", "Test Course", type, theoryHours, labHours};
}

}  // namespace

int main() {
    // --- Theory: theoryHours blocks, no lab ---
    {
        auto course = makeCourse(CourseType::Theory, 3, 0);
        auto blocks = deriveRequiredBlocks(course);
        check(blocks.size() == 3, "Theory(3,0): produces 3 blocks");
        bool allSingle = true;
        for (const auto& b : blocks) if (b.isLab || b.lengthInPeriods != 1) allSingle = false;
        check(allSingle, "Theory(3,0): all blocks are length-1 theory");
    }

    // --- LIT: DBMS-style explicit split (3 theory / 4 lab) ---
    {
        auto course = makeCourse(CourseType::TheoryIntLab, 3, 4);
        auto blocks = deriveRequiredBlocks(course);
        check(blocks.size() == 4, "LIT(3,4): produces 4 blocks (3 theory + 1 lab)");
        int theoryCount = 0, labCount = 0;
        for (const auto& b : blocks) {
            if (b.isLab) { labCount++; check(b.lengthInPeriods == 4, "LIT(3,4): lab block has length 4"); }
            else { theoryCount++; check(b.lengthInPeriods == 1, "LIT(3,4): theory block has length 1"); }
        }
        check(theoryCount == 3, "LIT(3,4): exactly 3 theory blocks");
        check(labCount == 1, "LIT(3,4): exactly 1 lab block");
    }

    // --- LIT: OOP-style split (2 theory / 2 lab) ---
    {
        auto course = makeCourse(CourseType::TheoryIntLab, 2, 2);
        auto blocks = deriveRequiredBlocks(course);
        int theoryCount = 0, labCount = 0;
        for (const auto& b : blocks) b.isLab ? labCount++ : theoryCount++;
        check(theoryCount == 2, "LIT(2,2): exactly 2 theory blocks");
        check(labCount == 1, "LIT(2,2): exactly 1 lab block");
    }

    // --- LIT: Makerspace-style split (1 theory / 4 lab) ---
    {
        auto course = makeCourse(CourseType::TheoryIntLab, 1, 4);
        auto blocks = deriveRequiredBlocks(course);
        check(blocks.size() == 2, "LIT(1,4): produces 2 blocks (1 theory + 1 lab)");
        int theoryCount = 0, labCount = 0;
        for (const auto& b : blocks) {
            if (b.isLab) { labCount++; check(b.lengthInPeriods == 4, "LIT(1,4): lab block has length 4"); }
            else { theoryCount++; }
        }
        check(theoryCount == 1, "LIT(1,4): exactly 1 theory block");
        check(labCount == 1, "LIT(1,4): exactly 1 lab block");
    }

    // --- Lab: pure lab, fixed 4hr block regardless ---
    {
        auto course = makeCourse(CourseType::Lab, 0, 4);
        auto blocks = deriveRequiredBlocks(course);
        check(blocks.size() == 1, "Lab(0,4): produces exactly 1 block");
        check(blocks[0].isLab && blocks[0].lengthInPeriods == 4, "Lab(0,4): the single block is a length-4 lab");
    }

    std::cout << "\n" << (testsRun - testsFailed) << "/" << testsRun << " checks passed\n";
    return testsFailed == 0 ? 0 : 1;
}