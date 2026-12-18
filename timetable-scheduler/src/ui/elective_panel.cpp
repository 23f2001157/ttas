#include "elective_panel.h"
#include <algorithm>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <sstream>
#include <string>
#include <vector>
#include "imgui.h"
#include "../elective/bundle_store.h"
#include "../elective/enrollment_types.h"

namespace ui {

namespace {

namespace fs = std::filesystem;

// ---- Color helpers ----
static ImVec4 statusColor(const std::string& status) {
    if (status == "SAFE")    return ImVec4(0.2f, 0.85f, 0.3f, 1.0f);  // green
    if (status == "CONFLICT") return ImVec4(0.95f, 0.25f, 0.25f, 1.0f); // red
    return ImVec4(0.95f, 0.75f, 0.1f, 1.0f);                           // amber = UNKNOWN
}

static const char* statusLabel(elective::CompatStatus s) {
    switch (s) {
        case elective::CompatStatus::Safe:     return "SAFE";
        case elective::CompatStatus::Conflict: return "CONFLICT";
        default:                               return "UNKNOWN";
    }
}

static ImVec4 statusColorFromEnum(elective::CompatStatus s) {
    return statusColor(statusLabel(s));
}

// Build a run-command string for the Python analyzer.
static std::string buildAnalyzerCmd(const std::string& inputDir, const std::string& outputDir) {
    // Use the venv python from tools/ingest/venv
#ifdef _WIN32
    std::string python = "tools\\ingest\\venv\\Scripts\\python.exe";
    std::string script = "tools\\ingest\\elective_analyzer.py";
#else
    std::string python = "tools/ingest/venv/bin/python3";
    std::string script = "tools/ingest/elective_analyzer.py";
#endif
    return "\"" + python + "\" \"" + script + "\" --input-dir \"" + inputDir +
           "\" --output-dir \"" + outputDir + "\"";
}

static std::string buildTemplateCmd(const std::string& outputDir) {
#ifdef _WIN32
    std::string python = "tools\\ingest\\venv\\Scripts\\python.exe";
    std::string script = "tools\\ingest\\generate_template.py";
#else
    std::string python = "tools/ingest/venv/bin/python3";
    std::string script = "tools/ingest/generate_template.py";
#endif
    return "\"" + python + "\" \"" + script + "\" --output \"" + outputDir +
           "/Course_Enrollment_Template.xlsx\"";
}

// ---- Panel state ----
struct ElectivePanelState {
    // Screen navigation
    int activeTab = 0;  // 0=Import, 1=Analyze, 2=Matrix, 3=Bundles, 4=Apply

    // Import screen
    char inputDir[512] = "data/raw";
    std::string statusMessage;
    bool analysisRunning = false;

    // Matrix screen
    int selectedPairA = -1;
    int selectedPairB = -1;
    bool showSharedStudents = false;

    // Bundle screen
    int selectedCandidateIdx = -1;
    int selectedApprovedIdx  = -1;
    std::string bundleActionMsg;

    // Apply screen
    std::string applyMessage;
    bool applySuccess = false;

