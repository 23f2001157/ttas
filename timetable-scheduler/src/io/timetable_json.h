#pragma once

#include <string>
#include "../core/dataset.h"

namespace io {

// Serializes dataset's assignedSlots into a JSON string.
// Formats sections, faculty assignments, day/period slots, classrooms, and lab rooms.
std::string serializeTimetable(const core::Dataset& dataset, bool validated = true);

// Writes serialized timetable to a file on disk. Returns true on success.
bool saveTimetableJson(const core::Dataset& dataset, const std::string& outputPath, bool validated = true);

// Deserializes timetable JSON from file and populates dataset's sections' assignedSlots.
// Returns an empty string on success, or an error description string on failure.
std::string loadTimetableJson(core::Dataset& dataset, const std::string& jsonPath);

}  // namespace io
