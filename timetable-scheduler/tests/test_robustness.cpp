// Regression tests for engine robustness: JSON string decoding, dataset
// loader integrity checks, validator intra-section overlap detection, and
// solver self-overlap protection. Each section reproduces a defect that was
// found during the project audit.
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>

#include "../src/core/dataset.h"
#include "../src/elective/bundle_store.h"
#include "../src/io/json_loader.h"
#include "../src/io/json_string.h"
#include "../src/solver/constraints.h"
#include "../src/solver/csp.h"
#include "../src/validator/timetable_validator.h"

namespace fs = std::filesystem;

namespace {
int testsRun = 0;
int testsFailed = 0;
void check(bool cond, const std::string& label) {
    ++testsRun;
    if (!cond) { ++testsFailed; std::cerr << "FAILED: " << label << "\n"; }
    else std::cout << "ok: " << label << "\n";
}

std::string decode(const std::string& literal, bool* ok = nullptr) {
    size_t pos = 0;
    std::string out;
    bool r = jsonstr::decodeAt(literal, pos, out);
    if (ok) *ok = r;
    return out;
}

std::string tempPath(const std::string& name) {
    return (fs::temp_directory_path() / ("tt_robust_" + name)).string();
}

void writeFile(const std::string& path, const std::string& text) {
    std::ofstream f(path, std::ios::binary);
    f << text;
}

std::string baseDataset(const std::string& staffName = "Dr. Smith", const std::string& batchExtra = "") {
    return std::string(R"({"courses":[{"id":1,"code":"C1","name":"Math","type":"Theory","theoryHours":3,"labHours":0,"requiredRoom":"Any"}],
"staff":[{"id":1,"name":")") + staffName + R"("}],
"batches":[{"id":1,"label":"A","semester":3,"parentId":null,"studentCount":40,"contributingBatchIds":[])" + batchExtra + R"(}],
"offerings":[{"courseId":1,"batchId":1,"staffId":1,"labFacultyId":null,"labAssistantId":null}],
"classroomCount":5,"classroomCapacity":80})";
}

bool loadFails(const std::string& json, std::string& msg) {
    std::string p = tempPath("ds.json");
    writeFile(p, json);
    try { io::loadDataset(p); fs::remove(p); return false; }
    catch (const std::exception& e) { msg = e.what(); fs::remove(p); return true; }
}

void testJsonStringDecoding() {
    check(decode("\"abc\"") == "abc", "plain string decodes");
    check(decode("\"Jos\\u00e9\"") == "Jos\xC3\xA9", "\\u00e9 decodes to UTF-8 e-acute (was 'Josu00e9')");
    check(decode("\"a\\u2013b\"") == "a\xE2\x80\x93" "b", "\\u2013 (en dash) decodes to 3-byte UTF-8");
    check(decode("\"\\ud83d\\ude00\"") == "\xF0\x9F\x98\x80", "surrogate pair decodes to 4-byte UTF-8");
    check(decode("\"\\ud83d\"") == "\xEF\xBF\xBD", "lone high surrogate becomes U+FFFD");
    check(decode("\"q\\\"q\\\\\"") == "q\"q\\", "escaped quote and backslash");
    bool ok = true;
    decode("\"unterminated", &ok);
    check(!ok, "unterminated string reports failure");
    decode("\"ends with backslash\\", &ok);
    check(!ok, "trailing backslash at EOF does not read out of bounds");
    decode("\"bad\\u12\"", &ok);
    check(ok, "malformed \\u escape is tolerated without crashing");
}

void testLoader() {
    {
        std::string p = tempPath("uni.json");
        writeFile(p, baseDataset("Dr. Jos\\u00e9 M\\u00fcller"));
        auto ds = io::loadDataset(p);
        fs::remove(p);
        check(ds.staffList().at(0).name == "Dr. Jos\xC3\xA9 M\xC3\xBC" "ller",
              "loader decodes escaped non-ASCII staff names");
    }
    std::string msg;
    {
        std::string j = baseDataset();
        j.replace(j.find("\"batchId\":1"), 11, "\"batchId\":99");
        check(loadFails(j, msg) && msg.find("unknown batchId 99") != std::string::npos,
              "offering with unknown batch is a clean error (was uncaught abort)");
    }
    {
        std::string j = baseDataset();
        j.replace(j.find("\"courseId\":1"), 12, "\"courseId\":7");
        check(loadFails(j, msg) && msg.find("unknown courseId 7") != std::string::npos,
              "offering with unknown course is a clean error");
    }
    {
        std::string j = baseDataset();
        j.replace(j.find("\"staffId\":1"), 11, "\"staffId\":42");
        check(loadFails(j, msg) && msg.find("unknown staffId 42") != std::string::npos,
              "offering with unknown staff is a clean error");
    }
    {
        std::string j = baseDataset();
        j.replace(j.find("\"parentId\":null"), 15, "\"parentId\":1");
        check(loadFails(j, msg) && msg.find("cyclic") != std::string::npos,
              "parentId cycle is rejected (was an infinite loop)");
    }
    {
        std::string j = baseDataset("x", ",");
        check(loadFails(baseDataset() + " trailing", msg), "trailing garbage after JSON is rejected");
    }
    {
        std::string j = baseDataset();
        j.replace(j.find("\"studentCount\":40"), 17, "\"studentCount\":4e1");
        std::string p = tempPath("exp.json");
        writeFile(p, j);
        auto ds = io::loadDataset(p);
        fs::remove(p);
        check(ds.batches().at(0).studentCount == 40, "exponent notation numbers parse");
    }
    {
        std::string j = baseDataset();
        j.replace(j.find("\"classroomCount\":5,"), 18, "");
        std::string p = tempPath("miss.json");
        std::string j2 = std::string(R"({"courses":[],"staff":[]})");
        check(loadFails(j2, msg) && msg.find("missing a required field") != std::string::npos,
              "missing top-level key gives a readable error");
    }
}

