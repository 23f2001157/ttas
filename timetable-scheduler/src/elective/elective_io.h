#pragma once
#include <string>
#include <vector>
#include "../core/dataset.h"

namespace elective {

// Scheduler integration layer.
// Loads approved same-slot bundles and applies them as pre-solve
// constraints by marking which courses must share the same slot.
//
// Design: the CSP solver works on Sections. When same-slot bundles
// are approved, we record which course names must be co-scheduled.
// Before the solver assigns each block, a bundle-alignment check
// ensures that all sections of courses in the same approved bundle
// receive the same day+period as the first section that was placed.
//
// This is implemented as a side constraint checked in the solver's
// legality test, not as a modification to the core CSP algorithm.

struct SameSlotConstraint {
    // All Section IDs in this group must be placed at the same slot
    // (same day, same period start). They may be in different rooms.
    std::vector<int> sectionIds;   // core::SectionId
    std::string bundleDescription; // human-readable, for error messages
};

// Build SameSlotConstraints from approved bundle course names and the
// current dataset. Returns one constraint per approved bundle.
// Logs warnings for bundle members not found in the dataset.
std::vector<SameSlotConstraint> buildSameSlotConstraints(
    const std::vector<std::vector<std::string>>& approvedGroups,
    const core::Dataset& dataset);

// Check whether a proposed slot assignment for (section, blockIndex)
// is consistent with all same-slot constraints.
// Returns true if legal, false if it would violate a same-slot bundle.
bool isBundleSlotLegal(const core::Dataset& dataset,
                        const core::Section& section,
                        size_t blockIndex,
                        const core::Slot& proposed,
                        const std::vector<SameSlotConstraint>& constraints);

// Post-solve verification. Checks that every approved bundle's sections
// actually ended up at the same slot. Returns a list of violation
// descriptions (empty = all satisfied).
std::vector<std::string> verifyBundlesInSolution(
    const core::Dataset& dataset,
    const std::vector<SameSlotConstraint>& constraints);

// Attach authoritative student enrollments from elective analysis to dataset sections.
void attachEnrollmentsToDataset(core::Dataset& dataset, const std::string& electiveDir);

// Find the corresponding block index in `dst` matching `src.requiredBlocks[srcBlockIndex]`
// by occurrence count within the same `(isLab, lengthInPeriods)` category.
std::optional<size_t> findCorrespondingBlockIndex(
    const core::Section& src,
    size_t srcBlockIndex,
    const core::Section& dst);

}  // namespace elective