    // Template
    std::string templateMsg;
};

static ElectivePanelState g_state;

// ---- Screen 1: Import ----
static void renderImportTab(elective::BundleStore& store, const std::string& dataDir) {
    ImGui::TextWrapped("Place your elective enrollment .xlsx files in the input directory, then run the analyzer.");
    ImGui::Spacing();

    // Template generator
    if (ImGui::Button("Generate Enrollment Template", ImVec2(260, 0))) {
        std::string cmd = buildTemplateCmd("data/template");
        int rc = std::system(cmd.c_str());
        g_state.templateMsg = rc == 0
            ? "Template saved to data/template/Course_Enrollment_Template.xlsx"
            : "Template generation failed (exit " + std::to_string(rc) + ") — check console";
    }
    if (!g_state.templateMsg.empty()) {
        ImGui::SameLine();
        bool isErr = g_state.templateMsg.find("failed") != std::string::npos;
        ImGui::TextColored(isErr ? ImVec4(0.95f, 0.3f, 0.3f, 1.0f) : ImVec4(0.2f, 0.85f, 0.3f, 1.0f),
                           "%s", g_state.templateMsg.c_str());
    }

    ImGui::Spacing();
    ImGui::Separator();
    ImGui::Spacing();

    ImGui::TextUnformatted("Input directory (contains .xlsx enrollment files):");
    ImGui::SetNextItemWidth(480);
    ImGui::InputText("##inputdir", g_state.inputDir, sizeof(g_state.inputDir));
    ImGui::SameLine();
    if (ImGui::Button("Scan")) {
        // List xlsx files in the input dir
        g_state.statusMessage.clear();
        std::error_code ec;
        if (!fs::exists(g_state.inputDir, ec)) {
            g_state.statusMessage = "Directory not found: " + std::string(g_state.inputDir);
        } else {
            int count = 0;
            for (const auto& entry : fs::directory_iterator(g_state.inputDir, ec)) {
                if (entry.path().extension() == ".xlsx") ++count;
            }
            g_state.statusMessage = "Found " + std::to_string(count) + " .xlsx file(s) in " +
                                    std::string(g_state.inputDir);
        }
    }

    ImGui::Spacing();

    // List xlsx files in input dir
    std::error_code ec2;
    if (fs::exists(g_state.inputDir, ec2)) {
        if (ImGui::BeginChild("FileList", ImVec2(0, 120), true)) {
            bool any = false;
            for (const auto& entry : fs::directory_iterator(g_state.inputDir, ec2)) {
                if (entry.path().extension() == ".xlsx") {
                    ImGui::TextUnformatted(entry.path().filename().string().c_str());
                    any = true;
                }
            }
            if (!any) ImGui::TextDisabled("(no .xlsx files found)");
        }
        ImGui::EndChild();
    }

    ImGui::Spacing();

    if (ImGui::Button("Run Elective Analyzer", ImVec2(200, 0))) {
        std::string cmd = buildAnalyzerCmd(g_state.inputDir, dataDir);
        int rc = std::system(cmd.c_str());
        if (rc == 0) {
            bool loaded = store.loadFromDisk(dataDir);
            g_state.statusMessage = loaded
                ? ("Analysis complete. " + std::to_string(store.enrollments().size()) +
                   " courses loaded, " + std::to_string(store.candidateBundles().size()) +
                   " candidate bundles found.")
                : ("Analyzer ran but data failed to load: " + store.lastError());
        } else {
            g_state.statusMessage = "Analyzer failed (exit " + std::to_string(rc) + ") — check console for details";
        }
    }

    if (!g_state.statusMessage.empty()) {
        ImGui::Spacing();
        ImGui::PushStyleColor(ImGuiCol_Text,
            g_state.statusMessage.find("fail") != std::string::npos ||
            g_state.statusMessage.find("Error") != std::string::npos
                ? ImVec4(0.95f, 0.3f, 0.3f, 1.0f)
                : ImVec4(0.3f, 0.9f, 0.4f, 1.0f));
        ImGui::TextWrapped("%s", g_state.statusMessage.c_str());
        ImGui::PopStyleColor();
    }

    if (store.isLoaded()) {
        ImGui::Spacing();
        ImGui::Separator();
        ImGui::Spacing();
        ImGui::TextUnformatted("Last loaded:");
        ImGui::SameLine();
        ImGui::TextDisabled("%s", store.lastLoadTimestamp().c_str());

        if (ImGui::Button("Reload from disk", ImVec2(160, 0))) {
            bool ok = store.loadFromDisk(dataDir);
            g_state.statusMessage = ok ? "Reloaded successfully." : ("Reload failed: " + store.lastError());
        }
    }
}

// ---- Screen 2: Analyze (summary) ----
static void renderAnalyzeTab(const elective::BundleStore& store) {
    if (!store.isLoaded()) {
        ImGui::TextColored(ImVec4(0.95f, 0.75f, 0.1f, 1.0f),
            "No data loaded. Go to the Import tab and run the analyzer.");
        return;
    }

    const auto& enrollments = store.enrollments();
    const auto& pairs       = store.pairs();
    const auto& bundles     = store.candidateBundles();

    int totalStudents   = 0;
    int requiringReview = 0;
    int safePairs       = 0;
    int conflictPairs   = 0;
    int unknownPairs    = 0;

    for (const auto& e : enrollments) {
        totalStudents += e.studentCount;
        if (e.dataQuality == "poor" || e.dataQuality == "partial") ++requiringReview;
    }
    for (const auto& p : pairs) {
        if (p.status == elective::CompatStatus::Safe)     ++safePairs;
        else if (p.status == elective::CompatStatus::Conflict) ++conflictPairs;
        else ++unknownPairs;
    }

    ImGui::Spacing();
    ImGui::Columns(2, "SummaryColumns", false);
    ImGui::SetColumnWidth(0, 280);

    auto metric = [](const char* label, int value, ImVec4 color = {0.8f,0.8f,0.8f,1.0f}) {
        ImGui::TextUnformatted(label);
        ImGui::NextColumn();
        ImGui::PushStyleColor(ImGuiCol_Text, color);
        ImGui::Text("%d", value);
        ImGui::PopStyleColor();
        ImGui::NextColumn();
    };

    metric("Courses imported:", static_cast<int>(enrollments.size()));
    metric("Total student records processed:", totalStudents);
    metric("Courses requiring review (partial / poor):", requiringReview,
           requiringReview > 0 ? ImVec4(0.95f, 0.75f, 0.1f, 1.0f) : ImVec4(0.3f, 0.9f, 0.4f, 1.0f));
    metric("Conflict-free course pairs (SAFE):", safePairs,
           ImVec4(0.2f, 0.85f, 0.3f, 1.0f));
    metric("Conflicting course pairs:", conflictPairs,
           conflictPairs > 0 ? ImVec4(0.95f, 0.25f, 0.25f, 1.0f) : ImVec4(0.3f, 0.9f, 0.4f, 1.0f));
    metric("Pairs requiring review (UNKNOWN):", unknownPairs,
           unknownPairs > 0 ? ImVec4(0.95f, 0.75f, 0.1f, 1.0f) : ImVec4(0.3f, 0.9f, 0.4f, 1.0f));
    metric("Candidate compatible bundles:", static_cast<int>(bundles.size()),
           ImVec4(0.4f, 0.7f, 1.0f, 1.0f));
    metric("Approved same-slot groups:", static_cast<int>(store.approvedBundles().size()),
           ImVec4(0.4f, 0.7f, 1.0f, 1.0f));

    ImGui::Columns(1);
    ImGui::Spacing();
    ImGui::Separator();
    ImGui::Spacing();

    // Course quality table
    if (ImGui::CollapsingHeader("Course Import Details")) {
        if (ImGui::BeginTable("CourseTable", 4,
            ImGuiTableFlags_Borders | ImGuiTableFlags_RowBg | ImGuiTableFlags_ScrollY,
            ImVec2(0, 200))) {
            ImGui::TableSetupScrollFreeze(0, 1);
            ImGui::TableSetupColumn("Course Name", ImGuiTableColumnFlags_WidthStretch);
            ImGui::TableSetupColumn("Students", ImGuiTableColumnFlags_WidthFixed, 80);
            ImGui::TableSetupColumn("Quality", ImGuiTableColumnFlags_WidthFixed, 80);
            ImGui::TableSetupColumn("Warnings", ImGuiTableColumnFlags_WidthStretch);
            ImGui::TableHeadersRow();

            for (const auto& e : enrollments) {
                ImGui::TableNextRow();
                ImGui::TableSetColumnIndex(0);
                ImGui::TextUnformatted(e.courseName.c_str());

                ImGui::TableSetColumnIndex(1);
                ImGui::Text("%d", e.studentCount);

                ImGui::TableSetColumnIndex(2);
                ImVec4 qColor = (e.dataQuality == "good") ? ImVec4(0.2f,0.85f,0.3f,1.0f)
                              : (e.dataQuality == "partial") ? ImVec4(0.95f,0.75f,0.1f,1.0f)
                              : ImVec4(0.95f,0.25f,0.25f,1.0f);
                ImGui::TextColored(qColor, "%s", e.dataQuality.c_str());

                ImGui::TableSetColumnIndex(3);
                if (!e.warnings.empty()) {
                    std::string allWarnings;
                    for (size_t wi = 0; wi < e.warnings.size(); ++wi) {
                        if (wi > 0) allWarnings += "; ";
                        allWarnings += e.warnings[wi];
                    }
                    std::string summary = "[" + std::to_string(e.warnings.size()) + " warning" +
                                          (e.warnings.size() > 1 ? "s] " : "] ") + e.warnings[0];
                    if (summary.size() > 65) summary = summary.substr(0, 62) + "...";
                    ImGui::TextColored(ImVec4(0.95f, 0.75f, 0.1f, 1.0f), "%s", summary.c_str());
                    if (ImGui::IsItemHovered())
                        ImGui::SetTooltip("%s", allWarnings.c_str());
                } else {
                    ImGui::TextColored(ImVec4(0.2f, 0.85f, 0.3f, 1.0f), "None");
                }
            }
            ImGui::EndTable();
        }
    }
}

// ---- Screen 3: Compatibility Matrix ----
static void renderMatrixTab(const elective::BundleStore& store) {
    if (!store.isLoaded() || store.enrollments().empty()) {
        ImGui::TextColored(ImVec4(0.95f, 0.75f, 0.1f, 1.0f),
            "No enrollment data. Run the analyzer first.");
        return;
    }

    const auto& enrollments = store.enrollments();
    const int N = static_cast<int>(enrollments.size());

    ImGui::TextUnformatted("Compatibility matrix (click a cell for details):");
    ImGui::Spacing();

    // Color legend
    ImGui::ColorButton("##safe_dot", ImVec4(0.2f,0.85f,0.3f,1.0f), 0, ImVec2(12,12));
    ImGui::SameLine(); ImGui::TextUnformatted("SAFE  ");
    ImGui::SameLine();
    ImGui::ColorButton("##conf_dot", ImVec4(0.95f,0.25f,0.25f,1.0f), 0, ImVec2(12,12));
    ImGui::SameLine(); ImGui::TextUnformatted("CONFLICT  ");
    ImGui::SameLine();
    ImGui::ColorButton("##unk_dot", ImVec4(0.95f,0.75f,0.1f,1.0f), 0, ImVec2(12,12));
    ImGui::SameLine(); ImGui::TextUnformatted("UNKNOWN  ");
    ImGui::SameLine();
    ImGui::ColorButton("##self_dot", ImVec4(0.3f,0.3f,0.3f,1.0f), 0, ImVec2(12,12));
    ImGui::SameLine(); ImGui::TextUnformatted("self");
    ImGui::Spacing();

    float cellSize = 44.0f;
    float labelWidth = 220.0f;

    // Scrollable matrix region
    if (ImGui::BeginChild("MatrixScroll", ImVec2(0, 380), false, ImGuiWindowFlags_HorizontalScrollbar)) {
        // Column headers (abbreviated with tooltip)
        ImGui::SetCursorPosX(ImGui::GetCursorPosX() + labelWidth);
        for (int j = 0; j < N; ++j) {
            std::string abbr = enrollments[j].courseName;
            if (abbr.size() > 8) abbr = abbr.substr(0, 7) + ".";
            ImGui::SameLine(labelWidth + j * cellSize);
            ImGui::TextDisabled("%s", abbr.c_str());
            if (ImGui::IsItemHovered()) {
                ImGui::SetTooltip("%s", enrollments[j].courseName.c_str());
            }
        }
        ImGui::Spacing();

        for (int i = 0; i < N; ++i) {
            // Row label
            std::string rowLabel = enrollments[i].courseName;
            if (rowLabel.size() > 28) rowLabel = rowLabel.substr(0, 26) + "..";
            ImGui::TextUnformatted(rowLabel.c_str());
            if (rowLabel.size() > 28 && ImGui::IsItemHovered()) {
                ImGui::SetTooltip("%s", enrollments[i].courseName.c_str());
            }

            for (int j = 0; j < N; ++j) {
                ImGui::SameLine(labelWidth + j * cellSize);

                if (i == j) {
                    ImGui::ColorButton(("##diag" + std::to_string(i)).c_str(),
                        ImVec4(0.3f,0.3f,0.3f,1.0f), 0, ImVec2(cellSize - 4, cellSize - 4));
                    continue;
                }

                const auto* pair = store.findPair(enrollments[i].courseName, enrollments[j].courseName);
                ImVec4 color = (pair == nullptr)
                    ? ImVec4(0.5f, 0.5f, 0.5f, 1.0f)
                    : statusColorFromEnum(pair->status);

                std::string cellId = "##cell" + std::to_string(i) + "_" + std::to_string(j);
                if (ImGui::ColorButton(cellId.c_str(), color, 0, ImVec2(cellSize - 4, cellSize - 4))) {
                    g_state.selectedPairA = i;
                    g_state.selectedPairB = j;
                }
                if (pair && ImGui::IsItemHovered()) {
                    ImGui::BeginTooltip();
                    ImGui::Text("%s vs %s", enrollments[i].courseName.c_str(),
                                enrollments[j].courseName.c_str());
                    ImGui::Text("Status: %s", statusLabel(pair->status));
                    ImGui::Text("Shared students: %d", pair->sharedCount);
                    ImGui::Text("Overlap: %.1f%%", pair->overlapPct);
                    ImGui::EndTooltip();
                }
            }
        }
    }
    ImGui::EndChild();

    // Detail pane for selected pair
    if (g_state.selectedPairA >= 0 && g_state.selectedPairB >= 0 &&
        g_state.selectedPairA < N && g_state.selectedPairB < N) {
        ImGui::Spacing();
        ImGui::Separator();
        ImGui::Spacing();

        const auto& ea = enrollments[g_state.selectedPairA];
        const auto& eb = enrollments[g_state.selectedPairB];
        const auto* pair = store.findPair(ea.courseName, eb.courseName);

        ImGui::Text("Selected pair:  %s  vs  %s", ea.courseName.c_str(), eb.courseName.c_str());
        if (pair) {
            ImGui::TextColored(statusColorFromEnum(pair->status),
                "Status: %s", statusLabel(pair->status));
            ImGui::Text("Enrollment A: %d   Enrollment B: %d   Shared: %d   Overlap: %.1f%%",
                pair->countA, pair->countB, pair->sharedCount, pair->overlapPct);
            if (!pair->warnings.empty()) {
                ImGui::TextColored(ImVec4(0.95f,0.75f,0.1f,1.0f), "Warnings:");
                for (const auto& w : pair->warnings)
                    ImGui::BulletText("%s", w.c_str());
            }
        } else {
            ImGui::TextDisabled("No analysis data for this pair.");
        }
    }
}

// ---- Screen 4: Bundle Recommendations ----
static void renderBundlesTab(elective::BundleStore& store, const std::string& dataDir) {
    if (!store.isLoaded()) {
        ImGui::TextColored(ImVec4(0.95f, 0.75f, 0.1f, 1.0f),
            "No data loaded. Run the analyzer first.");
        return;
    }

    const auto& candidates = store.candidateBundles();
    const auto& approved   = store.approvedBundles();

    ImGui::Spacing();

    // Candidate bundles
    if (ImGui::CollapsingHeader("Candidate Compatible Bundles", ImGuiTreeNodeFlags_DefaultOpen)) {
        ImGui::TextWrapped(
            "These are course groups where every pair of courses has zero overlapping students. "
            "Select a bundle and click 'Approve' to make it a scheduling constraint.");
        ImGui::Spacing();

        if (candidates.empty()) {
            ImGui::TextDisabled("No candidate bundles found. Check that multiple courses have been imported.");
        } else {
            if (ImGui::BeginTable("CandidateTable", 3,
                ImGuiTableFlags_Borders | ImGuiTableFlags_RowBg | ImGuiTableFlags_ScrollY |
                ImGuiTableFlags_Resizable, ImVec2(0, 180))) {
                ImGui::TableSetupScrollFreeze(0, 1);
                ImGui::TableSetupColumn("#", ImGuiTableColumnFlags_WidthFixed, 40);
                ImGui::TableSetupColumn("Courses", ImGuiTableColumnFlags_WidthStretch);
                ImGui::TableSetupColumn("Size", ImGuiTableColumnFlags_WidthFixed, 50);
                ImGui::TableHeadersRow();

                for (int i = 0; i < static_cast<int>(candidates.size()); ++i) {
                    const auto& b = candidates[i];
                    ImGui::TableNextRow();
                    ImGui::TableSetColumnIndex(0);
                    bool sel = (g_state.selectedCandidateIdx == i);
                    if (ImGui::Selectable(std::to_string(i + 1).c_str(), sel,
                            ImGuiSelectableFlags_SpanAllColumns)) {
                        if (g_state.selectedCandidateIdx != i) {
                            g_state.selectedCandidateIdx = i;
                            g_state.bundleActionMsg.clear();  // Clear stale feedback on switch
                        }
                    }
                    ImGui::TableSetColumnIndex(1);
                    std::string names;
                    for (size_t ci = 0; ci < b.courseNames.size(); ++ci) {
                        if (ci > 0) names += " + ";
                        names += b.courseNames[ci];
                    }
                    ImGui::TextUnformatted(names.c_str());
                    ImGui::TableSetColumnIndex(2);
                    ImGui::Text("%d", static_cast<int>(b.courseNames.size()));
                }
                ImGui::EndTable();
            }
        }

        if (g_state.selectedCandidateIdx >= 0 &&
            g_state.selectedCandidateIdx < static_cast<int>(candidates.size())) {
            ImGui::Spacing();
            const auto& sel = candidates[g_state.selectedCandidateIdx];

            // Verify all pairs
            bool allVerified = true;
            for (size_t x = 0; x < sel.courseNames.size(); ++x) {
                for (size_t y = x + 1; y < sel.courseNames.size(); ++y) {
                    const auto* p = store.findPair(sel.courseNames[x], sel.courseNames[y]);
                    if (!p || p->status != elective::CompatStatus::Safe) {
                        allVerified = false;
                    }
                }
            }

            ImGui::Text("Bundle %d details:", g_state.selectedCandidateIdx + 1);
            for (size_t x = 0; x < sel.courseNames.size(); ++x) {
                for (size_t y = x + 1; y < sel.courseNames.size(); ++y) {
                    const auto* p = store.findPair(sel.courseNames[x], sel.courseNames[y]);
                    if (p) {
                        ImGui::BulletText("%s + %s: %s (%d shared)",
                            sel.courseNames[x].c_str(), sel.courseNames[y].c_str(),
                            statusLabel(p->status), p->sharedCount);
                    }
                }
            }

            bool canApprove = store.canApproveBundle(g_state.selectedCandidateIdx);
            if (!canApprove) {
                ImGui::TextColored(ImVec4(0.95f, 0.25f, 0.25f, 1.0f),
                    "Cannot approve: one or more courses in this bundle are already assigned to another active approved bundle.");
            }

            if (!allVerified) {
                ImGui::TextColored(ImVec4(0.95f, 0.25f, 0.25f, 1.0f),
                    "WARNING: this bundle failed re-verification — not all pairs are SAFE.");
            }

            ImGui::BeginDisabled(!canApprove || !allVerified);
            if (ImGui::Button("Approve Bundle as Same-Slot Group", ImVec2(300, 0))) {
                bool ok = store.approveBundle(g_state.selectedCandidateIdx);
                if (ok) {
                    g_state.bundleActionMsg = "Bundle approved!";
                    store.saveApprovedBundles(dataDir);
                } else {
                    g_state.bundleActionMsg = "Approval failed: " +
                        std::string(!canApprove ? "course already in another approved bundle." : "validation failed.");
                }
            }
            ImGui::EndDisabled();

            if (!g_state.bundleActionMsg.empty()) {
                ImGui::SameLine();
                bool isSuccess = g_state.bundleActionMsg.find("approved") != std::string::npos ||
                                 g_state.bundleActionMsg.find("cleared") != std::string::npos ||
                                 g_state.bundleActionMsg.find("revoked") != std::string::npos;
                ImGui::TextColored(isSuccess
                    ? ImVec4(0.2f, 0.85f, 0.3f, 1.0f)
                    : ImVec4(0.95f, 0.25f, 0.25f, 1.0f),
                    "%s", g_state.bundleActionMsg.c_str());
            }
        }
    }

    ImGui::Spacing();

    // Approved bundles
    if (ImGui::CollapsingHeader("Approved Same-Slot Groups", ImGuiTreeNodeFlags_DefaultOpen)) {
        if (approved.empty()) {
            ImGui::TextDisabled("No bundles approved yet.");
        } else {
            if (ImGui::BeginTable("ApprovedTable", 3,
                ImGuiTableFlags_Borders | ImGuiTableFlags_RowBg | ImGuiTableFlags_ScrollY,
                ImVec2(0, 150))) {
                ImGui::TableSetupScrollFreeze(0, 1);
                ImGui::TableSetupColumn("Bundle ID", ImGuiTableColumnFlags_WidthFixed, 80);
                ImGui::TableSetupColumn("Courses", ImGuiTableColumnFlags_WidthStretch);
                ImGui::TableSetupColumn("Approved At", ImGuiTableColumnFlags_WidthFixed, 160);
                ImGui::TableHeadersRow();

                for (int i = 0; i < static_cast<int>(approved.size()); ++i) {
                    const auto& b = approved[i];
                    ImGui::TableNextRow();
                    ImGui::TableSetColumnIndex(0);
                    bool sel = (g_state.selectedApprovedIdx == i);
                    if (ImGui::Selectable(std::to_string(b.bundleId).c_str(), sel,
                            ImGuiSelectableFlags_SpanAllColumns)) {
                        if (g_state.selectedApprovedIdx != i) {
                            g_state.selectedApprovedIdx = i;
                            g_state.bundleActionMsg.clear();  // Clear stale feedback on switch
                        }
                    }
                    ImGui::TableSetColumnIndex(1);
                    std::string names;
                    for (size_t ci = 0; ci < b.courseNames.size(); ++ci) {
                        if (ci > 0) names += " + ";
                        names += b.courseNames[ci];
                    }
                    ImGui::TextUnformatted(names.c_str());
                    ImGui::TableSetColumnIndex(2);
                    ImGui::TextUnformatted(b.approvedAt.c_str());
                }
                ImGui::EndTable();
            }
        }

        ImGui::Spacing();
        if (g_state.selectedApprovedIdx >= 0 &&
            g_state.selectedApprovedIdx < static_cast<int>(approved.size())) {
            if (ImGui::Button("Revoke Selected Approval", ImVec2(200, 0))) {
                store.unapproveBundle(g_state.selectedApprovedIdx);
                store.saveApprovedBundles(dataDir);
                g_state.selectedApprovedIdx = -1;
                g_state.bundleActionMsg = "Approval revoked.";
            }
        }
        if (ImGui::Button("Clear All Approvals", ImVec2(160, 0))) {
            ImGui::OpenPopup("ConfirmClearApprovals");
        }
        if (ImGui::BeginPopupModal("ConfirmClearApprovals", nullptr,
                ImGuiWindowFlags_AlwaysAutoResize)) {
            ImGui::Text("Remove ALL approved same-slot groups?");
            ImGui::Spacing();
            if (ImGui::Button("Yes, clear all", ImVec2(140, 0))) {
                store.clearAllApprovals();
                store.saveApprovedBundles(dataDir);
                g_state.selectedCandidateIdx = -1;
                g_state.selectedApprovedIdx = -1;
                g_state.bundleActionMsg = "All approvals cleared.";
                ImGui::CloseCurrentPopup();
            }
            ImGui::SameLine();
            if (ImGui::Button("Cancel", ImVec2(90, 0))) ImGui::CloseCurrentPopup();
            ImGui::EndPopup();
        }
    }
}

// ---- Screen 5: Apply to Scheduler ----
static void renderApplyTab(const elective::BundleStore& store) {
    if (!store.isLoaded()) {
        ImGui::TextColored(ImVec4(0.95f, 0.75f, 0.1f, 1.0f),
            "No data loaded. Run the analyzer first.");
        return;
    }

    ImGui::TextWrapped(
        "Approved same-slot groups are automatically available to the scheduler. "
        "When you click 'Reschedule' in the main view, the solver will enforce these grouping constraints.\n\n"
        "The scheduler guarantees:\n"
        "  • No approved bundle is split across different timetable slots.\n"
        "  • All existing constraints (teacher, room, batch, duration) remain enforced.\n"
        "  • If a bundle cannot be scheduled, the solver will report infeasibility.");
    ImGui::Spacing();

    const auto& groups = store.approvedBundles();
    if (groups.empty()) {
        ImGui::TextDisabled("No approved same-slot groups. Approve bundles in the Bundles tab first.");
        return;
    }

    ImGui::Text("Active same-slot constraints:");
    ImGui::Spacing();

    for (const auto& b : groups) {
        ImGui::BulletText("Bundle %d: ", b.bundleId);
        for (size_t ci = 0; ci < b.courseNames.size(); ++ci) {
            ImGui::SameLine();
            if (ci > 0) { ImGui::TextUnformatted(" + "); ImGui::SameLine(); }
            ImGui::TextUnformatted(b.courseNames[ci].c_str());
        }
    }

    ImGui::Spacing();
    ImGui::Separator();
    ImGui::Spacing();

    ImGui::TextWrapped(
        "These constraints are now active. Use the 'Reschedule' button in the main "
        "timetable view to regenerate a timetable that satisfies them.");

    ImGui::Spacing();
    ImGui::TextColored(ImVec4(0.5f, 0.8f, 1.0f, 1.0f),
        "NOTE: Same-slot courses will share the same day and period. Each will still "
        "be assigned its own classroom or lab, subject to room availability.");
}

}  // namespace

// ---- Public entry point ----
void renderElectivePanel(elective::BundleStore& store, const std::string& dataDir) {
    ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, ImVec2(12, 10));

    const char* tabNames[] = {
        "1. Import", "2. Analyze", "3. Matrix", "4. Bundles", "5. Apply"
    };

    if (ImGui::BeginTabBar("ElectiveTabs")) {
        for (int i = 0; i < 5; ++i) {
            if (ImGui::BeginTabItem(tabNames[i])) {
                g_state.activeTab = i;
                ImGui::EndTabItem();
            }
        }
        ImGui::EndTabBar();
    }

    ImGui::Spacing();

    switch (g_state.activeTab) {
        case 0: renderImportTab(store, dataDir); break;
        case 1: renderAnalyzeTab(store);         break;
        case 2: renderMatrixTab(store);           break;
        case 3: renderBundlesTab(store, dataDir); break;
        case 4: renderApplyTab(store);            break;
    }

    ImGui::PopStyleVar();
}

}  // namespace ui
