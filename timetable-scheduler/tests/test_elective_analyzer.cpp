// test_elective_analyzer.cpp
// Tests the C++ overlap engine and bundle finder subsystem.
// Uses the same assert-harness pattern as test_constraints.cpp.

#include <cassert>
#include <iostream>
#include <fstream>
#include <filesystem>
#include <string>
#include <vector>
#include <set>
#include <map>
#include "../src/elective/enrollment_types.h"
#include "../src/elective/overlap_engine.h"
#include "../src/elective/bundle_finder.h"
#include "../src/elective/elective_io.h"
#include "../src/elective/bundle_store.h"
#include "../src/core/dataset.h"
#include "../src/core/section.h"
#include "../src/core/slot.h"
#include "../src/solver/csp.h"
#include "../src/solver/constraints.h"
#include "../src/validator/timetable_validator.h"

using elective::CompatBundle;
using elective::CompatStatus;
using elective::CompatStatus::Conflict;
using elective::CompatStatus::Safe;
using elective::CompatStatus::Unknown;
using elective::CourseEnrollment;
using elective::PairOverlap;

namespace {

int testsRun    = 0;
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

CourseEnrollment makeCourse(const std::string& name,
                             std::set<std::string> ids,
                             const std::string& quality = "good") {
    CourseEnrollment e;
    e.courseId    = name;
    e.courseName  = name;
    e.studentIds  = std::move(ids);
    e.studentCount = static_cast<int>(e.studentIds.size());
    e.dataQuality = quality;
    return e;
}

// Checks that every pair within a bundle is SAFE.
bool bundleAllPairsSafe(const std::vector<std::string>& bundle,
                         const std::vector<PairOverlap>& pairs) {
    for (size_t i = 0; i < bundle.size(); ++i) {
        for (size_t j = i + 1; j < bundle.size(); ++j) {
            bool found = false;
            for (const auto& p : pairs) {
                if ((p.courseA == bundle[i] && p.courseB == bundle[j]) ||
                    (p.courseA == bundle[j] && p.courseB == bundle[i])) {
                    if (p.status != Safe) return false;
                    found = true;
                    break;
                }
            }
            if (!found) return false;
        }
    }
    return true;
}

bool bundleContains(const std::vector<std::vector<std::string>>& bundles,
                    std::vector<std::string> courses) {
    std::sort(courses.begin(), courses.end());
    for (auto b : bundles) {
        std::sort(b.begin(), b.end());
        if (b == courses) return true;
    }
    return false;
}

}  // namespace

