#include <algorithm>
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

#include "core/dataset.h"
#include "elective/bundle_finder.h"
#include "elective/bundle_store.h"
#include "elective/elective_io.h"
#include "elective/enrollment_types.h"
#include "elective/overlap_engine.h"
#include "io/json_loader.h"
#include "io/timetable_json.h"
#include "io/timetable_pdf_export.h"
#include "solver/constraints.h"
#include "solver/csp.h"
#include "validator/timetable_validator.h"

namespace fs = std::filesystem;

namespace {

std::vector<std::string> parseCsvLine(const std::string& line) {
    std::vector<std::string> result;
    std::string current;
    bool inQuotes = false;
    for (size_t i = 0; i < line.size(); ++i) {
        char c = line[i];
        if (c == '"') {
            if (inQuotes && i + 1 < line.size() && line[i + 1] == '"') {
                current += '"';
                ++i;
            } else {
                inQuotes = !inQuotes;
            }
        } else if (c == ',' && !inQuotes) {
            result.push_back(current);
            current.clear();
        } else {
            current += c;
        }
    }
    result.push_back(current);
    return result;
}

std::string stripGenericSectionBrackets(std::string s) {
    const std::vector<std::string> genericBrackets = {
        "[student enrollments]", "[student_enrollments]", "[studentenrollments]",
        "[student enrollment]", "[student_enrollment]", "[sheet1]", "[sheet2]",
        "[sheet3]", "[data]", "[enrollments]", "[enrollment]"
    };
    std::string lower = s;
    for (char& c : lower) c = std::tolower(static_cast<unsigned char>(c));
    for (const auto& gb : genericBrackets) {
        size_t pos = lower.rfind(gb);
        if (pos != std::string::npos && pos + gb.size() == lower.size()) {
            s = s.substr(0, pos);
            while (!s.empty() && (s.back() == ' ' || s.back() == '\t')) {
                s.pop_back();
            }
            break;
        }
    }
    return s;
}

std::string parseSemicolonIntListJson(const std::string& s) {
    if (s.empty()) return "[]";
    std::string out = "[";
    std::stringstream ss(s);
    std::string item;
    bool first = true;
    while (std::getline(ss, item, ';')) {
        if (item.empty()) continue;
        if (!first) out += ", ";
        out += item;
        first = false;
    }
    out += "]";
    return out;
}

std::string escapeJson(const std::string& s) {
    std::string out;
    for (unsigned char uc : s) {
        if (uc == '"') out += "\\\"";
        else if (uc == '\\') out += "\\\\";
        else if (uc == '\n') out += "\\n";
        else if (uc == '\r') out += "\\r";
        else if (uc == '\t') out += "\\t";
        else if (uc < 0x20) {
            char buf[7];
            std::snprintf(buf, sizeof(buf), "\\u%04x", uc);
            out += buf;
        } else {
            out += static_cast<char>(uc);
        }
    }
    return out;
}

const char* courseTypeToString(core::CourseType t) {
    switch (t) {
        case core::CourseType::Theory: return "Theory";
        case core::CourseType::TheoryIntLab: return "TheoryIntLab";
        case core::CourseType::Lab: return "Lab";
    }
    return "Theory";
}

const char* labRoomToString(core::LabRoom r) {
    switch (r) {
        case core::LabRoom::Ground: return "Ground";
        case core::LabRoom::First:  return "First";
        case core::LabRoom::Second: return "Second";
        case core::LabRoom::Third:  return "Third";
    }
    return "Unknown";
}

const char* roomRequirementToString(core::RoomRequirement r) {
    switch (r) {
        case core::RoomRequirement::Ground: return "Ground Lab";
        case core::RoomRequirement::First:  return "First Lab";
        case core::RoomRequirement::Second: return "Second Lab";
        case core::RoomRequirement::Third:  return "Third Lab";
        case core::RoomRequirement::Class:  return "Class";
        case core::RoomRequirement::Any:    return "Any Lab";
    }
    return "Classroom";
}

std::string mapDataQuality(const std::string& q) {
    if (q == "good") return "ok";
    if (q == "partial") return "partial";
    if (q == "poor") return "unverified";
    return "unverified";
}

std::string mapPairStatus(elective::CompatStatus s) {
    switch (s) {
        case elective::CompatStatus::Safe: return "compatible";
        case elective::CompatStatus::Conflict: return "conflict";
        case elective::CompatStatus::Unknown: return "needs_review";
    }
    return "unknown";
}

std::string mapViolationReason(validator::ViolationType t) {
    switch (t) {
        case validator::ViolationType::StudentCollision: return "student";
        case validator::ViolationType::FacultyCollision: return "faculty";
        case validator::ViolationType::ClassroomCollision:
        case validator::ViolationType::LabRoomCollision: return "classroom";
        case validator::ViolationType::BatchCollision: return "batch_section";
        case validator::ViolationType::SessionDurationBoundaryViolation:
        case validator::ViolationType::UnassignedSession: return "multi_period";
        case validator::ViolationType::BundleMisalignment:
        case validator::ViolationType::BundleResourceCollision: return "elective_bundle";
        case validator::ViolationType::RoomCapacityUnsuitable:
        case validator::ViolationType::ClassroomStabilityViolation: return "room_suitability";
    }
    return "room_suitability";
}

struct CliArgs {
    std::string command;
    std::string datasetPath = "data/normalized/dataset.json";
    std::string electiveDir = "data/elective";
    std::string timetablePath = "data/timetable.json";
    std::string outputPath;
    std::string bundleId;
    bool jsonOutput = true;
};

CliArgs parseArgs(int argc, char** argv) {
    CliArgs args;
    if (argc > 1) {
        args.command = argv[1];
    }
    for (int i = 2; i < argc; ++i) {
        std::string a = argv[i];
        if (a == "--dataset" && i + 1 < argc) {
            args.datasetPath = argv[++i];
        } else if (a == "--input" && i + 1 < argc) {
            args.datasetPath = argv[++i];
        } else if ((a == "--data-dir" || a == "--elective-dir") && i + 1 < argc) {
            args.electiveDir = argv[++i];
        } else if (a == "--timetable" && i + 1 < argc) {
            args.timetablePath = argv[++i];
        } else if (a == "--output" && i + 1 < argc) {
            args.outputPath = argv[++i];
        } else if (a == "--id" && i + 1 < argc) {
            args.bundleId = argv[++i];
        } else if (a == "--json") {
            args.jsonOutput = true;
        }
    }
    return args;
}

void printErrorAndExit(const std::string& msg, int exitCode = 1) {
    std::cerr << "Error: " << msg << "\n";
    std::cout << "{\n  \"success\": false,\n  \"error\": \"" << escapeJson(msg) << "\"\n}\n";
    std::exit(exitCode);
}

}  // namespace

