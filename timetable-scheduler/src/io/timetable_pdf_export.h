#pragma once
#include <string>
#include "../core/dataset.h"

namespace io {

// Exports one landscape page per real (non-synthetic) batch, matching the
// department's own timetable sheet: header, the weekly grid with actual
// clock times, and a course/faculty list below (no category or credits).
bool exportTimetablePdf(const core::Dataset& dataset, const std::string& path);

}  // namespace io