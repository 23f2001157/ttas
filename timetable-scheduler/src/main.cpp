#include <algorithm>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>
#include <SDL3/SDL.h>
#include <SDL3/SDL_dialog.h>
#include "imgui.h"
#include "imgui_impl_sdl3.h"
#include "imgui_impl_sdlrenderer3.h"
#include "io/json_loader.h"
#include "solver/csp.h"
#include "ui/grid_view.h"
#include "ui/elective_panel.h"
#include "solver/constraints.h"
#include "io/timetable_pdf_export.h"
#include "elective/bundle_store.h"
#include "elective/elective_io.h"
#include "validator/timetable_validator.h"

namespace {

namespace fs = std::filesystem;

// Where we remember the last Excel path the user picked, so it's
// pre-filled next launch instead of starting blank every time.
const fs::path kConfigPath = "data/config/last_excel_path.txt";

std::string loadLastSourcePath() {
    std::ifstream file(kConfigPath);
    if (!file) return "";
    std::string path;
    std::getline(file, path);
    return path;
}

void saveLastSourcePath(const std::string& path) {
    std::error_code ec;
    fs::create_directories(kConfigPath.parent_path(), ec);
    std::ofstream file(kConfigPath, std::ios::trunc);
    if (file) file << path;
}

// Set by the native file-dialog callback (onExcelFileChosen) once the
// user picks a file. Checked once per frame in the main loop. SDL's file
// dialog is asynchronous — the callback may fire from a different point
// in the frame than the button click that opened it, so we can't just
// write into a local variable and use it immediately.
std::string g_pendingExcelPath;
bool g_excelPathPending = false;

std::string g_pendingSavePath;
bool g_savePathPending = false;

void SDLCALL onSavePathChosen(void* /*userdata*/, const char* const* filelist, int /*filter*/) {
    if (filelist && filelist[0]) {
        g_pendingSavePath = filelist[0];
        g_savePathPending = true;
    }
}

void SDLCALL onExcelFileChosen(void* /*userdata*/, const char* const* filelist, int /*filter*/) {
    if (filelist && filelist[0]) {
        g_pendingExcelPath = filelist[0];
        g_excelPathPending = true;
    }
    // filelist is null on error, or points to an empty (non-null) entry
    // if the user cancelled — either way, nothing to do.
}

// Copies the bundled blank template to the user's Downloads folder (falls
// back to the current directory if $HOME/%USERPROFILE% isn't set). Returns
// a message describing what happened, for display in the UI.
std::string downloadTemplate() {
    const fs::path source = "data/template/course_data_template.xlsx";

#ifdef _WIN32
    const char* homeEnv = std::getenv("USERPROFILE");
#else
    const char* homeEnv = std::getenv("HOME");
#endif
    fs::path destDir = homeEnv ? fs::path(homeEnv) / "Downloads" : fs::path(".");

    std::error_code ec;
    if (!fs::exists(destDir, ec)) destDir = homeEnv ? fs::path(homeEnv) : fs::path(".");

    fs::path dest = destDir / "course_data_template.xlsx";

    if (!fs::exists(source, ec)) {
        return "Template file not found at " + source.string();
    }

    fs::copy_file(source, dest, fs::copy_options::overwrite_existing, ec);
    if (ec) {
        return "Failed to save template: " + ec.message();
    }
    return "Saved template to " + dest.string();
}

// Re-runs normalize.py against whatever Excel path was picked, and
// reloads + re-solves the dataset in place. On success, remembers the
// path for next launch.
std::string reloadFromExcel(core::Dataset& dataset, const std::string& userPath) {
#ifdef _WIN32
    const fs::path venvPython = "tools/ingest/venv/Scripts/python.exe";
#else
    const fs::path venvPython = "tools/ingest/venv/bin/python3";
#endif

    if (userPath.empty()) {
        return "No file selected — click \"Choose File...\" and pick your course_data_template.xlsx.";
    }

    fs::path xlsxPath(userPath);
    std::error_code ec;
    if (!fs::exists(xlsxPath, ec)) {
        return "Excel file not found at " + xlsxPath.string();
    }
    if (!fs::exists(venvPython, ec)) {
        return "venv python not found at " + venvPython.string() +
               " — check the path matches your tools/ingest/venv layout";
    }

    std::string cmd = "\"" + venvPython.string() + "\" \"tools/ingest/normalize.py\" \"" +
                       xlsxPath.string() + "\" \"data/normalized/dataset.json\"";
    int rc = std::system(cmd.c_str());
    if (rc != 0) {
        return "normalize.py failed (exit code " + std::to_string(rc) + ") — check the console for warnings";
    }

    try {
        dataset = io::loadDataset("data/normalized/dataset.json");
    } catch (const std::exception& e) {
        return std::string("Reload succeeded but dataset load failed: ") + e.what();
    }

    solver::solve(dataset);
    saveLastSourcePath(userPath);
    return "Reloaded: " + std::to_string(dataset.courses().size()) + " courses, " +
           std::to_string(dataset.batches().size()) + " batches, " +
           std::to_string(dataset.sections().size()) + " sections";
}

}  // namespace