core::Dataset twoBlockSection(core::Slot a, core::Slot b) {
    core::Dataset ds;
    core::Course c; c.id = 1; c.code = "C1"; c.name = "Math"; c.theoryHours = 2;
    ds.addCourse(c);
    ds.addStaff(core::Staff{1, "Dr. A"});
    core::Batch batch; batch.id = 1; batch.label = "A"; batch.semester = 3; batch.studentCount = 30;
    ds.addBatch(batch);
    ds.classroomCount = 5;
    core::Section s;
    s.id = 1; s.courseId = 1; s.batchId = 1; s.staffId = 1;
    s.requiredBlocks = {{1, false}, {1, false}};
    s.assignedSlots = {a, b};
    ds.addSection(s);
    return ds;
}

void testValidatorSelfOverlap() {
    core::Slot a{core::Day::Mon, 2, std::nullopt, 0};
    core::Slot sameTime{core::Day::Mon, 2, std::nullopt, 0};
    core::Slot otherTime{core::Day::Mon, 5, std::nullopt, 0};

    auto bad = validator::validateTimetable(twoBlockSection(a, sameTime));
    check(!bad.valid, "validator flags two blocks of one section at the same time (was reported valid)");
    bool hasBatch = false, hasFaculty = false, hasRoom = false;
    for (const auto& v : bad.violations) {
        hasBatch |= v.type == validator::ViolationType::BatchCollision;
        hasFaculty |= v.type == validator::ViolationType::FacultyCollision;
        hasRoom |= v.type == validator::ViolationType::ClassroomCollision;
    }
    check(hasBatch && hasFaculty && hasRoom, "self-overlap reported as batch, faculty and classroom collision");

    auto good = validator::validateTimetable(twoBlockSection(a, otherTime));
    check(good.valid, "same section at different times stays valid (no false positive)");

    // A bundle containing the section must not exempt its own self-overlap.
    elective::SameSlotConstraint bundle;
    bundle.sectionIds = {1};
    bundle.bundleDescription = "self";
    auto withBundle = validator::validateTimetable(twoBlockSection(a, sameTime), {bundle});
    check(!withBundle.valid, "bundle membership does not exempt intra-section overlap");
}

void testSolverSelfOverlap() {
    // Unassigned staff (-1) removes the same-staff guard; the block-vs-block
    // check must still refuse to stack two blocks of one section.
    core::Dataset ds = twoBlockSection(core::Slot{core::Day::Mon, 2, std::nullopt, 0}, core::Slot{});
    ds.sections()[0].staffId = -1;
    ds.sections()[0].assignedSlots[1] = std::nullopt;
    core::Slot candidate{core::Day::Mon, 2, std::nullopt, std::nullopt};
    check(!solver::isSlotLegal(ds, ds.sections()[0], 1, candidate),
          "isSlotLegal refuses to overlap a section's own other block");
    core::Slot elsewhere{core::Day::Tue, 6, std::nullopt, std::nullopt};
    check(solver::isSlotLegal(ds, ds.sections()[0], 1, elsewhere),
          "isSlotLegal still accepts a different-day slot");
}

void testBundleStoreEscapes() {
    std::string dir = (fs::temp_directory_path() / "tt_robust_elective").string();
    fs::create_directories(dir);
    writeFile(dir + "/approved_course_bundles.json",
              R"({"version":1,"bundles":[{"bundle_id":1,"approved_at":"t","courses":["Data \"Mining\" [Dr. Jos\u00e9]","B [Dr. X]"]}]})");
    elective::BundleStore store;
    store.loadFromDisk(dir);  // enrollments absent -> returns false, approvals still parsed
    auto groups = store.approvedSameSlotGroups();
    check(groups.size() == 1 && groups[0].size() == 2, "approved bundle parsed");
    check(groups.size() == 1 && groups[0][0] == "Data \"Mining\" [Dr. Jos\xC3\xA9]",
          "approved bundle course names decode \\u escapes and escaped quotes");
    check(store.saveApprovedBundles(dir), "saveApprovedBundles succeeds");
    check(!fs::exists(dir + "/approved_course_bundles.json.tmp"), "no temp file left behind after atomic save");
    elective::BundleStore again;
    again.loadFromDisk(dir);
    auto g2 = again.approvedSameSlotGroups();
    check(g2 == groups, "approved bundles round-trip through save/load unchanged");
    fs::remove_all(dir);
}
}  // namespace

int main() {
    testJsonStringDecoding();
    testLoader();
    testValidatorSelfOverlap();
    testSolverSelfOverlap();
    testBundleStoreEscapes();
    std::cout << "\n" << (testsRun - testsFailed) << "/" << testsRun << " checks passed\n";
    return testsFailed == 0 ? 0 : 1;
}
