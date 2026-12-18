#pragma once
#include <optional>
#include <string>
#include <vector>

namespace core {

using BatchId = int;

struct Batch {
    BatchId id = -1;
    std::string label;
    int semester = -1;  // -1 for a synthetic elective composite batch (spans multiple real semesters)
    int studentCount = 0;
    std::optional<BatchId> parentId;

    // Empty for a normal home batch. For a synthetic elective composite
    // batch, holds the real home batch ids it draws students from —
    // e.g. Sem4-N and Sem4-P's ids for a "4N(30)+4P(20)" elective.
    std::vector<BatchId> contributingBatchIds;

    // Cache of occupied batches to avoid dynamic heap allocation in inner collision loops.
    mutable std::vector<BatchId> occupiedBatchesCache;
    // Cached result of Dataset::rootBatch (walking the parent chain is hot in the solver).
    mutable bool rootCached = false;
    mutable BatchId rootCachedId = 0;
};

}  // namespace core