#pragma once
#include <vector>
#include "../core/dataset.h"
#include "../solver/constraints.h"

namespace ui {

void renderGridView(core::Dataset& dataset, core::BatchId batchId, core::CourseId& selectedCourse,
                     const std::vector<solver::CollisionPair>& collisionPairs);

void renderCourseDetailsTable(const core::Dataset& dataset, core::BatchId batchId,
                               core::CourseId& selectedCourse, core::StaffId& staffToView);

void renderStaffTimetable(const core::Dataset& dataset, core::StaffId staffId);

// Scrollable list of every current collision, each row clickable to jump
// the given selection state to that entry's home batch/semester/course.
// Returns true if it changed the selection this frame.
bool renderCollisionSummaryBar(const core::Dataset& dataset,
                                const std::vector<solver::CollisionPair>& collisionPairs,
                                int& selectedSemester, core::BatchId& selectedBatch,
                                core::CourseId& selectedCourse);

}  // namespace ui