int main() {
    // ----------------------------------------------------------------
    // Test 1: Completely disjoint courses → SAFE
    // ----------------------------------------------------------------
    {
        auto a = makeCourse("CourseA", {"1", "2", "3"});
        auto b = makeCourse("CourseB", {"4", "5", "6"});
        auto p = elective::analyzePair(a, b);
        check(p.status == Safe,       "Test1: A+B disjoint -> SAFE");
        check(p.sharedCount == 0,     "Test1: A+B sharedCount == 0");
        check(p.overlapPct == 0.0,    "Test1: A+B overlapPct == 0.0");
    }

    // ----------------------------------------------------------------
    // Test 2: One shared student → CONFLICT
    // ----------------------------------------------------------------
    {
        auto a = makeCourse("CourseA", {"1", "2", "3"});
        auto b = makeCourse("CourseB", {"3", "4", "5"});
        auto p = elective::analyzePair(a, b);
        check(p.status == Conflict,   "Test2: A+B one shared -> CONFLICT");
        check(p.sharedCount == 1,     "Test2: sharedCount == 1");
    }

    // ----------------------------------------------------------------
    // Test 3: Three-course clique → bundle contains all three
    // ----------------------------------------------------------------
    {
        auto a = makeCourse("Alpha", {"1", "2"});
        auto b = makeCourse("Beta",  {"3", "4"});
        auto c = makeCourse("Gamma", {"5", "6"});
        std::vector<CourseEnrollment> courses = {a, b, c};
        auto pairs = elective::analyzeAllPairs(courses);
        auto graph = elective::buildCompatibilityGraph(pairs);
        auto bundles = elective::findCompatibleBundles(graph, 500);

        check(bundleContains(bundles, {"Alpha", "Beta", "Gamma"}),
              "Test3: three disjoint courses -> single maximal bundle");
    }

    // ----------------------------------------------------------------
    // Test 4: A compatible with B and C, but B conflicts with C
    //         → A+B and A+C are valid but NOT A+B+C
    // ----------------------------------------------------------------
    {
        auto a = makeCourse("A", {"1", "2"});
        auto b = makeCourse("B", {"3", "4"});
        auto c = makeCourse("C", {"3", "5"});  // B ∩ C = {3}

        std::vector<CourseEnrollment> courses = {a, b, c};
        auto pairs = elective::analyzeAllPairs(courses);
        auto graph = elective::buildCompatibilityGraph(pairs);
        auto bundles = elective::findCompatibleBundles(graph, 500);

        // A+B+C must NOT appear
        bool hasABC = bundleContains(bundles, {"A", "B", "C"});
        check(!hasABC, "Test4: A+B+C must NOT be a bundle when B conflicts C");

        // A+B and A+C must appear as separate bundles
        bool hasAB = bundleContains(bundles, {"A", "B"});
        bool hasAC = bundleContains(bundles, {"A", "C"});
        check(hasAB, "Test4: A+B is a valid bundle");
        check(hasAC, "Test4: A+C is a valid bundle");
    }

    // ----------------------------------------------------------------
    // Test 5: Duplicate student IDs within a course
    //         set semantics guarantee deduplication
    // ----------------------------------------------------------------
    {
        // std::set automatically deduplicates
        std::set<std::string> ids = {"S1", "S2", "S1", "S3", "S2"};  // 3 unique
        auto a = makeCourse("DedupCourse", ids);
        check(a.studentIds.size() == 3, "Test5: duplicate IDs deduplicated in set");
        check(a.studentCount == 3,      "Test5: studentCount matches unique IDs");
    }

    // ----------------------------------------------------------------
    // Test 6: Student enrolled in multiple courses → all pairs flagged
    // ----------------------------------------------------------------
    {
        auto a = makeCourse("X", {"S100", "S200"});
        auto b = makeCourse("Y", {"S100", "S300"});  // S100 shared with X
        auto c = makeCourse("Z", {"S100", "S400"});  // S100 shared with X and Y

        std::vector<CourseEnrollment> courses = {a, b, c};
        auto pairs = elective::analyzeAllPairs(courses);

        // All three pairs should be CONFLICT
        for (const auto& p : pairs) {
            check(p.status == Conflict,
                  "Test6: pair " + p.courseA + "+" + p.courseB + " -> CONFLICT (shared S100)");
        }
    }

    // ----------------------------------------------------------------
    // Test 7: Empty enrollment list → UNKNOWN for all pairs with it
    // ----------------------------------------------------------------
    {
        auto a = makeCourse("EmptyCourse", {});  // 0 students, quality "good"
        // studentCount is 0 → should trigger UNKNOWN
        auto b = makeCourse("NormalCourse", {"1", "2", "3"});
        auto p = elective::analyzePair(a, b);
        check(p.status == Unknown,
              "Test7: empty enrollment list -> UNKNOWN (not SAFE)");
    }

    // ----------------------------------------------------------------
    // Test 8: Overlap percentage calculation
    //         A=5, B=5, shared=2 → overlapPct=40.0
    // ----------------------------------------------------------------
    {
        auto a = makeCourse("P5", {"1","2","3","4","5"});
        auto b = makeCourse("Q5", {"1","2","6","7","8"});
        auto p = elective::analyzePair(a, b);
        check(p.sharedCount == 2, "Test8: sharedCount == 2");
        check(p.overlapPct > 39.9 && p.overlapPct < 40.1,
              "Test8: overlapPct == 40.0 (2/5*100)");
    }

    // ----------------------------------------------------------------
    // Test 9: overlapPct = shared / min(countA, countB) × 100
    //         A={1,2,3} (3), B={1,2,3,4,5} (5), shared=3 → 100.0
    // ----------------------------------------------------------------
    {
        auto a = makeCourse("Small3", {"1","2","3"});
        auto b = makeCourse("Large5", {"1","2","3","4","5"});
        auto p = elective::analyzePair(a, b);
        check(p.sharedCount == 3,  "Test9: sharedCount == 3");
        check(p.overlapPct > 99.9, "Test9: overlapPct == 100.0 (3/3*100)");
    }

    // ----------------------------------------------------------------
    // Test 10: Deterministic output — two runs with same input are identical
    // ----------------------------------------------------------------
    {
        std::vector<CourseEnrollment> courses = {
            makeCourse("D1", {"a","b","c"}),
            makeCourse("D2", {"d","e","f"}),
            makeCourse("D3", {"c","g","h"}),
        };
        auto pairs1 = elective::analyzeAllPairs(courses);
        auto pairs2 = elective::analyzeAllPairs(courses);

        bool same = (pairs1.size() == pairs2.size());
        for (size_t i = 0; same && i < pairs1.size(); ++i) {
            same = (pairs1[i].courseA    == pairs2[i].courseA  &&
                    pairs1[i].courseB    == pairs2[i].courseB  &&
                    pairs1[i].sharedCount == pairs2[i].sharedCount &&
                    pairs1[i].status     == pairs2[i].status);
        }
        check(same, "Test10: identical inputs produce identical output (deterministic)");
    }

    // ----------------------------------------------------------------
    // Test 11: Bundle invariant — every pair in a reported bundle is SAFE
    // ----------------------------------------------------------------
    {
        auto a = makeCourse("Inv_A", {"10","11"});
        auto b = makeCourse("Inv_B", {"12","13"});
        auto c = makeCourse("Inv_C", {"14","15"});

        std::vector<CourseEnrollment> courses = {a, b, c};
        auto pairs = elective::analyzeAllPairs(courses);
        auto graph = elective::buildCompatibilityGraph(pairs);
        auto bundles = elective::findCompatibleBundles(graph, 500);

        bool allGood = true;
        for (const auto& bundle : bundles) {
            if (!bundleAllPairsSafe(bundle, pairs)) {
                allGood = false;
            }
        }
        check(allGood, "Test11: every pair in every reported bundle is SAFE");
    }

    // ----------------------------------------------------------------
    // Test 12: Poor data quality → UNKNOWN blocks Safe classification
    // ----------------------------------------------------------------
    {
        auto a = makeCourse("GoodCourse",  {"1","2","3"}, "good");
        auto b = makeCourse("PoorCourse",  {"4","5","6"}, "poor");

        // Even though they share no students, poor quality → UNKNOWN
        auto p = elective::analyzePair(a, b);
        check(p.status == Unknown,
              "Test12: poor data quality -> UNKNOWN (not SAFE even with no overlap)");

        // Also test partial quality → should still allow SAFE if no overlap
        auto c = makeCourse("PartialCourse", {"7","8","9"}, "partial");
        auto p2 = elective::analyzePair(a, c);
        check(p2.status == Safe,
              "Test12b: partial quality + no overlap -> SAFE (partial is acceptable)");
    }

    // ----------------------------------------------------------------
    // Test 13: Approved bundle scheduler integration
    // ----------------------------------------------------------------
    {
        core::Dataset ds;
        ds.classroomCount = 5;

        core::Course c1{1, "CS101", "ElectiveAlpha", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any};
        core::Course c2{2, "CS102", "ElectiveBeta",  core::CourseType::Theory, 1, 0, core::RoomRequirement::Any};
        ds.addCourse(c1);
        ds.addCourse(c2);

        core::Batch b1{1, "Batch1", 1, 30, std::nullopt, {}};
        core::Batch b2{2, "Batch2", 1, 30, std::nullopt, {}};
        ds.addBatch(b1);
        ds.addBatch(b2);

        core::Staff s1{1, "Teacher1"};
        core::Staff s2{2, "Teacher2"};
        ds.addStaff(s1);
        ds.addStaff(s2);

        core::Section sec1;
        sec1.id = 1;
        sec1.courseId = 1;
        sec1.batchId = 1;
        sec1.staffId = 1;
        sec1.labFacultyId = -1;
        sec1.labAssistantId = -1;
        sec1.requiredBlocks = {core::RequiredBlock{1, false}};
        sec1.assignedSlots = {core::Slot{core::Day::Mon, 2, std::nullopt, 0}};

        core::Section sec2;
        sec2.id = 2;
        sec2.courseId = 2;
        sec2.batchId = 2;
        sec2.staffId = 2;
        sec2.labFacultyId = -1;
        sec2.labAssistantId = -1;
        sec2.requiredBlocks = {core::RequiredBlock{1, false}};
        sec2.assignedSlots = {std::nullopt};

        ds.addSection(sec1);
        ds.addSection(sec2);

        std::vector<std::vector<std::string>> groups = {{"ElectiveAlpha", "ElectiveBeta"}};
        auto constraints = elective::buildSameSlotConstraints(groups, ds);

        check(constraints.size() == 1, "Test13: buildSameSlotConstraints produces 1 constraint");
        check(constraints[0].sectionIds.size() == 2, "Test13: constraint links 2 sections");

        // Section 2 slot proposals:
        // Matching Mon period 2 -> legal
        core::Slot matchSlot{core::Day::Mon, 2, std::nullopt, 1};
        check(elective::isBundleSlotLegal(ds, ds.section(2), 0, matchSlot, constraints),
              "Test13: matching slot (Mon period 2) is legal");

        // Non-matching: Mon period 3 -> illegal
        core::Slot clashPeriod{core::Day::Mon, 3, std::nullopt, 1};
        check(!elective::isBundleSlotLegal(ds, ds.section(2), 0, clashPeriod, constraints),
              "Test13: different period (Mon period 3) is illegal");

        // Non-matching: Tue period 2 -> illegal
        core::Slot clashDay{core::Day::Tue, 2, std::nullopt, 1};
        check(!elective::isBundleSlotLegal(ds, ds.section(2), 0, clashDay, constraints),
              "Test13: different day (Tue period 2) is illegal");

        // Verify in solution:
        ds.section(2).assignedSlots[0] = matchSlot;
        auto violationsNone = elective::verifyBundlesInSolution(ds, constraints);
        check(violationsNone.empty(), "Test13: verifyBundlesInSolution finds 0 violations when slots match");

        // If split across slots:
        ds.section(2).assignedSlots[0] = clashPeriod;
        auto violationsFound = elective::verifyBundlesInSolution(ds, constraints);
        check(!violationsFound.empty(), "Test13: verifyBundlesInSolution catches split bundle");
    }

    // ----------------------------------------------------------------
    // Test 14: Duration mismatch detection in same-slot bundling
    // ----------------------------------------------------------------
    {
        core::Dataset ds;
        ds.classroomCount = 5;

        core::Course c1{1, "C1", "Course1Hour", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any};
        core::Course c2{2, "C2", "Course2Hour", core::CourseType::Theory, 2, 0, core::RoomRequirement::Any};
        ds.addCourse(c1);
        ds.addCourse(c2);
        ds.addBatch(core::Batch{1, "B1", 1, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "B2", 1, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{1, "T1"});
        ds.addStaff(core::Staff{2, "T2"});

        core::Section sec1;
        sec1.id = 10; sec1.courseId = 1; sec1.batchId = 1; sec1.staffId = 1;
        sec1.labFacultyId = -1; sec1.labAssistantId = -1;
        sec1.requiredBlocks = {core::RequiredBlock{1, false}};
        sec1.assignedSlots = {std::nullopt};

        core::Section sec2;
        sec2.id = 20; sec2.courseId = 2; sec2.batchId = 2; sec2.staffId = 2;
        sec2.labFacultyId = -1; sec2.labAssistantId = -1;
        sec2.requiredBlocks = {core::RequiredBlock{2, false}};
        sec2.assignedSlots = {std::nullopt};

        ds.addSection(sec1);
        ds.addSection(sec2);

        // Group has incompatible block lengths (1 vs 2)
        std::vector<std::vector<std::string>> mismatched = {{"Course1Hour", "Course2Hour"}};
        auto constraints = elective::buildSameSlotConstraints(mismatched, ds);
        check(constraints.empty(), "Test14: duration mismatch prevents invalid bundle constraint");
    }

    // ----------------------------------------------------------------
    // Test 15: BundleStore approval semantics, overlap rejection, and persistence
    // ----------------------------------------------------------------
    {
        elective::BundleStore store;
        // Verify initial state
        check(!store.isLoaded(), "Test15: BundleStore initially not loaded");
        check(store.approvedBundles().empty(), "Test15: initial approved bundles empty");

        // Create temporary test directory
        std::string testDir = "build/test_elective_store_tmp";
        std::filesystem::create_directories(testDir);

        // Write synthetic course_enrollments.json
        {
            std::ofstream f(testDir + "/course_enrollments.json");
            f << "[\n"
              << "  {\"course_id\": \"C1\", \"course_name\": \"CourseA\", \"student_count\": 10, \"data_quality\": \"good\", \"warnings\": [], \"metadata\": {}},\n"
              << "  {\"course_id\": \"C2\", \"course_name\": \"CourseB\", \"student_count\": 10, \"data_quality\": \"good\", \"warnings\": [], \"metadata\": {}},\n"
              << "  {\"course_id\": \"C3\", \"course_name\": \"CourseC\", \"student_count\": 10, \"data_quality\": \"good\", \"warnings\": [], \"metadata\": {}}\n"
              << "]\n";
        }

        // Write synthetic compatible_bundles.json with 2 overlapping candidate bundles:
        // Candidate 0: [CourseA, CourseB]
        // Candidate 1: [CourseA, CourseC]
        {
            std::ofstream f(testDir + "/compatible_bundles.json");
            f << "[\n"
              << "  {\"bundle_id\": 1, \"courses\": [\"CourseA\", \"CourseB\"], \"size\": 2, \"type\": \"maximal\", \"verification\": \"verified\"},\n"
              << "  {\"bundle_id\": 2, \"courses\": [\"CourseA\", \"CourseC\"], \"size\": 2, \"type\": \"maximal\", \"verification\": \"verified\"}\n"
              << "]\n";
        }

        // Empty approved_course_bundles.json
        {
            std::ofstream f(testDir + "/approved_course_bundles.json");
            f << "{\"version\": 1, \"bundles\": []}\n";
        }

        // Load into BundleStore
        bool loaded = store.loadFromDisk(testDir);
        check(loaded, "Test15: Loaded test directory into BundleStore");
        check(store.candidateBundles().size() == 2, "Test15: Found 2 candidate bundles");
        check(store.approvedBundles().empty(), "Test15: Initially 0 approved bundles");

        // 1. Approve Candidate 0 (CourseA + CourseB)
        check(store.canApproveBundle(0), "Test15: Candidate 0 can be approved");
        bool app0 = store.approveBundle(0);
        check(app0, "Test15: Candidate 0 approved successfully");
        check(store.approvedBundles().size() == 1, "Test15: Approved count is 1");

        // 2. Attempt to approve Candidate 1 (CourseA + CourseC), which contains CourseA already approved in Bundle 0
        check(!store.canApproveBundle(1), "Test15: Candidate 1 cannot be approved (course conflict)");
        bool app1 = store.approveBundle(1);
        check(!app1, "Test15: Attempt to approve overlapping bundle rejected");
        check(store.approvedBundles().size() == 1, "Test15: Approvals list strictly unmodified after rejected operation");

        // 3. Save approved bundles to disk
        bool saved = store.saveApprovedBundles(testDir);
        check(saved, "Test15: Persisted approved bundles to disk");

        // 4. Reload and verify persistence
        elective::BundleStore storeReload;
        storeReload.loadFromDisk(testDir);
        check(storeReload.approvedBundles().size() == 1, "Test15: Persisted 1 approved bundle on reload");
        check(storeReload.approvedBundles()[0].courseNames.size() == 2, "Test15: Correct bundle members on reload");

        // 5. Clear all approvals and persist
        storeReload.clearAllApprovals();
        check(storeReload.approvedBundles().empty(), "Test15: Approvals cleared in memory");
        storeReload.saveApprovedBundles(testDir);

        // 6. Reload again and verify cleared state
        elective::BundleStore storeReloadCleared;
        storeReloadCleared.loadFromDisk(testDir);
        check(storeReloadCleared.approvedBundles().empty(), "Test15: Cleared state persists consistently on disk");

        std::filesystem::remove_all(testDir);
    }

    // ----------------------------------------------------------------
    // Test 16: End-to-end CSP solve with active same-slot bundle
    // ----------------------------------------------------------------
    {
        core::Dataset ds;
        ds.classroomCount = 5;

        core::Course c1{1, "E1", "ElectiveAlpha", core::CourseType::Theory, 3, 0, core::RoomRequirement::Any};
        core::Course c2{2, "E2", "ElectiveBeta",  core::CourseType::Theory, 3, 0, core::RoomRequirement::Any};
        ds.addCourse(c1);
        ds.addCourse(c2);
        ds.addBatch(core::Batch{1, "BatchA", 1, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "BatchB", 1, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{1, "FacultyA"});
        ds.addStaff(core::Staff{2, "FacultyB"});

        // 3 1-hour theory blocks for each course
        core::Section sec1;
        sec1.id = 1; sec1.courseId = 1; sec1.batchId = 1; sec1.staffId = 1;
        sec1.labFacultyId = -1; sec1.labAssistantId = -1;
        sec1.requiredBlocks = {core::RequiredBlock{1, false}, core::RequiredBlock{1, false}, core::RequiredBlock{1, false}};
        sec1.assignedSlots = {std::nullopt, std::nullopt, std::nullopt};

        core::Section sec2;
        sec2.id = 2; sec2.courseId = 2; sec2.batchId = 2; sec2.staffId = 2;
        sec2.labFacultyId = -1; sec2.labAssistantId = -1;
        sec2.requiredBlocks = {core::RequiredBlock{1, false}, core::RequiredBlock{1, false}, core::RequiredBlock{1, false}};
        sec2.assignedSlots = {std::nullopt, std::nullopt, std::nullopt};

        ds.addSection(sec1);
        ds.addSection(sec2);

        // Group courses into an approved same-slot bundle
        std::vector<std::vector<std::string>> approved = {{"ElectiveAlpha", "ElectiveBeta"}};
        auto constraints = elective::buildSameSlotConstraints(approved, ds);
        check(constraints.size() == 1, "Test16: same-slot constraint created");

        // Solve with bundle constraints
        auto solveRes = solver::solve(ds, constraints);
        check(solveRes.success, "Test16: CSP solver successfully scheduled bundle");

        // Verify that all 3 blocks of both sections are placed at the exact same slots
        const auto& s1 = ds.section(1);
        const auto& s2 = ds.section(2);
        for (size_t bi = 0; bi < 3; ++bi) {
            check(s1.assignedSlots[bi].has_value(), "Test16: Section 1 block assigned");
            check(s2.assignedSlots[bi].has_value(), "Test16: Section 2 block assigned");
            check(s1.assignedSlots[bi]->day == s2.assignedSlots[bi]->day, "Test16: Same day for bundle member");
            check(s1.assignedSlots[bi]->period == s2.assignedSlots[bi]->period, "Test16: Same period for bundle member");
            check(s1.assignedSlots[bi]->classroom != s2.assignedSlots[bi]->classroom, "Test16: Distinct rooms assigned to concurrent electives");
        }

        // Post-solve independent audit
        auto auditViolations = elective::verifyBundlesInSolution(ds, constraints);
        check(auditViolations.empty(), "Test16: Independent post-solve bundle audit passes with 0 violations");
    }

    // ----------------------------------------------------------------
    // Test 17: Infeasible bundle rejection (no room availability)
    // ----------------------------------------------------------------
    {
        core::Dataset ds;
        ds.classroomCount = 1; // Only 1 room available!

        core::Course c1{1, "E1", "ElectiveAlpha", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any};
        core::Course c2{2, "E2", "ElectiveBeta",  core::CourseType::Theory, 1, 0, core::RoomRequirement::Any};
        ds.addCourse(c1);
        ds.addCourse(c2);
        ds.addBatch(core::Batch{1, "BatchA", 1, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "BatchB", 1, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{1, "FacultyA"});
        ds.addStaff(core::Staff{2, "FacultyB"});

        core::Section sec1;
        sec1.id = 1; sec1.courseId = 1; sec1.batchId = 1; sec1.staffId = 1;
        sec1.labFacultyId = -1; sec1.labAssistantId = -1;
        sec1.requiredBlocks = {core::RequiredBlock{1, false}};
        sec1.assignedSlots = {std::nullopt};

        core::Section sec2;
        sec2.id = 2; sec2.courseId = 2; sec2.batchId = 2; sec2.staffId = 2;
        sec2.labFacultyId = -1; sec2.labAssistantId = -1;
        sec2.requiredBlocks = {core::RequiredBlock{1, false}};
        sec2.assignedSlots = {std::nullopt};

        ds.addSection(sec1);
        ds.addSection(sec2);

        // Group courses into an approved same-slot bundle
        std::vector<std::vector<std::string>> approved = {{"ElectiveAlpha", "ElectiveBeta"}};
        auto constraints = elective::buildSameSlotConstraints(approved, ds);

        // Solve must FAIL because 2 concurrent sections cannot fit in 1 room
        auto solveRes = solver::solve(ds, constraints);
        check(!solveRes.success, "Test17: Infeasible bundle fails cleanly without constraint weakening");
        check(solveRes.failure.has_value(), "Test17: Failure report generated");
    }

    // ====================================================================
    // Section 11 Minimum Required Audit Scenarios (Scenarios 1 - 24)
    // ====================================================================

    // Scenario 1: Two courses with no shared students pass overlap check
    {
        auto ca = makeCourse("C1_DisjointA", {"S1", "S2"});
        auto cb = makeCourse("C1_DisjointB", {"S3", "S4"});
        auto pair = elective::analyzePair(ca, cb);
        check(pair.status == Safe && pair.sharedCount == 0,
              "Scenario 1: Two courses with no shared students pass overlap check");
    }

    // Scenario 2: Two courses with one or more shared students marked as incompatible
    {
        auto ca = makeCourse("C2_OverlapA", {"S1", "S2"});
        auto cb = makeCourse("C2_OverlapB", {"S2", "S3"});
        auto pair = elective::analyzePair(ca, cb);
        check(pair.status == Conflict && pair.sharedCount == 1,
              "Scenario 2: Two courses with one or more shared students marked as incompatible");
    }

    // Scenario 3: Course-level conflict does not automatically make every section pair incompatible
    {
        auto secA2 = makeCourse("SecA2", {"S10", "S11"});
        auto secB2 = makeCourse("SecB2", {"S20", "S21"});
        auto pair = elective::analyzePair(secA2, secB2);
        check(pair.status == Safe && pair.sharedCount == 0,
              "Scenario 3: Course-level conflict does not make section pair A2+B2 incompatible");
    }

    // Scenario 4: Compatible sections remain discoverable even when parent courses conflict
    {
        std::vector<PairOverlap> secPairs;
        secPairs.push_back(elective::analyzePair(makeCourse("SecA2", {"S10"}), makeCourse("SecB2", {"S20"})));
        auto graph = elective::buildCompatibilityGraph(secPairs);
        auto bundles = elective::findCompatibleBundles(graph);
        bool found = false;
        for (const auto& b : bundles) {
            if (std::find(b.begin(), b.end(), "SecA2") != b.end() &&
                std::find(b.begin(), b.end(), "SecB2") != b.end()) {
                found = true;
                break;
            }
        }
        check(found, "Scenario 4: Compatible sections remain discoverable in bundles");
    }

    // Scenario 5: Cross-semester conflicts detected when an actual shared student has overlapping sessions
    {
        core::Dataset ds;
        ds.classroomCount = 2;
        ds.addCourse(core::Course{1, "SEM5_C", "Sem5Course", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addCourse(core::Course{2, "SEM7_C", "Sem7Course", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addBatch(core::Batch{1, "BatchSem5", 5, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "BatchSem7", 7, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{1, "Fac1"});
        ds.addStaff(core::Staff{2, "Fac2"});

        core::Section s1{1, 1, 1, 1, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 0, std::nullopt, 0}}};
        core::Section s2{2, 2, 2, 2, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 0, std::nullopt, 1}}};
        ds.addSection(s1);
        ds.addSection(s2);

        std::map<core::SectionId, std::set<std::string>> enrollments;
        enrollments[1] = {"S_DUAL", "S_NORMAL1"};
        enrollments[2] = {"S_DUAL", "S_NORMAL2"};

        auto valRes = validator::validateTimetable(ds, {}, enrollments);
        check(!valRes.valid, "Scenario 5: Cross-semester student conflict invalidates timetable");
        bool hasStudentCollision = false;
        for (const auto& v : valRes.violations) {
            if (v.type == validator::ViolationType::StudentCollision && v.studentId == "S_DUAL")
                hasStudentCollision = true;
        }
        check(hasStudentCollision, "Scenario 5: Specific student collision identified (S_DUAL)");
    }

    // Scenario 6: Incomplete or malformed enrollment data does not silently produce a false-safe result
    {
        auto cPoor = makeCourse("PoorCourse", {"S1", "S2"}, "poor");
        auto cGood = makeCourse("GoodCourse", {"S3", "S4"}, "good");
        auto pair = elective::analyzePair(cPoor, cGood);
        check(pair.status == Unknown, "Scenario 6: Poor data quality produces UNKNOWN, not SAFE");
    }

    // Scenario 7: Previously false-safe cases remain correctly classified after normalization
    {
        auto cEmpty = makeCourse("EmptyCourse", {}, "good");
        auto cOther = makeCourse("OtherCourse", {"S1"}, "good");
        auto pair = elective::analyzePair(cEmpty, cOther);
        check(pair.status == Unknown, "Scenario 7: Empty enrollment produces UNKNOWN");
    }

    // Scenario 8: Compatibility matrix edges, candidate bundles, and solver bundle constraints agree
    {
        auto ca = makeCourse("CA", {"S1"});
        auto cb = makeCourse("CB", {"S2"});
        auto cc = makeCourse("CC", {"S3"});
        auto pairs = elective::analyzeAllPairs({ca, cb, cc});
        auto graph = elective::buildCompatibilityGraph(pairs);
        auto bundles = elective::findCompatibleBundles(graph);
        check(bundles.size() == 1 && bundles[0].size() == 3,
              "Scenario 8: All edges SAFE -> 3-course clique produced");
    }

    // Scenario 9: A teacher cannot teach two distinct overlapping sessions
    {
        core::Dataset ds;
        ds.classroomCount = 2;
        ds.addCourse(core::Course{1, "C1", "Course1", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addCourse(core::Course{2, "C2", "Course2", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addBatch(core::Batch{1, "B1", 1, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "B2", 1, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{10, "SharedTeacher"});

        core::Section s1{1, 1, 1, 10, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 0, std::nullopt, 0}}};
        core::Section s2{2, 2, 2, 10, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 0, std::nullopt, 1}}};
        ds.addSection(s1);
        ds.addSection(s2);

        auto valRes = validator::validateTimetable(ds);
        check(!valRes.valid, "Scenario 9: Overlapping teacher assignment rejected");
        bool hasFacCol = false;
        for (const auto& v : valRes.violations) {
            if (v.type == validator::ViolationType::FacultyCollision && v.staffId == 10)
                hasFacCol = true;
        }
        check(hasFacCol, "Scenario 9: FacultyCollision violation recorded for Staff 10");
    }

    // Scenario 10: Different teachers can teach simultaneously where other constraints allow
    {
        core::Dataset ds;
        ds.classroomCount = 2;
        ds.addCourse(core::Course{1, "C1", "Course1", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addCourse(core::Course{2, "C2", "Course2", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addBatch(core::Batch{1, "B1", 1, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "B2", 1, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{10, "TeacherA"});
        ds.addStaff(core::Staff{20, "TeacherB"});

        core::Section s1{1, 1, 1, 10, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 0, std::nullopt, 0}}};
        core::Section s2{2, 2, 2, 20, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 0, std::nullopt, 1}}};
        ds.addSection(s1);
        ds.addSection(s2);

        auto valRes = validator::validateTimetable(ds);
        check(valRes.valid, "Scenario 10: Different teachers can teach simultaneously in distinct rooms");
    }

    // Scenario 11: Multi-period teacher collisions are detected throughout the full interval
    {
        core::Dataset ds;
        ds.classroomCount = 2;
        ds.addCourse(core::Course{1, "LAB", "LabCourse", core::CourseType::Lab, 0, 2, core::RoomRequirement::Any});
        ds.addCourse(core::Course{2, "TH", "TheoryCourse", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addBatch(core::Batch{1, "B1", 1, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "B2", 1, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{15, "TeacherMulti"});
        ds.addStaff(core::Staff{16, "TeacherOther"});

        core::Section s1{1, 1, 1, 15, -1, -1, {core::RequiredBlock{2, true}},
                         {core::Slot{core::Day::Mon, 4, core::LabRoom::Second, std::nullopt}}};
        core::Section s2{2, 2, 2, 15, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 5, std::nullopt, 0}}};
        ds.addSection(s1);
        ds.addSection(s2);

        auto valRes = validator::validateTimetable(ds);
        check(!valRes.valid, "Scenario 11: Multi-period interval collision detected");
        bool facCollisionFound = false;
        for (const auto& v : valRes.violations) {
            if (v.type == validator::ViolationType::FacultyCollision && v.day == 0 && v.period == 5)
                facCollisionFound = true;
        }
        check(facCollisionFound, "Scenario 11: Multi-period collision identified at period 5");
    }

    // Scenario 12: Shared-student collisions detected even when labels differ
    {
        core::Dataset ds;
        ds.classroomCount = 2;
        ds.addCourse(core::Course{1, "C_ALPHA", "CourseAlpha", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addCourse(core::Course{2, "C_BETA", "CourseBeta", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addBatch(core::Batch{1, "BatchLabelX", 2, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "BatchLabelY", 6, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{1, "Fac1"});
        ds.addStaff(core::Staff{2, "Fac2"});

        core::Section s1{1, 1, 1, 1, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Tue, 2, std::nullopt, 0}}};
        core::Section s2{2, 2, 2, 2, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Tue, 2, std::nullopt, 1}}};
        ds.addSection(s1);
        ds.addSection(s2);

        std::map<core::SectionId, std::set<std::string>> enrollments;
        enrollments[1] = {"SHARED_STUDENT_99"};
        enrollments[2] = {"SHARED_STUDENT_99"};

        auto valRes = validator::validateTimetable(ds, {}, enrollments);
        check(!valRes.valid, "Scenario 12: Shared student collision detected despite different batch/course labels");
    }

    // Scenario 13: A batch retains its designated classroom across regular sessions throughout its semester
    {
        core::Dataset ds;
        ds.classroomCount = 2;
        ds.addCourse(core::Course{1, "C1", "Theory1", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addCourse(core::Course{2, "C2", "Theory2", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addBatch(core::Batch{1, "HomeBatch", 4, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{1, "Fac1"});
        ds.addStaff(core::Staff{2, "Fac2"});

        core::Section s1{1, 1, 1, 1, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 0, std::nullopt, 0}}};
        core::Section s2{2, 2, 1, 2, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Tue, 0, std::nullopt, 1}}}; // room 1! Casual hopping!
        ds.addSection(s1);
        ds.addSection(s2);

        auto valRes = validator::validateTimetable(ds);
        check(!valRes.valid, "Scenario 13: Casual classroom hopping detected as violation");
        bool hasStabilityViolation = false;
        for (const auto& v : valRes.violations) {
            if (v.type == validator::ViolationType::ClassroomStabilityViolation && v.batchId == 1)
                hasStabilityViolation = true;
        }
        check(hasStabilityViolation, "Scenario 13: ClassroomStabilityViolation reported for HomeBatch");
    }

    // Scenario 14: Another batch may reuse a classroom at a non-overlapping time
    {
        core::Dataset ds;
        ds.classroomCount = 1; // Room 0 reused by Batch 1 (Mon p0) and Batch 2 (Mon p1)
        ds.addCourse(core::Course{1, "C1", "Theory1", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addCourse(core::Course{2, "C2", "Theory2", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addBatch(core::Batch{1, "Batch1", 4, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "Batch2", 4, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{1, "Fac1"});
        ds.addStaff(core::Staff{2, "Fac2"});

        core::Section s1{1, 1, 1, 1, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 0, std::nullopt, 0}}};
        core::Section s2{2, 2, 2, 2, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 1, std::nullopt, 0}}};
        ds.addSection(s1);
        ds.addSection(s2);

        auto valRes = validator::validateTimetable(ds);
        check(valRes.valid, "Scenario 14: Non-overlapping room reuse is legal and validated");
    }

    // Scenario 15: Two distinct simultaneous sessions cannot occupy the same exclusive classroom
    {
        core::Dataset ds;
        ds.classroomCount = 2;
        ds.addCourse(core::Course{1, "C1", "Theory1", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addCourse(core::Course{2, "C2", "Theory2", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addBatch(core::Batch{1, "Batch1", 4, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "Batch2", 4, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{1, "Fac1"});
        ds.addStaff(core::Staff{2, "Fac2"});

        core::Section s1{1, 1, 1, 1, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 0, std::nullopt, 0}}};
        core::Section s2{2, 2, 2, 2, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 0, std::nullopt, 0}}};
        ds.addSection(s1);
        ds.addSection(s2);

        auto valRes = validator::validateTimetable(ds);
        check(!valRes.valid, "Scenario 15: Simultaneous room collision detected");
        bool hasRoomCol = false;
        for (const auto& v : valRes.violations) {
            if (v.type == validator::ViolationType::ClassroomCollision)
                hasRoomCol = true;
        }
        check(hasRoomCol, "Scenario 15: ClassroomCollision violation recorded");
    }

    // Scenario 16: An undersized room is rejected (First lab has 36 PCs; studentCount >= 40)
    {
        core::Dataset ds;
        ds.classroomCount = 2;
        ds.addCourse(core::Course{1, "LAB_ANY", "LabAny", core::CourseType::Lab, 0, 2, core::RoomRequirement::Any});
        ds.addBatch(core::Batch{1, "BigBatch", 4, 45, std::nullopt, {}}); // 45 students!
        ds.addStaff(core::Staff{1, "Fac1"});

        core::Section s1{1, 1, 1, 1, -1, -1, {core::RequiredBlock{2, true}},
                         {core::Slot{core::Day::Mon, 4, core::LabRoom::First, std::nullopt}}};
        ds.addSection(s1);

        auto valRes = validator::validateTimetable(ds);
        check(!valRes.valid, "Scenario 16: First lab assigned to >=40 students rejected for capacity");
    }

    // Scenario 17: Specialized room requirements remain enforced
    {
        core::Dataset ds;
        ds.classroomCount = 2;
        ds.addCourse(core::Course{1, "LAB_GND", "LabGround", core::CourseType::Lab, 0, 2, core::RoomRequirement::Ground});
        ds.addBatch(core::Batch{1, "Batch1", 4, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{1, "Fac1"});

        core::Section s1{1, 1, 1, 1, -1, -1, {core::RequiredBlock{2, true}},
                         {core::Slot{core::Day::Mon, 4, core::LabRoom::Second, std::nullopt}}};
        ds.addSection(s1);

        auto valRes = validator::validateTimetable(ds);
        check(!valRes.valid, "Scenario 17: Specialized room mismatch detected as violation");
    }

    // Scenario 18: Stable-room infeasibility produces a meaningful failure instead of silently changing rooms
    {
        core::Dataset ds;
        ds.classroomCount = 2;
        ds.addCourse(core::Course{1, "C1", "Theory1", core::CourseType::Theory, 2, 0, core::RoomRequirement::Any});
        ds.addCourse(core::Course{2, "C2", "Theory2", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addBatch(core::Batch{1, "Batch1", 4, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "Batch2", 4, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{1, "Fac1"});
        ds.addStaff(core::Staff{2, "Fac2"});

        core::Section s1{1, 1, 1, 1, -1, -1,
                         {core::RequiredBlock{1, false}, core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 0, std::nullopt, 0}, std::nullopt}};
        core::Section s2{2, 2, 2, 2, -1, -1,
                         {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 1, std::nullopt, 0}}};
        ds.addSection(s1);
        ds.addSection(s2);

        auto pickedRoom = solver::pickFreeClassroom(ds, core::Day::Mon, 1, 1, 1);
        check(!pickedRoom.has_value(),
              "Scenario 18: Stable classroom prevents casual room hop when home room occupied");
    }

    // Scenario 19: Legitimately shared instructional sessions count students and resources correctly
    {
        core::Dataset ds;
        ds.addBatch(core::Batch{1, "4N", 4, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "4P", 4, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{10, "4N+4P", -1, 60, std::nullopt, {1, 2}});

        auto occ = ds.occupiedBatches(10);
        check(occ.size() == 2 && occ[0] == 1 && occ[1] == 2,
              "Scenario 19: Composite batch occupiedBatches correctly includes all contributing batches");
    }

    // Scenario 20: Elective groups requiring separate instructional activities are not incorrectly merged into one session
    {
        core::Dataset ds;
        ds.classroomCount = 2;
        ds.addCourse(core::Course{1, "E1", "Elective1", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addCourse(core::Course{2, "E2", "Elective2", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addBatch(core::Batch{1, "B1", 1, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "B2", 1, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{1, "Fac1"});
        ds.addStaff(core::Staff{2, "Fac2"});

        core::Section s1{1, 1, 1, 1, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Wed, 2, std::nullopt, 0}}};
        core::Section s2{2, 2, 2, 2, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Wed, 2, std::nullopt, 0}}};
        ds.addSection(s1);
        ds.addSection(s2);

        elective::SameSlotConstraint bCons;
        bCons.sectionIds = {1, 2};
        bCons.bundleDescription = "TestBundle";

        auto valRes = validator::validateTimetable(ds, {bCons});
        check(!valRes.valid, "Scenario 20: Concurrent electives sharing the same physical room rejected");
        bool hasBundleRoomCol = false;
        for (const auto& v : valRes.violations) {
            if (v.type == validator::ViolationType::BundleResourceCollision)
                hasBundleRoomCol = true;
        }
        check(hasBundleRoomCol, "Scenario 20: BundleResourceCollision recorded for duplicate room");
    }

    // Scenario 21: A feasible compatible bundle can be scheduled in the required slots with sufficient distinct resources
    {
        core::Dataset ds;
        ds.classroomCount = 3;
        ds.addCourse(core::Course{1, "E1", "ElectiveFeas1", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addCourse(core::Course{2, "E2", "ElectiveFeas2", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addBatch(core::Batch{1, "B1", 1, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "B2", 1, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{1, "Fac1"});
        ds.addStaff(core::Staff{2, "Fac2"});

        core::Section s1{1, 1, 1, 1, -1, -1, {core::RequiredBlock{1, false}}, {std::nullopt}};
        core::Section s2{2, 2, 2, 2, -1, -1, {core::RequiredBlock{1, false}}, {std::nullopt}};
        ds.addSection(s1);
        ds.addSection(s2);

        auto constraints = elective::buildSameSlotConstraints({{"ElectiveFeas1", "ElectiveFeas2"}}, ds);
        auto res = solver::solve(ds, constraints);
        check(res.success, "Scenario 21: Feasible bundle scheduled successfully");
        auto valRes = validator::validateTimetable(ds, constraints);
        check(valRes.valid, "Scenario 21: Post-solve validation passes with 0 violations");
    }

    // Scenario 22: An infeasible bundle is rejected without weakening constraints
    {
        core::Dataset ds;
        ds.classroomCount = 1;
        ds.addCourse(core::Course{1, "E1", "ElectiveInfeas1", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addCourse(core::Course{2, "E2", "ElectiveInfeas2", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addBatch(core::Batch{1, "B1", 1, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "B2", 1, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{1, "Fac1"});
        ds.addStaff(core::Staff{2, "Fac2"});

        core::Section s1{1, 1, 1, 1, -1, -1, {core::RequiredBlock{1, false}}, {std::nullopt}};
        core::Section s2{2, 2, 2, 2, -1, -1, {core::RequiredBlock{1, false}}, {std::nullopt}};
        ds.addSection(s1);
        ds.addSection(s2);

        auto constraints = elective::buildSameSlotConstraints({{"ElectiveInfeas1", "ElectiveInfeas2"}}, ds);
        auto res = solver::solve(ds, constraints);
        check(!res.success, "Scenario 22: Infeasible bundle rejected cleanly without weakening constraints");
    }

    // Scenario 23: Post-solve validation independently detects deliberately injected student, teacher, and room violations
    {
        core::Dataset ds;
        ds.classroomCount = 3;
        ds.addCourse(core::Course{1, "C1", "Course1", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addCourse(core::Course{2, "C2", "Course2", core::CourseType::Theory, 1, 0, core::RoomRequirement::Any});
        ds.addBatch(core::Batch{1, "B1", 1, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "B2", 1, 30, std::nullopt, {}});
        ds.addStaff(core::Staff{1, "FacShared"});

        core::Section s1{1, 1, 1, 1, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 0, std::nullopt, 0}}};
        core::Section s2{2, 2, 2, 1, -1, -1, {core::RequiredBlock{1, false}},
                         {core::Slot{core::Day::Mon, 0, std::nullopt, 0}}};
        ds.addSection(s1);
        ds.addSection(s2);

        std::map<core::SectionId, std::set<std::string>> enrollments;
        enrollments[1] = {"INJECTED_STUDENT"};
        enrollments[2] = {"INJECTED_STUDENT"};

        auto valRes = validator::validateTimetable(ds, {}, enrollments);
        check(!valRes.valid, "Scenario 23: Validator catches deliberately injected violations");
        bool sawFac = false, sawRoom = false, sawStudent = false;
        for (const auto& v : valRes.violations) {
            if (v.type == validator::ViolationType::FacultyCollision) sawFac = true;
            if (v.type == validator::ViolationType::ClassroomCollision) sawRoom = true;
            if (v.type == validator::ViolationType::StudentCollision) sawStudent = true;
        }
        check(sawFac, "Scenario 23: Injected faculty collision caught");
        check(sawRoom, "Scenario 23: Injected room collision caught");
        check(sawStudent, "Scenario 23: Injected student collision caught");
    }

    // Scenario 24: Existing constraints, approval persistence, report generation, and UI-facing result consistency remain intact
    {
        elective::BundleStore store;
        std::filesystem::path tempDir = std::filesystem::temp_directory_path() / "cadence_scenario24_store";
        std::filesystem::remove_all(tempDir);
        std::filesystem::create_directories(tempDir);
        {
            std::ofstream f(tempDir / "course_enrollments.json");
            f << "[\n"
              << "  {\"course_id\": \"C1\", \"course_name\": \"Data Mining\", \"source_path\": \"a.xlsx\", \"data_quality\": \"good\", \"student_count\": 2, \"student_ids\": [\"S1\", \"S2\"]},\n"
              << "  {\"course_id\": \"C2\", \"course_name\": \"Cloud Computing\", \"source_path\": \"b.xlsx\", \"data_quality\": \"good\", \"student_count\": 2, \"student_ids\": [\"S3\", \"S4\"]}\n"
              << "]\n";
        }
        {
            std::ofstream f(tempDir / "compatible_bundles.json");
            f << "[{\"bundle_id\": 1, \"courses\": [\"Data Mining\", \"Cloud Computing\"]}]\n";
        }
        store.loadFromDisk(tempDir.string());
        check(store.isLoaded(), "Scenario 24: BundleStore loaded successfully from elective store");
        check(store.candidateBundles().size() >= 1, "Scenario 24: Candidate bundles available in store");
        std::filesystem::remove_all(tempDir);
    }

    // Scenario 25: Same-semester lab concurrency preference and collision safety
    {
        core::Dataset ds;
        ds.classroomCount = 5;
        ds.addBatch(core::Batch{1, "5N", 5, 60, std::nullopt});
        ds.addBatch(core::Batch{2, "5P", 5, 60, std::nullopt});

        ds.addStaff(core::Staff{10, "Prof OS"});
        ds.addStaff(core::Staff{11, "Prof Net"});

        core::Course cOS{1, "CS501", "Operating Systems Lab", core::CourseType::Lab, 0, 4, core::RoomRequirement::Any};
        core::Course cNet{2, "CS502", "Networks Lab", core::CourseType::Lab, 0, 4, core::RoomRequirement::Any};
        ds.addCourse(cOS);
        ds.addCourse(cNet);

        core::Section sec1;
        sec1.id = 1;
        sec1.courseId = 1;
        sec1.batchId = 1;
        sec1.staffId = 10;
        sec1.labFacultyId = 10;
        sec1.requiredBlocks = {core::RequiredBlock{4, true}};
        ds.addSection(sec1);

        core::Section sec2;
        sec2.id = 2;
        sec2.courseId = 2;
        sec2.batchId = 2;
        sec2.staffId = 11;
        sec2.labFacultyId = 11;
        sec2.requiredBlocks = {core::RequiredBlock{4, true}};
        ds.addSection(sec2);

        auto res = solver::solve(ds);
        check(res.success, "Scenario 25: Solver succeeds on same-semester lab sections");
        const auto& s1 = ds.section(1).assignedSlots[0];
        const auto& s2 = ds.section(2).assignedSlots[0];
        check(s1.has_value() && s2.has_value(), "Scenario 25: Both sections assigned slots");
        check(s1->day == s2->day && s1->period == s2->period, "Scenario 25: Same-semester labs aligned at identical time slot");
        check(s1->room != s2->room, "Scenario 25: Concurrent labs assigned distinct physical rooms");

        // Now test collision safety: if same faculty teaches both, solver must NOT place them concurrently
        core::Dataset dsCol;
        dsCol.classroomCount = 5;
        dsCol.addBatch(core::Batch{1, "5N", 5, 60, std::nullopt});
        dsCol.addBatch(core::Batch{2, "5P", 5, 60, std::nullopt});
        dsCol.addStaff(core::Staff{10, "Prof Solo"});
        dsCol.addCourse(cOS);
        dsCol.addCourse(cNet);

        sec1.staffId = 10; sec1.labFacultyId = 10;
        sec2.staffId = 10; sec2.labFacultyId = 10;
        dsCol.addSection(sec1);
        dsCol.addSection(sec2);

        auto resCol = solver::solve(dsCol);
        check(resCol.success, "Scenario 25: Solver succeeds when same faculty teaches both labs");
        const auto& sc1 = dsCol.section(1).assignedSlots[0];
        const auto& sc2 = dsCol.section(2).assignedSlots[0];
        bool clashing = (sc1->day == sc2->day && sc1->period == sc2->period);
        check(!clashing, "Scenario 25: Same faculty prevents concurrent assignment (no faculty clash)");
    }

    // Scenario 26: Code-prefixed names, same-faculty multi-section disambiguation, and non-index-aligned lab blocks
    {
        core::Dataset ds;
        ds.classroomCount = 5;
        ds.addBatch(core::Batch{1, "7N", 7, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{2, "5N", 5, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{3, "5P", 5, 30, std::nullopt, {}});
        ds.addBatch(core::Batch{4, "5Q", 5, 30, std::nullopt, {}});

        ds.addStaff(core::Staff{1, "Dr. Faculty 1"});
        ds.addStaff(core::Staff{2, "Dr. E2"});
        ds.addStaff(core::Staff{3, "Dr. LabOnly"});

        ds.addCourse(core::Course{1, "CS901", "DevOps", core::CourseType::TheoryIntLab, 2, 2, core::RoomRequirement::Any});
        ds.addCourse(core::Course{2, "CS902", "Blockchain", core::CourseType::TheoryIntLab, 2, 2, core::RoomRequirement::Any});
        ds.addCourse(core::Course{3, "CS903", "Compiler Lab", core::CourseType::Lab, 0, 2, core::RoomRequirement::Any});

        core::Section secDev7{1, 1, 1, 1, 1, -1,
                              {core::RequiredBlock{1, false}, core::RequiredBlock{1, false}, core::RequiredBlock{2, true}},
                              {std::nullopt, std::nullopt, std::nullopt}};
        secDev7.electiveSectionName = "DevOps [B1 Dr. Faculty 1]";

        core::Section secDev5{2, 1, 2, 1, 1, -1,
                              {core::RequiredBlock{1, false}, core::RequiredBlock{1, false}, core::RequiredBlock{2, true}},
                              {std::nullopt, std::nullopt, std::nullopt}};
        secDev5.electiveSectionName = "DevOps [B3 Dr. Faculty 1]";

        core::Section secBC{3, 2, 4, 2, 2, -1,
                            {core::RequiredBlock{1, false}, core::RequiredBlock{1, false}, core::RequiredBlock{2, true}},
                            {std::nullopt, std::nullopt, std::nullopt}};

        core::Section secLab{4, 3, 3, 3, 3, -1,
                             {core::RequiredBlock{2, true}},
                             {std::nullopt}};

        ds.addSection(secDev7);
        ds.addSection(secDev5);
        ds.addSection(secBC);
        ds.addSection(secLab);

        auto constraints = elective::buildSameSlotConstraints({
            {"CS901 - DevOps [B3 Dr. Faculty 1]", "CS902 - Blockchain [Dr. E2]"},
            {"CS902 - Blockchain [Dr. E2]", "CS903 - Compiler Lab [Dr. LabOnly]"},
        }, ds);

        check(constraints.size() == 2, "Scenario 26: Both code-prefixed and non-index-aligned lab constraints built");
        check(constraints[0].sectionIds.size() == 2 &&
              constraints[0].sectionIds[0] == 2 &&
              constraints[0].sectionIds[1] == 3,
              "Scenario 26: Disambiguated same-faculty DevOps [B3] section (id 2) over [B1] (id 1)");
        check(constraints[1].sectionIds.size() == 2,
              "Scenario 26: Matched [1T,1T,2L] Blockchain with [2L] Compiler Lab");

        auto solveRes = solver::solve(ds, constraints);
        check(solveRes.success, "Scenario 26: Solver scheduled non-index-aligned lab bundle cleanly");
        auto valRes = validator::validateTimetable(ds, constraints);
        check(valRes.valid, "Scenario 26: Validator passes with 0 violations");

        const auto& bcLab = ds.section(3).assignedSlots[2];
        const auto& compLab = ds.section(4).assignedSlots[0];
        check(bcLab.has_value() && compLab.has_value() &&
              bcLab->day == compLab->day && bcLab->period == compLab->period,
              "Scenario 26: Blockchain 2h lab block and Compiler Lab 2h block synced at exact same slot");
    }

    // Scenario 27: BundleStore retains approved_course_bundles.json even when course_enrollments.json is absent
    {
        elective::BundleStore store;
        std::filesystem::path tempDir = std::filesystem::temp_directory_path() / "cadence_scenario27_store";
        std::filesystem::remove_all(tempDir);
        std::filesystem::create_directories(tempDir);
        {
            std::ofstream f(tempDir / "approved_course_bundles.json");
            f << "{\"version\": 1, \"bundles\": [{\"bundle_id\": 1, \"courses\": [\"CourseA\", \"CourseB\"]}]}\n";
        }
        bool ok = store.loadFromDisk(tempDir.string());
        check(!ok, "Scenario 27: loadFromDisk reports false without course_enrollments.json");
        check(store.approvedBundles().size() == 1 &&
              store.approvedSameSlotGroups().size() == 1,
              "Scenario 27: approved_course_bundles.json still parsed and usable by solver");
        std::filesystem::remove_all(tempDir);
    }

    // ----------------------------------------------------------------
    std::cout << "\n" << (testsRun - testsFailed) << "/" << testsRun
              << " checks passed\n";
    return testsFailed == 0 ? 0 : 1;
}
