#pragma once
#include <string>
#include <vector>
#include "enrollment_types.h"

namespace elective {

// Loads course_enrollments.json and approved_course_bundles.json from
// data/elective/, manages in-memory state, and persists approvals.
// This is the integration point between the Python analysis pipeline
// and the C++ scheduler.
class BundleStore {
public:
    // Reload all elective data from disk. Safe to call multiple times.
    bool loadFromDisk(const std::string& dataDir);

    // Persist approved_course_bundles.json.
    bool saveApprovedBundles(const std::string& dataDir) const;

    // --- Query ---
    const std::vector<CourseEnrollment>& enrollments() const { return enrollments_; }
    const std::vector<PairOverlap>& pairs() const { return pairs_; }
    const std::vector<CompatBundle>& candidateBundles() const { return candidateBundles_; }
    const std::vector<CompatBundle>& approvedBundles() const { return approvedBundles_; }

    bool isLoaded() const { return loaded_; }
    const std::string& lastError() const { return lastError_; }
    const std::string& lastLoadTimestamp() const { return lastLoadTimestamp_; }

    // --- Bundle approval workflow ---
    // Approve a candidate bundle by its index in candidateBundles_.
    // Returns false if the bundle overlaps with an existing approved bundle
    // in a way that would create contradictory constraints.
    bool approveBundle(size_t candidateIndex);
    bool unapproveBundle(size_t approvedIndex);
    void clearAllApprovals();

    // Returns the pair analysis for two course names (or nullopt if not found).
    const PairOverlap* findPair(const std::string& a, const std::string& b) const;

    // For the solver integration: returns all approved bundles as groups of
    // course names. The solver uses these to enforce same-slot constraints.
    std::vector<std::vector<std::string>> approvedSameSlotGroups() const;

    // Check if a bundle can be approved without contradicting existing approvals.
    // Contradiction: a course appears in two simultaneously-active approved bundles.
    bool canApproveBundle(size_t candidateIndex) const;

private:
    bool loaded_ = false;
    std::string lastError_;
    std::string lastLoadTimestamp_;

    std::vector<CourseEnrollment> enrollments_;
    std::vector<PairOverlap> pairs_;
    std::vector<CompatBundle> candidateBundles_;
    std::vector<CompatBundle> approvedBundles_;

    int nextApprovedId_ = 1;

    // Parses a minimal JSON subset for elective data files.
    // Returns false and sets lastError_ on failure.
    bool parseEnrollmentsJson(const std::string& path);
    bool parseCandidateBundlesJson(const std::string& path);
    bool parseApprovedBundlesJson(const std::string& path);

    // Recomputes pairs_ from enrollments_ using the C++ overlap engine.
    void recomputePairs();

    // Simple JSON helpers for writing approved_course_bundles.json.
    std::string serializeApprovedBundles() const;
};

}  // namespace elective