int main(int, char**) {
    // --- dataset load + solve ---
    core::Dataset dataset;
    try {
        dataset = io::loadDataset("data/normalized/dataset.json");
        std::cout << "Loaded dataset: "
                  << dataset.courses().size() << " courses, "
                  << dataset.staffList().size() << " staff, "
                  << dataset.batches().size() << " batches, "
                  << dataset.sections().size() << " sections\n";
    } catch (const std::exception& e) {
        std::cerr << "Dataset load failed: " << e.what() << "\n";
        return 1;
    }

    // --- Load elective bundle data (non-fatal if not yet generated) ---
    static elective::BundleStore bundleStore;
    {
        bool ok = bundleStore.loadFromDisk("data/elective");
        if (ok) {
            std::cout << "Elective data loaded: "
                      << bundleStore.enrollments().size() << " courses, "
                      << bundleStore.approvedBundles().size() << " approved bundles\n";
        } else {
            std::cout << "No elective data yet (" << bundleStore.lastError()
                      << ") — use the Elective Compatibility Analyzer to generate it.\n";
        }
    }

    // Build same-slot constraints from approved bundles
    auto sameSlotConstraints = elective::buildSameSlotConstraints(
        bundleStore.approvedSameSlotGroups(), dataset);

    auto result = solver::solve(dataset, sameSlotConstraints);
    if (result.success) {
        std::cout << "Solved! All sections placed.\n";
        // Run independent post-solve timetable validator
        auto valResult = validator::validateTimetable(dataset, sameSlotConstraints);
        std::cout << "[Validator] " << valResult.summary() << "\n";
    } else {
        const auto& f = *result.failure;
        std::cout << "FAILED at depth " << f.depthReached
                  << " — section " << f.sectionId
                  << " (course " << f.courseId << ", batch " << f.batchId
                  << ", staff " << f.staffId << "), block " << f.blockIndex
                  << (f.isLab ? " [lab" : " [theory") << " len=" << f.lengthInPeriods << "]"
                  << " — " << f.legalCandidates << "/" << f.totalDomainSize << " legal candidates\n";
    }

    // --- SDL3 + ImGui bootstrap ---
    if (!SDL_Init(SDL_INIT_VIDEO)) {
        SDL_Log("SDL_Init failed: %s", SDL_GetError());
        return 1;
    }

    SDL_Window* window = SDL_CreateWindow("Timetable Scheduler", 980, 760, SDL_WINDOW_RESIZABLE);
    SDL_Renderer* renderer = SDL_CreateRenderer(window, nullptr);

    IMGUI_CHECKVERSION();
    ImGui::CreateContext();
    ImGuiIO& io = ImGui::GetIO();
    io.IniFilename = nullptr;

    ImGui::StyleColorsDark();
    ImGui_ImplSDL3_InitForSDLRenderer(window, renderer);
    ImGui_ImplSDLRenderer3_Init(renderer);

    static core::CourseId selectedCourse = -1;
    static int selectedSemester = -1;
    static core::BatchId selectedBatch = -1;

    // Pre-populated with whatever path was picked and successfully
    // reloaded last time, so a fresh launch doesn't start from scratch.
    static std::string excelPath = loadLastSourcePath();

    bool running = true;
    while (running) {
        SDL_Event event;
        while (SDL_PollEvent(&event)) {
            ImGui_ImplSDL3_ProcessEvent(&event);
            if (event.type == SDL_EVENT_QUIT) running = false;
        }

        if (g_excelPathPending) {
            excelPath = g_pendingExcelPath;
            g_excelPathPending = false;
        }
        static std::string saveMessage;
        if (g_savePathPending) {
            bool ok = io::exportTimetablePdf(dataset, g_pendingSavePath);
            saveMessage = ok ? ("Saved to " + g_pendingSavePath) : "Failed to save PDF";
            g_savePathPending = false;
        }

        ImGui_ImplSDLRenderer3_NewFrame();
        ImGui_ImplSDL3_NewFrame();
        ImGui::NewFrame();

        // --- single window filling the whole app, no floating panels ---
        ImGui::SetNextWindowPos(ImVec2(0, 0), ImGuiCond_Always);
        ImGui::SetNextWindowSize(io.DisplaySize, ImGuiCond_Always);
        ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, ImVec2(24, 20));
        ImGui::Begin("Timetable Grid", nullptr,
                      ImGuiWindowFlags_NoResize | ImGuiWindowFlags_NoMove |
                      ImGuiWindowFlags_NoCollapse);

        // Top-level tab bar: Timetable vs Elective Analyzer
        static int mainTab = 0;
        if (ImGui::BeginTabBar("MainTabs")) {
            if (ImGui::BeginTabItem("Timetable")) { mainTab = 0; ImGui::EndTabItem(); }
            if (ImGui::BeginTabItem("Elective Compatibility Analyzer")) { mainTab = 1; ImGui::EndTabItem(); }
            ImGui::EndTabBar();
        }
        ImGui::Spacing();

        if (mainTab == 1) {
            // ---- Elective Analyzer panel ----
            ui::renderElectivePanel(bundleStore, "data/elective");
        } else {
        // ---- Timetable panel (original code below) ----

        std::vector<int> semesters;
        for (const auto& b : dataset.batches()) {
            if (b.semester < 0) continue;
            if (std::find(semesters.begin(), semesters.end(), b.semester) == semesters.end())
                semesters.push_back(b.semester);
        }
        std::sort(semesters.begin(), semesters.end());
        if (selectedSemester == -1 && !semesters.empty()) selectedSemester = semesters.front();

        if (ImGui::BeginCombo("Semester", ("Sem " + std::to_string(selectedSemester)).c_str())) {
            for (int s : semesters) {
                bool isSelected = (s == selectedSemester);
                if (ImGui::Selectable(("Sem " + std::to_string(s)).c_str(), isSelected)) {
                    selectedSemester = s;
                    selectedBatch = -1;
                    selectedCourse = -1;
                }
            }
            ImGui::EndCombo();
        }

        if (selectedBatch == -1) {
            for (const auto& b : dataset.batches()) {
                if (b.semester == selectedSemester) { selectedBatch = b.id; break; }
            }
        }

        if (selectedBatch != -1 && ImGui::BeginCombo("Batch", dataset.batch(selectedBatch).label.c_str())) {
            for (const auto& b : dataset.batches()) {
                if (b.semester != selectedSemester) continue;
                bool isSelected = (b.id == selectedBatch);
                if (ImGui::Selectable(b.label.c_str(), isSelected)) {
                    selectedBatch = b.id;
                    selectedCourse = -1;
                }
            }
            ImGui::EndCombo();
        }

        ImGui::Spacing();

        auto collisionPairs = solver::findCollisionPairs(dataset);

        float bottomBarHeight = 90.0f;   // path field row + button row
        float collisionBarHeight = 110.0f;
        ImGui::BeginChild("GridScrollRegion",
                           ImVec2(0, ImGui::GetContentRegionAvail().y - bottomBarHeight - collisionBarHeight), false);

        static core::StaffId viewedStaffId = -1;
        bool openStaffPopup = false;

        if (selectedBatch != -1) {
            auto collisions = solver::findCollisionPairs(dataset);
            ui::renderGridView(dataset, selectedBatch, selectedCourse, collisionPairs);
            ImGui::Spacing();
            ImGui::Separator();
            ImGui::Spacing();

            core::StaffId staffJustClicked = -1;
            ui::renderCourseDetailsTable(dataset, selectedBatch, selectedCourse, staffJustClicked);
            if (staffJustClicked != -1) {
                viewedStaffId = staffJustClicked;
                openStaffPopup = true;
            }
        }

        ImGui::EndChild();

        ImGui::Spacing();
        if (ui::renderCollisionSummaryBar(dataset, collisionPairs, selectedSemester, selectedBatch, selectedCourse)) {
            // selection changed via a collision-bar click — nothing else needed,
            // the dropdowns/grid above will reflect it next frame automatically
        }
        ImGui::Spacing();

        if (openStaffPopup) {
            ImGui::OpenPopup("Staff Timetable");
        }

        static std::string templateDownloadMessage;
        static std::string reloadMessage;

        // --- file picker row ---
        if (ImGui::Button("Choose File...", ImVec2(180, 0))) {
            static const SDL_DialogFileFilter filters[] = {
                {"Excel Files", "xlsx"},
            };
            SDL_ShowOpenFileDialog(onExcelFileChosen, nullptr, window, filters, 1, nullptr, false);
        }
        ImGui::SameLine();
        ImGui::TextUnformatted(excelPath.empty() ? "No file selected" : excelPath.c_str());

        if (ImGui::Button("Reload from Excel", ImVec2(180, 0))) {
            reloadMessage = reloadFromExcel(dataset, excelPath);
            selectedCourse = -1;
            selectedBatch = -1;
        }
        if (!reloadMessage.empty()) {
            ImGui::SameLine();
            ImGui::TextDisabled("(?)");
            if (ImGui::IsItemHovered()) {
                ImGui::SetTooltip("%s", reloadMessage.c_str());
            }
        }

        if (ImGui::Button("Save Timetable", ImVec2(180, 0))) {
            static const SDL_DialogFileFilter filters[] = {{"PDF Files", "pdf"}};
            SDL_ShowSaveFileDialog(onSavePathChosen, nullptr, window, filters, 1, "timetable.pdf");
        }
        if (!saveMessage.empty()) {
            ImGui::SameLine();
            ImGui::TextDisabled("(?)");
            if (ImGui::IsItemHovered()) ImGui::SetTooltip("%s", saveMessage.c_str());
        }

        if (ImGui::Button("Download Template", ImVec2(180, 0))) {
            templateDownloadMessage = downloadTemplate();
        }
        if (!templateDownloadMessage.empty()) {
            ImGui::SameLine();
            ImGui::TextDisabled("(?)");
            if (ImGui::IsItemHovered()) {
                ImGui::SetTooltip("%s", templateDownloadMessage.c_str());
            }
        }
        ImGui::SameLine();

        float buttonWidth = 140.0f;
        ImGui::SetCursorPosX(ImGui::GetCursorPosX() + ImGui::GetContentRegionAvail().x - buttonWidth);
        if (ImGui::Button("Reschedule", ImVec2(buttonWidth, 0))) {
            ImGui::OpenPopup("Confirm Reschedule");
        }

        if (ImGui::BeginPopupModal("Confirm Reschedule", nullptr, ImGuiWindowFlags_AlwaysAutoResize)) {
            ImGui::Text("This will discard the current timetable and generate a new one.");
            ImGui::Text("Are you sure?");
            ImGui::Spacing();
            if (ImGui::Button("Yes, reschedule", ImVec2(140, 0))) {
                // Rebuild same-slot constraints in case approvals changed
                sameSlotConstraints = elective::buildSameSlotConstraints(
                    bundleStore.approvedSameSlotGroups(), dataset);
                auto res = solver::solve(dataset, sameSlotConstraints);
                if (res.success) {
                    auto valResult = validator::validateTimetable(dataset, sameSlotConstraints);
                    std::cout << "[Validator after Reschedule] " << valResult.summary() << "\n";
                } else {
                    std::cout << "[Reschedule FAILED] solver could not place all sections\n";
                }
                selectedCourse = -1;
                ImGui::CloseCurrentPopup();
            }
            ImGui::SameLine();
            if (ImGui::Button("Cancel", ImVec2(100, 0))) {
                ImGui::CloseCurrentPopup();
            }
            ImGui::EndPopup();
        }

        if (viewedStaffId != -1) {
            ImGui::SetNextWindowSize(ImVec2(920, 420), ImGuiCond_Appearing);
        }
        if (viewedStaffId != -1 &&
            ImGui::BeginPopupModal("Staff Timetable", nullptr, ImGuiWindowFlags_NoCollapse)) {
            ImGui::Text("%s", dataset.staff(viewedStaffId).name.c_str());
            ImGui::Separator();
            ui::renderStaffTimetable(dataset, viewedStaffId);
            ImGui::Spacing();
            if (ImGui::Button("Close", ImVec2(100, 0))) {
                viewedStaffId = -1;
                ImGui::CloseCurrentPopup();
            }
            ImGui::EndPopup();
        }

        }  // end else (timetable tab)

        ImGui::End();
        ImGui::PopStyleVar();

        ImGui::Render();
        SDL_SetRenderDrawColor(renderer, 30, 30, 34, 255);
        SDL_RenderClear(renderer);
        ImGui_ImplSDLRenderer3_RenderDrawData(ImGui::GetDrawData(), renderer);
        SDL_RenderPresent(renderer);
    }

    ImGui_ImplSDLRenderer3_Shutdown();
    ImGui_ImplSDL3_Shutdown();
    ImGui::DestroyContext();

    SDL_DestroyRenderer(renderer);
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
}