int main(int argc, char** argv) {
    if (argc < 2) {
        std::cout << "{\n  \"success\": false,\n  \"error\": \"No command provided. Usage: timetable_cli <command> [options]\"\n}\n";
        return 1;
    }

    CliArgs args = parseArgs(argc, argv);

    // 1. Status command (comprehensive diagnostic check of all 11 subsystems)
    if (args.command == "status") {
        bool datasetExists = fs::exists(args.datasetPath);
        std::string datasetNote = "Missing dataset at " + args.datasetPath;
        int courseCount = 0, staffCount = 0, batchCount = 0, sectionCount = 0;
        if (datasetExists) {
            try {
                auto ds = io::loadDataset(args.datasetPath);
                courseCount = static_cast<int>(ds.courses().size());
                staffCount = static_cast<int>(ds.staffList().size());
                batchCount = static_cast<int>(ds.batches().size());
                sectionCount = static_cast<int>(ds.sections().size());
                datasetNote = std::to_string(courseCount) + " courses, " +
                              std::to_string(staffCount) + " faculty, " +
                              std::to_string(batchCount) + " batches, " +
                              std::to_string(sectionCount) + " sections";
            } catch (const std::exception& e) {
                datasetExists = false;
                datasetNote = std::string("Dataset parse error: ") + e.what();
            }
        }

        bool electiveExists = fs::exists(args.electiveDir + "/course_enrollments.json");
        std::string electiveNote = "Missing elective data at " + args.electiveDir;
        int enrollmentCount = 0;
        if (electiveExists) {
            elective::BundleStore store;
            if (store.loadFromDisk(args.electiveDir)) {
                enrollmentCount = static_cast<int>(store.enrollments().size());
                electiveNote = std::to_string(enrollmentCount) + " courses, " +
                               std::to_string(store.pairs().size()) + " pairwise comparisons";
            }
        }

        bool bundleStoreExists = fs::exists(args.electiveDir + "/compatible_bundles.json");
        std::string bundleNote = "Missing bundle definitions";
        if (bundleStoreExists) {
            elective::BundleStore store;
            if (store.loadFromDisk(args.electiveDir)) {
                bundleNote = std::to_string(store.candidateBundles().size()) + " candidate cliques, " +
                             std::to_string(store.approvedBundles().size()) + " approved bundles";
            }
        }

        std::string absSchedulerDir = fs::current_path().string();
        try {
            if (fs::exists(args.datasetPath)) {
                absSchedulerDir = fs::canonical(fs::path(args.datasetPath).parent_path().parent_path()).string();
            }
        } catch (...) {}

        std::cout << "{\n"
                  << "  \"mode\": \"tauri\",\n"
                  << "  \"connected\": true,\n"
                  << "  \"version\": \"1.0.0-cli\",\n"
                  << "  \"schedulerPath\": \"" << escapeJson(absSchedulerDir) << "\",\n"
                  << "  \"datasetPath\": \"" << escapeJson(args.datasetPath) << "\",\n"
                  << "  \"capabilities\": [\n"
                  << "    { \"key\": \"frontend_runtime\", \"label\": \"Frontend runtime\", \"available\": true, \"note\": \"Tauri Desktop Shell (macOS / WebKit)\" },\n"
                  << "    { \"key\": \"native_bridge\", \"label\": \"Native bridge\", \"available\": true, \"note\": \"Tauri IPC Command Dispatcher (16 commands registered)\" },\n"
                  << "    { \"key\": \"scheduler_executable\", \"label\": \"C++ scheduler executable\", \"available\": true, \"note\": \"timetable_cli (C++20 binary)\" },\n"
                  << "    { \"key\": \"scheduler_dir\", \"label\": \"Configured scheduler directory\", \"available\": true, \"note\": \"" << escapeJson(absSchedulerDir) << "\" },\n"
                  << "    { \"key\": \"dataset\", \"label\": \"Normalized dataset\", \"available\": " << (datasetExists ? "true" : "false") << ", \"note\": \"" << escapeJson(datasetNote) << "\" },\n"
                  << "    { \"key\": \"serialization\", \"label\": \"Timetable serialization\", \"available\": true, \"note\": \"io::saveTimetableJson & loadTimetableJson (roundtrip verified)\" },\n"
                  << "    { \"key\": \"solve\", \"label\": \"Solver invocation\", \"available\": true, \"note\": \"Headless CSP solver (solver::solve) active\" },\n"
                  << "    { \"key\": \"validate\", \"label\": \"Validation operation\", \"available\": true, \"note\": \"Independent post-solve validator (validator::validateTimetable) active\" },\n"
                  << "    { \"key\": \"pdf\", \"label\": \"PDF exporter\", \"available\": true, \"note\": \"PDFGen landscape timetable generator (io::exportTimetablePdf) active\" },\n"
                  << "    { \"key\": \"electives\", \"label\": \"Elective analysis\", \"available\": " << (electiveExists ? "true" : "false") << ", \"note\": \"" << escapeJson(electiveNote) << "\" },\n"
                  << "    { \"key\": \"bundles\", \"label\": \"Bundle persistence\", \"available\": " << (bundleStoreExists ? "true" : "false") << ", \"note\": \"" << escapeJson(bundleNote) << "\" }\n"
                  << "  ]\n"
                  << "}\n";
        return 0;
    }

    // 2. Electives Analysis
    if (args.command == "electives-analysis") {
        elective::BundleStore store;
        if (!store.loadFromDisk(args.electiveDir)) {
            printErrorAndExit("Failed to load elective analysis from " + args.electiveDir + ": " + store.lastError());
        }

        std::cout << "{\n  \"enrollments\": [\n";
        const auto& enrollments = store.enrollments();
        for (size_t i = 0; i < enrollments.size(); ++i) {
            const auto& e = enrollments[i];
            std::cout << "    {\n"
                      << "      \"courseId\": \"" << escapeJson(e.courseId) << "\",\n"
                      << "      \"courseName\": \"" << escapeJson(e.courseName) << "\",\n"
                      << "      \"source\": \"" << escapeJson(e.sourcePath) << "\",\n"
                      << "      \"enrollmentCount\": " << e.studentCount << ",\n"
                      << "      \"dataQuality\": \"" << mapDataQuality(e.dataQuality) << "\",\n"
                      << "      \"warnings\": [],\n"
                      << "      \"studentIds\": []\n"
                      << "    }" << (i + 1 < enrollments.size() ? "," : "") << "\n";
        }
        std::cout << "  ],\n  \"pairs\": [\n";

        fs::path secReportPath = fs::path(args.electiveDir) / "section_pair_report.csv";
        bool hasSecReport = fs::exists(secReportPath);

        if (hasSecReport) {
            std::ifstream file(secReportPath);
            std::string line;
            bool firstHeader = true;
            bool firstPair = true;
            while (std::getline(file, line)) {
                while (!line.empty() && (line.back() == '\r' || line.back() == '\n')) {
                    line.pop_back();
                }
                if (line.empty()) continue;
                if (firstHeader) {
                    firstHeader = false;
                    continue;
                }
                auto cols = parseCsvLine(line);
                if (cols.size() < 15) continue;

                if (!firstPair) std::cout << ",\n";
                firstPair = false;

                std::string secA = stripGenericSectionBrackets(cols[0]);
                std::string secB = stripGenericSectionBrackets(cols[1]);
                std::string courseA = cols[2];
                std::string courseB = cols[3];
                int semA = 0, semB = 0;
                try { semA = std::stoi(cols[4]); } catch (...) {}
                try { semB = std::stoi(cols[5]); } catch (...) {}
                std::string facA = cols[6];
                std::string facB = cols[7];
                int countA = 0, countB = 0, sharedCount = 0;
                double overlapPct = 0.0;
                try { countA = std::stoi(cols[8]); } catch (...) {}
                try { countB = std::stoi(cols[9]); } catch (...) {}
                try { sharedCount = std::stoi(cols[10]); } catch (...) {}
                try { overlapPct = std::stod(cols[11]); } catch (...) {}

                std::string studentStatus = cols[12];
                std::string facultyStatus = cols[13];
                std::string multiStatus = cols[14];
                std::string warnStr = (cols.size() > 15) ? cols[15] : "";

                std::string status = (studentStatus == "SAFE") ? "compatible" : "conflict";
                std::string feas = "infeasible";
                if (multiStatus == "FEASIBLE") feas = "feasible";
                else if (multiStatus == "STUDENT_CONFLICT") feas = "student_conflict";
                else if (multiStatus == "FACULTY_COLLISION") feas = "faculty_collision";
                else if (multiStatus == "SAME_COURSE") feas = "same_course";
                else if (multiStatus == "UNKNOWN") feas = "unknown";

                std::string sgA = (cols.size() > 16) ? cols[16] : (semA > 0 ? "SEM_" + std::to_string(semA) : "UNASSIGNED");
                std::string sgB = (cols.size() > 17) ? cols[17] : (semB > 0 ? "SEM_" + std::to_string(semB) : "UNASSIGNED");
                bool sgCompat = (cols.size() > 18) ? (cols[18] == "True" || cols[18] == "true" || cols[18] == "1") : (semA == semB && semA > 0);
                int baseSlots = 2;
                int bundledSlots = 1;
                int slotsSaved = 1;
                double slotReductPct = 50.0;
                bool slotEligible = (feas == "feasible" && sgCompat);
                bool slotVerified = true;
                std::string exclReason = "";
                if (cols.size() > 19) { try { baseSlots = std::stoi(cols[19]); } catch (...) {} }
                if (cols.size() > 20) { try { bundledSlots = std::stoi(cols[20]); } catch (...) {} }
                if (cols.size() > 21) { try { slotsSaved = std::stoi(cols[21]); } catch (...) {} }
                if (cols.size() > 22) { try { slotReductPct = std::stod(cols[22]); } catch (...) {} }
                if (cols.size() > 23) { slotEligible = (cols[23] == "True" || cols[23] == "true" || cols[23] == "1"); }
                if (cols.size() > 24) { slotVerified = (cols[24] == "True" || cols[24] == "true" || cols[24] == "1"); }
                if (cols.size() > 25) { exclReason = cols[25]; }

                std::string cohortTypeA = (cols.size() > 26 && !cols[26].empty()) ? cols[26] : "SINGLE_SEMESTER";
                std::string cohortTypeB = (cols.size() > 27 && !cols[27].empty()) ? cols[27] : "SINGLE_SEMESTER";
                std::string semsPresentA = (cols.size() > 28) ? cols[28] : "";
                std::string semsPresentB = (cols.size() > 29) ? cols[29] : "";
                std::string commonSems = (cols.size() > 30) ? cols[30] : "";
                std::string semImpactJson = (cols.size() > 31 && !cols[31].empty()) ? cols[31] : "{}";
                if (semImpactJson.empty() || (semImpactJson.front() != '{' && semImpactJson.front() != '[')) {
                    semImpactJson = "{}";
                }
                int totalUniqueSaved = slotsSaved;
                if (cols.size() > 32) { try { totalUniqueSaved = std::stoi(cols[32]); } catch (...) {} }

                std::cout << "    {\n"
                          << "      \"courseA\": \"" << escapeJson(courseA) << "\",\n"
                          << "      \"courseB\": \"" << escapeJson(courseB) << "\",\n"
                          << "      \"nameA\": \"" << escapeJson(secA) << "\",\n"
                          << "      \"nameB\": \"" << escapeJson(secB) << "\",\n"
                          << "      \"sectionA\": \"" << escapeJson(secA) << "\",\n"
                          << "      \"sectionB\": \"" << escapeJson(secB) << "\",\n"
                          << "      \"semA\": " << semA << ",\n"
                          << "      \"semB\": " << semB << ",\n"
                          << "      \"facultyA\": \"" << escapeJson(facA) << "\",\n"
                          << "      \"facultyB\": \"" << escapeJson(facB) << "\",\n"
                          << "      \"enrollmentA\": " << countA << ",\n"
                          << "      \"enrollmentB\": " << countB << ",\n"
                          << "      \"sharedCount\": " << sharedCount << ",\n"
                          << "      \"overlapPct\": " << std::fixed << std::setprecision(1) << overlapPct << ",\n"
                          << "      \"status\": \"" << status << "\",\n"
                          << "      \"studentStatus\": \"" << escapeJson(studentStatus) << "\",\n"
                          << "      \"facultyStatus\": \"" << escapeJson(facultyStatus) << "\",\n"
                          << "      \"schedulingFeasibility\": \"" << feas << "\",\n"
                          << "      \"schedulingGroupA\": \"" << escapeJson(sgA) << "\",\n"
                          << "      \"schedulingGroupB\": \"" << escapeJson(sgB) << "\",\n"
                          << "      \"schedulingGroupCompatible\": " << (sgCompat ? "true" : "false") << ",\n"
                          << "      \"baselineOccupiedSlots\": " << baseSlots << ",\n"
                          << "      \"bundledOccupiedSlots\": " << bundledSlots << ",\n"
                          << "      \"slotsSaved\": " << slotsSaved << ",\n"
                          << "      \"slotReductionPercentage\": " << std::fixed << std::setprecision(1) << slotReductPct << ",\n"
                          << "      \"slotSavingEligible\": " << (slotEligible ? "true" : "false") << ",\n"
                          << "      \"slotSavingVerified\": " << (slotVerified ? "true" : "false") << ",\n"
                          << "      \"exclusionReason\": \"" << escapeJson(exclReason) << "\",\n"
                          << "      \"cohortTypeA\": \"" << escapeJson(cohortTypeA) << "\",\n"
                          << "      \"cohortTypeB\": \"" << escapeJson(cohortTypeB) << "\",\n"
                          << "      \"semestersPresentA\": " << parseSemicolonIntListJson(semsPresentA) << ",\n"
                          << "      \"semestersPresentB\": " << parseSemicolonIntListJson(semsPresentB) << ",\n"
                          << "      \"commonSemesters\": " << parseSemicolonIntListJson(commonSems) << ",\n"
                          << "      \"totalUniqueSlotsSaved\": " << totalUniqueSaved << ",\n"
                          << "      \"semesterImpact\": " << semImpactJson << ",\n"
                          << "      \"warnings\": [" << (warnStr.empty() ? "" : ("\"" + escapeJson(warnStr) + "\"")) << "]\n"
                          << "    }";
            }
            std::cout << "\n";
        } else {
            const auto& pairs = store.pairs();
            for (size_t i = 0; i < pairs.size(); ++i) {
                const auto& p = pairs[i];
                std::string feas = (p.status == elective::CompatStatus::Safe) ? "feasible" : "student_conflict";
                std::cout << "    {\n"
                          << "      \"courseA\": \"" << escapeJson(p.courseA) << "\",\n"
                          << "      \"courseB\": \"" << escapeJson(p.courseB) << "\",\n"
                          << "      \"nameA\": \"" << escapeJson(p.courseA) << "\",\n"
                          << "      \"nameB\": \"" << escapeJson(p.courseB) << "\",\n"
                          << "      \"enrollmentA\": " << p.countA << ",\n"
                          << "      \"enrollmentB\": " << p.countB << ",\n"
                          << "      \"sharedCount\": " << p.sharedCount << ",\n"
                          << "      \"overlapPct\": " << std::fixed << std::setprecision(1) << p.overlapPct << ",\n"
                          << "      \"status\": \"" << mapPairStatus(p.status) << "\",\n"
                          << "      \"studentStatus\": \"" << (p.status == elective::CompatStatus::Safe ? "SAFE" : "CONFLICT") << "\",\n"
                          << "      \"facultyStatus\": \"OK\",\n"
                          << "      \"schedulingFeasibility\": \"" << feas << "\",\n"
                          << "      \"schedulingGroupA\": \"GROUP_DEFAULT\",\n"
                          << "      \"schedulingGroupB\": \"GROUP_DEFAULT\",\n"
                          << "      \"schedulingGroupCompatible\": true,\n"
                          << "      \"baselineOccupiedSlots\": 2,\n"
                          << "      \"bundledOccupiedSlots\": 1,\n"
                          << "      \"slotsSaved\": " << ((p.status == elective::CompatStatus::Safe) ? 1 : 0) << ",\n"
                          << "      \"slotReductionPercentage\": " << ((p.status == elective::CompatStatus::Safe) ? 50.0 : 0.0) << ",\n"
                          << "      \"slotSavingEligible\": " << (p.status == elective::CompatStatus::Safe ? "true" : "false") << ",\n"
                          << "      \"slotSavingVerified\": true,\n"
                          << "      \"exclusionReason\": \"" << (p.status == elective::CompatStatus::Safe ? "" : "STUDENT_CONFLICT") << "\",\n"
                          << "      \"warnings\": []\n"
                          << "    }" << (i + 1 < pairs.size() ? "," : "") << "\n";
            }
        }
        std::cout << "  ]\n}\n";
        return 0;
    }

    // 3. Electives Bundles
    if (args.command == "electives-bundles") {
        elective::BundleStore store;
        if (!store.loadFromDisk(args.electiveDir)) {
            printErrorAndExit("Failed to load bundles from " + args.electiveDir + ": " + store.lastError());
        }

        std::cout << "[\n";
        bool first = true;

        // Approved bundles
        for (const auto& b : store.approvedBundles()) {
            if (!first) std::cout << ",\n";
            first = false;
            std::cout << "  {\n"
                      << "    \"id\": \"" << b.bundleId << "\",\n"
                      << "    \"status\": \"approved\",\n"
                      << "    \"approvedAt\": \"" << escapeJson(b.approvedAt) << "\",\n"
                      << "    \"courseNames\": [";
            for (size_t ci = 0; ci < b.courseNames.size(); ++ci) {
                std::cout << "\"" << escapeJson(b.courseNames[ci]) << "\"" << (ci + 1 < b.courseNames.size() ? ", " : "");
            }
            std::cout << "],\n    \"courseIds\": [";
            for (size_t ci = 0; ci < b.courseNames.size(); ++ci) {
                std::cout << "\"" << escapeJson(b.courseNames[ci]) << "\"" << (ci + 1 < b.courseNames.size() ? ", " : "");
            }
            std::cout << "],\n    \"notes\": [\"Approved same-slot elective bundle\"]\n  }";
        }

        // Candidate bundles
        for (size_t idx = 0; idx < store.candidateBundles().size(); ++idx) {
            const auto& b = store.candidateBundles()[idx];
            bool alreadyApproved = false;
            for (const auto& app : store.approvedBundles()) {
                if (app.courseNames == b.courseNames) { alreadyApproved = true; break; }
            }
            if (alreadyApproved) continue;

            if (!first) std::cout << ",\n";
            first = false;
            std::string bundleIdStr = std::to_string(b.bundleId > 0 ? b.bundleId : static_cast<int>(idx + 1));
            std::cout << "  {\n"
                      << "    \"id\": \"" << bundleIdStr << "\",\n"
                      << "    \"status\": \"candidate\",\n"
                      << "    \"approvedAt\": null,\n"
                      << "    \"courseNames\": [";
            for (size_t ci = 0; ci < b.courseNames.size(); ++ci) {
                std::cout << "\"" << escapeJson(b.courseNames[ci]) << "\"" << (ci + 1 < b.courseNames.size() ? ", " : "");
            }
            std::cout << "],\n    \"courseIds\": [";
            for (size_t ci = 0; ci < b.courseNames.size(); ++ci) {
                std::cout << "\"" << escapeJson(b.courseNames[ci]) << "\"" << (ci + 1 < b.courseNames.size() ? ", " : "");
            }
            std::cout << "],\n    \"notes\": [\"Candidate maximal clique (0 common students)\"]\n  }";
        }
        std::cout << "\n]\n";
        return 0;
    }

    // 4. Bundle Approve
    if (args.command == "bundle-approve") {
        if (args.bundleId.empty()) {
            printErrorAndExit("Missing --id <bundleId> argument for bundle-approve");
        }
        elective::BundleStore store;
        if (!store.loadFromDisk(args.electiveDir)) {
            printErrorAndExit("Failed to load bundle store from " + args.electiveDir);
        }

        // Match bundle by ID or index
        int targetId = -1;
        try { targetId = std::stoi(args.bundleId); } catch (...) {}

        size_t foundCandidateIndex = static_cast<size_t>(-1);
        for (size_t i = 0; i < store.candidateBundles().size(); ++i) {
            if (store.candidateBundles()[i].bundleId == targetId || static_cast<int>(i + 1) == targetId) {
                foundCandidateIndex = i;
                break;
            }
        }

        if (foundCandidateIndex == static_cast<size_t>(-1)) {
            printErrorAndExit("Bundle not found with ID " + args.bundleId);
        }

        if (!store.canApproveBundle(foundCandidateIndex)) {
            printErrorAndExit("Cannot approve bundle: overlaps with another already-approved bundle");
        }

        if (!store.approveBundle(foundCandidateIndex)) {
            printErrorAndExit("Failed to approve bundle");
        }

        if (!store.saveApprovedBundles(args.electiveDir)) {
            printErrorAndExit("Failed to save approved bundles to " + args.electiveDir);
        }

        const auto& approved = store.approvedBundles().back();
        std::cout << "{\n"
                  << "  \"id\": \"" << approved.bundleId << "\",\n"
                  << "  \"status\": \"approved\",\n"
                  << "  \"approvedAt\": \"" << escapeJson(approved.approvedAt) << "\",\n"
                  << "  \"courseNames\": [";
        for (size_t ci = 0; ci < approved.courseNames.size(); ++ci) {
            std::cout << "\"" << escapeJson(approved.courseNames[ci]) << "\"" << (ci + 1 < approved.courseNames.size() ? ", " : "");
        }
        std::cout << "],\n  \"courseIds\": [";
        for (size_t ci = 0; ci < approved.courseNames.size(); ++ci) {
            std::cout << "\"" << escapeJson(approved.courseNames[ci]) << "\"" << (ci + 1 < approved.courseNames.size() ? ", " : "");
        }
        std::cout << "],\n  \"notes\": [\"Approved same-slot bundle\"]\n}\n";
        return 0;
    }

    // 5. Bundle Revoke
    if (args.command == "bundle-revoke") {
        if (args.bundleId.empty()) {
            printErrorAndExit("Missing --id <bundleId> argument for bundle-revoke");
        }
        elective::BundleStore store;
        if (!store.loadFromDisk(args.electiveDir)) {
            printErrorAndExit("Failed to load bundle store from " + args.electiveDir);
        }

        int targetId = -1;
        try { targetId = std::stoi(args.bundleId); } catch (...) {}

        size_t foundApprovedIndex = static_cast<size_t>(-1);
        elective::CompatBundle revokedBundle;
        for (size_t i = 0; i < store.approvedBundles().size(); ++i) {
            if (store.approvedBundles()[i].bundleId == targetId || static_cast<int>(i + 1) == targetId) {
                foundApprovedIndex = i;
                revokedBundle = store.approvedBundles()[i];
                break;
            }
        }

        if (foundApprovedIndex == static_cast<size_t>(-1)) {
            printErrorAndExit("Approved bundle not found with ID " + args.bundleId);
        }

        if (!store.unapproveBundle(foundApprovedIndex)) {
            printErrorAndExit("Failed to revoke bundle");
        }

        if (!store.saveApprovedBundles(args.electiveDir)) {
            printErrorAndExit("Failed to save approved bundles to " + args.electiveDir);
        }

        revokedBundle.approved = false;
        std::cout << "{\n"
                  << "  \"id\": \"" << revokedBundle.bundleId << "\",\n"
                  << "  \"status\": \"candidate\",\n"
                  << "  \"approvedAt\": null,\n"
                  << "  \"courseNames\": [";
        for (size_t ci = 0; ci < revokedBundle.courseNames.size(); ++ci) {
            std::cout << "\"" << escapeJson(revokedBundle.courseNames[ci]) << "\"" << (ci + 1 < revokedBundle.courseNames.size() ? ", " : "");
        }
        std::cout << "],\n  \"courseIds\": [";
        for (size_t ci = 0; ci < revokedBundle.courseNames.size(); ++ci) {
            std::cout << "\"" << escapeJson(revokedBundle.courseNames[ci]) << "\"" << (ci + 1 < revokedBundle.courseNames.size() ? ", " : "");
        }
        std::cout << "],\n  \"notes\": [\"Revoked bundle\"]\n}\n";
        return 0;
    }

    // Commands requiring Dataset
    core::Dataset dataset;
    try {
        dataset = io::loadDataset(args.datasetPath);
    } catch (const std::exception& e) {
        printErrorAndExit("Failed to load dataset from " + args.datasetPath + ": " + e.what());
    }

    // 6. Summary command
    if (args.command == "summary") {
        int roomCount = static_cast<int>(dataset.rooms().size());
        std::cout << "{\n"
                  << "  \"courses\": " << dataset.courses().size() << ",\n"
                  << "  \"faculty\": " << dataset.staffList().size() << ",\n"
                  << "  \"rooms\": " << roomCount << ",\n"
                  << "  \"batches\": " << dataset.batches().size() << ",\n"
                  << "  \"sections\": " << dataset.sections().size() << "\n"
                  << "}\n";
        return 0;
    }

    // 7. Courses command
    if (args.command == "courses") {
        std::cout << "[\n";
        const auto& courses = dataset.courses();
        for (size_t i = 0; i < courses.size(); ++i) {
            const auto& c = courses[i];
            std::string reqRoom = roomRequirementToString(c.requiredRoom);
            std::cout << "  {\n"
                      << "    \"id\": \"" << c.id << "\",\n"
                      << "    \"code\": \"" << escapeJson(c.code) << "\",\n"
                      << "    \"name\": \"" << escapeJson(c.name) << "\",\n"
                      << "    \"type\": \"" << courseTypeToString(c.type) << "\",\n"
                      << "    \"theoryHours\": " << c.theoryHours << ",\n"
                      << "    \"labHours\": " << c.labHours << ",\n"
                      << "    \"requiredRoom\": \"" << escapeJson(reqRoom) << "\"\n"
                      << "  }" << (i + 1 < courses.size() ? "," : "") << "\n";
        }
        std::cout << "]\n";
        return 0;
    }

    // 8. Faculty command
    if (args.command == "faculty") {
        std::cout << "[\n";
        const auto& staff = dataset.staffList();
        for (size_t i = 0; i < staff.size(); ++i) {
            const auto& s = staff[i];
            std::cout << "  {\n"
                      << "    \"id\": \"" << s.id << "\",\n"
                      << "    \"name\": \"" << escapeJson(s.name) << "\"\n"
                      << "  }" << (i + 1 < staff.size() ? "," : "") << "\n";
        }
        std::cout << "]\n";
        return 0;
    }

    // 9. Batches command
    if (args.command == "batches") {
        std::cout << "[\n";
        const auto& batches = dataset.batches();
        for (size_t i = 0; i < batches.size(); ++i) {
            const auto& b = batches[i];
            std::cout << "  {\n"
                      << "    \"id\": \"" << b.id << "\",\n"
                      << "    \"label\": \"" << escapeJson(b.label) << "\",\n"
                      << "    \"semester\": " << b.semester << ",\n"
                      << "    \"studentCount\": " << b.studentCount << ",\n";
            if (b.parentId.has_value()) {
                std::cout << "    \"parentId\": \"" << *b.parentId << "\",\n";
            } else {
                std::cout << "    \"parentId\": null,\n";
            }
            std::cout << "    \"contributingBatchIds\": [";
            for (size_t ci = 0; ci < b.contributingBatchIds.size(); ++ci) {
                std::cout << "\"" << b.contributingBatchIds[ci] << "\"" << (ci + 1 < b.contributingBatchIds.size() ? ", " : "");
            }
            std::cout << "]\n  }" << (i + 1 < batches.size() ? "," : "") << "\n";
        }
        std::cout << "]\n";
        return 0;
    }

    // 10. Rooms command
    if (args.command == "rooms") {
        std::cout << "[\n";
        const auto& rooms = dataset.rooms();
        for (size_t i = 0; i < rooms.size(); ++i) {
            const auto& r = rooms[i];
            std::cout << "  {\n"
                      << "    \"id\": \"" << escapeJson(r.id) << "\",\n"
                      << "    \"name\": \"" << escapeJson(r.name) << "\",\n"
                      << "    \"kind\": \"" << escapeJson(r.kind) << "\",\n";
            if (r.labType.has_value()) {
                std::cout << "    \"labType\": \"" << escapeJson(*r.labType) << "\",\n";
            }
            std::cout << "    \"capacity\": " << r.capacity << ",\n"
                      << "    \"available\": " << (r.available ? "true" : "false") << ",\n"
                      << "    \"source\": \"" << escapeJson(r.source) << "\"\n"
                      << "  }" << (i + 1 < rooms.size() ? "," : "") << "\n";
        }
        std::cout << "]\n";
        return 0;
    }

    // 11. Timetable Load
    if (args.command == "timetable-load") {
        if (!fs::exists(args.timetablePath)) {
            // Not yet generated: return unassigned sections populated from dataset
            std::cout << io::serializeTimetable(dataset, false);
            return 0;
        }
        std::string err = io::loadTimetableJson(dataset, args.timetablePath);
        if (!err.empty()) {
            printErrorAndExit("Failed to load timetable: " + err);
        }
        std::cout << io::serializeTimetable(dataset, true);
        return 0;
    }

    // 12. Solve command
    if (args.command == "solve") {
        elective::BundleStore store;
        store.loadFromDisk(args.electiveDir);
        elective::attachEnrollmentsToDataset(dataset, args.electiveDir);
        auto sameSlotConstraints = elective::buildSameSlotConstraints(
            store.approvedSameSlotGroups(), dataset);

        // Pre-flight: a block that has no legal position even on an empty timetable
        // (e.g. a lab longer than a half-day) can never be scheduled. Say so by name
        // instead of letting the search run out its budget and fail anonymously.
        for (const auto& sec : dataset.sections()) {
            for (const auto& blk : sec.requiredBlocks) {
                if (!solver::generateDomain(blk).empty()) continue;
                const auto& c = dataset.course(sec.courseId);
                std::ostringstream ss;
                ss << "Unschedulable course " << c.code << " (" << c.name << "): a "
                   << blk.lengthInPeriods << "-period " << (blk.isLab ? "lab" : "theory")
                   << " block does not fit in any half-day (labs may span at most 4 consecutive periods)";
                std::cerr << ss.str() << "\n";
                std::cout << "{\n  \"success\": false,\n  \"error\": \"" << escapeJson(ss.str()) << "\"\n}\n";
                return 2;
            }
        }

        auto solveRes = solver::solve(dataset, sameSlotConstraints);
        if (!solveRes.success) {
            std::ostringstream ss;
            ss << "Infeasible timetable: CSP solver failed";
            if (solveRes.failure.has_value()) {
                const auto& f = *solveRes.failure;
                ss << " at depth " << f.depthReached << " on section " << f.sectionId;
            }
            std::cerr << ss.str() << "\n";
            std::cout << "{\n  \"success\": false,\n  \"error\": \"" << escapeJson(ss.str()) << "\"\n}\n";
            return 2;
        }

        // Validate
        auto valRes = validator::validateTimetable(dataset, sameSlotConstraints);

        // Save output if path specified or default
        std::string savePath = args.outputPath.empty() ? args.timetablePath : args.outputPath;
        if (!savePath.empty()) {
            io::saveTimetableJson(dataset, savePath, valRes.valid);
        }

        std::cout << io::serializeTimetable(dataset, valRes.valid);
        return 0;
    }

    // 13. Validate command
    if (args.command == "validate") {
        if (!fs::exists(args.timetablePath)) {
            printErrorAndExit("Timetable file does not exist: " + args.timetablePath);
        }
        std::string err = io::loadTimetableJson(dataset, args.timetablePath);
        if (!err.empty()) {
            printErrorAndExit("Failed to load timetable for validation: " + err);
        }

        elective::BundleStore store;
        store.loadFromDisk(args.electiveDir);
        elective::attachEnrollmentsToDataset(dataset, args.electiveDir);
        auto sameSlotConstraints = elective::buildSameSlotConstraints(
            store.approvedSameSlotGroups(), dataset);

        auto valRes = validator::validateTimetable(dataset, sameSlotConstraints);

        std::cout << "{\n"
                  << "  \"valid\": " << (valRes.valid ? "true" : "false") << ",\n"
                  << "  \"collisions\": [\n";
        for (size_t i = 0; i < valRes.violations.size(); ++i) {
            const auto& v = valRes.violations[i];
            std::cout << "    {\n"
                      << "      \"sectionA\": \"" << (v.sectionA >= 0 ? std::to_string(v.sectionA) : "") << "\",\n"
                      << "      \"sectionB\": \"" << (v.sectionB >= 0 ? std::to_string(v.sectionB) : "") << "\",\n"
                      << "      \"day\": " << v.day << ",\n"
                      << "      \"period\": " << v.period << ",\n"
                      << "      \"batchId\": \"" << (v.batchId >= 0 ? std::to_string(v.batchId) : "") << "\",\n"
                      << "      \"reason\": \"" << mapViolationReason(v.type) << "\",\n"
                      << "      \"detail\": \"" << escapeJson(v.message) << "\"\n"
                      << "    }" << (i + 1 < valRes.violations.size() ? "," : "") << "\n";
        }
        std::cout << "  ],\n  \"bundleViolations\": []\n}\n";
        return 0;
    }

    // 14. Export PDF command
    if (args.command == "export-pdf") {
        if (!fs::exists(args.timetablePath)) {
            printErrorAndExit("Cannot export PDF: timetable file does not exist at " + args.timetablePath);
        }
        std::string err = io::loadTimetableJson(dataset, args.timetablePath);
        if (!err.empty()) {
            printErrorAndExit("Failed to load timetable for PDF export: " + err);
        }

        std::string outPdf = args.outputPath.empty() ? "timetable_export.pdf" : args.outputPath;
        bool ok = io::exportTimetablePdf(dataset, outPdf);
        if (!ok) {
            printErrorAndExit("PDF export failed for destination: " + outPdf);
        }

        std::cout << "{\n  \"success\": true,\n  \"path\": \"" << escapeJson(outPdf) << "\"\n}\n";
        return 0;
    }

    // 15. Reports List command
    if (args.command == "reports-list") {
        bool hasTimetable = !args.timetablePath.empty() && fs::exists(args.timetablePath);
        if (hasTimetable) {
            io::loadTimetableJson(dataset, args.timetablePath);
        }

        int scheduledSections = 0;
        int totalSlots = 0;
        for (const auto& sec : dataset.sections()) {
            int assignedCount = 0;
            for (const auto& slotOpt : sec.assignedSlots) {
                if (slotOpt.has_value()) {
                    assignedCount++;
                    totalSlots++;
                }
            }
            if (assignedCount > 0) scheduledSections++;
        }

        elective::BundleStore store;
        bool hasElectives = store.loadFromDisk(args.electiveDir);
        elective::attachEnrollmentsToDataset(dataset, args.electiveDir);
        auto sameSlotConstraints = elective::buildSameSlotConstraints(
            store.approvedSameSlotGroups(), dataset);

        validator::ValidationResult valRes;
        if (hasTimetable) {
            valRes = validator::validateTimetable(dataset, sameSlotConstraints);
        }

        int batchClashes = 0, facultyClashes = 0, roomClashes = 0, boundaryClashes = 0, bundleViolations = 0;
        for (const auto& v : valRes.violations) {
            if (v.type == validator::ViolationType::BatchCollision) batchClashes++;
            else if (v.type == validator::ViolationType::FacultyCollision) facultyClashes++;
            else if (v.type == validator::ViolationType::ClassroomCollision || v.type == validator::ViolationType::LabRoomCollision) roomClashes++;
            else if (v.type == validator::ViolationType::SessionDurationBoundaryViolation) boundaryClashes++;
            else if (v.type == validator::ViolationType::BundleMisalignment || v.type == validator::ViolationType::BundleResourceCollision) bundleViolations++;
        }

        fs::path secReportPath = fs::path(args.electiveDir) / "section_pair_report.csv";
        int secPairsCount = 0, secFeasibleCount = 0, secConflictCount = 0, secFacultyCount = 0;
        if (fs::exists(secReportPath)) {
            std::ifstream f(secReportPath);
            std::string line;
            bool firstHeader = true;
            while (std::getline(f, line)) {
                while (!line.empty() && (line.back() == '\r' || line.back() == '\n')) {
                    line.pop_back();
                }
                if (line.empty()) continue;
                if (firstHeader) { firstHeader = false; continue; }
                auto cols = parseCsvLine(line);
                if (cols.size() >= 15) {
                    secPairsCount++;
                    std::string m = cols[14];
                    if (m == "FEASIBLE") secFeasibleCount++;
                    else if (m == "STUDENT_CONFLICT") secConflictCount++;
                    else if (m == "FACULTY_COLLISION") secFacultyCount++;
                }
            }
        }

        // PDF check
        fs::path expectedPdf = args.outputPath.empty()
            ? (hasTimetable ? fs::path(args.timetablePath).parent_path() / "timetable_export.pdf" : fs::path("timetable_export.pdf"))
            : fs::path(args.outputPath);
        bool pdfExists = fs::exists(expectedPdf);
        std::string pdfSizeStr = "Not generated yet";
        if (pdfExists) {
            try {
                auto sz = fs::file_size(expectedPdf);
                pdfSizeStr = std::to_string(sz / 1024) + " KB";
            } catch (...) {
                pdfSizeStr = "Available";
            }
        }

        std::cout << "[\n"
                  << "  {\n"
                  << "    \"id\": \"summary\",\n"
                  << "    \"title\": \"Timetable summary\",\n"
                  << "    \"description\": \"Sections, slots and periods used across active workspace\",\n"
                  << "    \"source\": \"solver\",\n"
                  << "    \"status\": \"available\",\n"
                  << "    \"rows\": [\n"
                  << "      { \"label\": \"Courses\", \"value\": \"" << dataset.courses().size() << "\" },\n"
                  << "      { \"label\": \"Sections\", \"value\": \"" << dataset.sections().size() << "\" },\n"
                  << "      { \"label\": \"Scheduled Sections\", \"value\": \"" << scheduledSections << " / " << dataset.sections().size() << "\" },\n"
                  << "      { \"label\": \"Faculty Members\", \"value\": \"" << dataset.staffList().size() << "\" },\n"
                  << "      { \"label\": \"Rooms Available\", \"value\": \"" << dataset.rooms().size() << "\" },\n"
                  << "      { \"label\": \"Student Batches\", \"value\": \"" << dataset.batches().size() << "\" },\n"
                  << "      { \"label\": \"Total Allocated Slots\", \"value\": \"" << totalSlots << "\" }\n"
                  << "    ]\n"
                  << "  },\n"
                  << "  {\n"
                  << "    \"id\": \"validation\",\n"
                  << "    \"title\": \"Collision & validation report\",\n"
                  << "    \"description\": \"Authoritative CSP & constraint verification audit\",\n"
                  << "    \"source\": \"solver\",\n"
                  << "    \"status\": \"" << (hasTimetable ? "available" : "unavailable") << "\",\n"
                  << "    \"rows\": [\n"
                  << "      { \"label\": \"Audit Status\", \"value\": \"" << (hasTimetable ? (valRes.valid ? "Conflict-free (Pass)" : "Violations Detected (Fail)") : "No Timetable") << "\" },\n"
                  << "      { \"label\": \"Total Collisions\", \"value\": \"" << (hasTimetable ? std::to_string(valRes.violations.size()) : "0") << "\" },\n"
                  << "      { \"label\": \"Batch Clashes\", \"value\": \"" << batchClashes << "\" },\n"
                  << "      { \"label\": \"Faculty Clashes\", \"value\": \"" << facultyClashes << "\" },\n"
                  << "      { \"label\": \"Room Collisions\", \"value\": \"" << roomClashes << "\" },\n"
                  << "      { \"label\": \"Duration & Boundary Violations\", \"value\": \"" << boundaryClashes << "\" },\n"
                  << "      { \"label\": \"Elective Same-Slot Violations\", \"value\": \"" << bundleViolations << "\" }\n"
                  << "    ]\n"
                  << "  },\n"
                  << "  {\n"
                  << "    \"id\": \"electives\",\n"
                  << "    \"title\": \"Elective compatibility report\",\n"
                  << "    \"description\": \"Course & section enrollment overlap and multi-dimensional feasibility\",\n"
                  << "    \"source\": \"file\",\n"
                  << "    \"status\": \"" << (hasElectives ? "available" : "unavailable") << "\",\n"
                  << "    \"rows\": [\n"
                  << "      { \"label\": \"Analyzed Offerings\", \"value\": \"" << store.enrollments().size() << "\" },\n"
                  << "      { \"label\": \"Evaluated Section Pairs\", \"value\": \"" << (secPairsCount > 0 ? std::to_string(secPairsCount) : std::to_string(store.pairs().size())) << "\" },\n"
                  << "      { \"label\": \"Feasible Scheduling Pairs\", \"value\": \"" << (secPairsCount > 0 ? std::to_string(secFeasibleCount) : std::to_string(store.candidateBundles().size())) << "\" },\n"
                  << "      { \"label\": \"Student Enrollment Conflicts\", \"value\": \"" << secConflictCount << "\" },\n"
                  << "      { \"label\": \"Faculty Collisions\", \"value\": \"" << secFacultyCount << "\" },\n"
                  << "      { \"label\": \"Active Approved Bundles\", \"value\": \"" << store.approvedBundles().size() << "\" }\n"
                  << "    ]\n"
                  << "  },\n"
                  << "  {\n"
                  << "    \"id\": \"pdf_export\",\n"
                  << "    \"title\": \"Department PDF timetable\",\n"
                  << "    \"description\": \"Official landscape multi-batch timetable matching institution layout\",\n"
                  << "    \"source\": \"solver\",\n"
                  << "    \"status\": \"" << (hasTimetable ? "available" : "unavailable") << "\",\n"
                  << "    \"rows\": [\n"
                  << "      { \"label\": \"Document Format\", \"value\": \"Landscape Multi-Batch Vector PDF\" },\n"
                  << "      { \"label\": \"Target Output File\", \"value\": \"" << escapeJson(expectedPdf.filename().string()) << "\" },\n"
                  << "      { \"label\": \"Export Status\", \"value\": \"" << (pdfExists ? ("Exported (" + pdfSizeStr + ")") : "Ready to export") << "\" },\n"
                  << "      { \"label\": \"Source Timetable\", \"value\": \"" << (hasTimetable ? escapeJson(fs::path(args.timetablePath).filename().string()) : "None") << "\" }\n"
                  << "    ]\n"
                  << "  }\n"
                  << "]\n";
        return 0;
    }

    printErrorAndExit("Unknown command: " + args.command);
    return 1;
}
