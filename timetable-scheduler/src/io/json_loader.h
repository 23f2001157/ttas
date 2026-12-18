#pragma once
#include <string>
#include "../core/dataset.h"

namespace io {

// Loads a normalized dataset JSON file (as emitted by tools/ingest/normalize.py)
// into a Dataset, building Sections from the offerings via
// prep::buildSection. Throws std::runtime_error on any parse or
// structural problem — fail loud rather than silently returning a
// partially-populated Dataset.
core::Dataset loadDataset(const std::string& jsonPath);

}  // namespace io