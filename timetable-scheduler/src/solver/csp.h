#pragma once
#include <optional>
#include <vector>
#include "../core/dataset.h"
#include "../elective/elective_io.h"

namespace solver {

// Diagnostic detail for exactly which block the search couldn't place,
// and how far it got before giving up. depthReached = how many other
// blocks were already successfully assigned when this dead end was hit —
// among all dead ends encountered anywhere in the search, this is the
// one reported, since it represents the point the search penetrated
// deepest into the problem before failing.
struct FailureReport {
    core::SectionId sectionId;
    core::CourseId courseId;
    core::BatchId batchId;
    core::StaffId staffId;
    size_t blockIndex;
    bool isLab;
    int lengthInPeriods;
    int totalDomainSize;  // candidates that exist at all (ignoring other assignments)
    int legalCandidates;  // candidates still legal given what's committed so far (0 = dead end)
    int depthReached;
};

struct SolveResult {
    bool success;
    std::optional<FailureReport> failure;  // set only when success == false
};

// Backtracking search with MRV (most-constrained-block-first) variable
// ordering. Mutates every Section's assignedSlots in dataset in place.
// On failure, dataset is left in a fully-unassigned state and the
// returned SolveResult::failure describes the deepest dead end hit.
// bundleConstraints enforces that approved same-slot courses share the same slot.
SolveResult solve(core::Dataset& dataset,
                  const std::vector<elective::SameSlotConstraint>& bundleConstraints = {});

}  // namespace solver