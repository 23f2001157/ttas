#include "grid_view.h"
#include "imgui.h"
#include <algorithm>
#include <array>
#include <cstring>
#include <string>

namespace ui {

using core::Dataset;
using core::Day;

namespace {

const char* dayLabel(Day d) {
    switch (d) {
        case Day::Mon: return "Mon";
        case Day::Tue: return "Tue";
        case Day::Wed: return "Wed";
        case Day::Thu: return "Thu";
        case Day::Fri: return "Fri";
    }
    return "?";
}

char labRoomLetter(core::LabRoom room) {
    switch (room) {
        case core::LabRoom::Ground: return 'G';
        case core::LabRoom::First:  return 'F';
        case core::LabRoom::Second: return 'S';
        case core::LabRoom::Third:  return 'T';
    }
    return '?';
}

struct CellOccupant {
    core::SectionId sectionId;
    int blockIndex;
    core::CourseId courseId = -1;
    std::string text;
    bool isLab = false;
    std::optional<core::LabRoom> room;
    std::optional<int> classroom;
};

struct DragPayload {
    core::SectionId sectionId;
    int blockIndex;
};

bool selectableCell(const char* id, bool isSelected, ImGuiSelectableFlags flags, const ImVec2& size) {
    ImGui::PushStyleColor(ImGuiCol_Header, ImVec4(0.85f, 0.65f, 0.15f, 0.55f));
    ImGui::PushStyleColor(ImGuiCol_HeaderHovered, ImVec4(0.85f, 0.65f, 0.15f, 0.35f));
    ImGui::PushStyleColor(ImGuiCol_HeaderActive, ImVec4(0.85f, 0.65f, 0.15f, 0.65f));
    bool clicked = ImGui::Selectable(id, isSelected, flags, size);
    ImGui::PopStyleColor(3);
    return clicked;
}

void staffNameCell(const std::string& name, core::StaffId staffId, core::StaffId& outStaffId) {
    ImGui::TextUnformatted(name.c_str());
    if (staffId != -1) {
        ImGui::SameLine();
        ImGui::PushID(staffId);
        ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0, 0, 0, 0));
        ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.85f, 0.65f, 0.15f, 0.35f));
        ImGui::PushStyleColor(ImGuiCol_ButtonActive, ImVec4(0.85f, 0.65f, 0.15f, 0.55f));
        if (ImGui::SmallButton("View")) outStaffId = staffId;
        ImGui::PopStyleColor(3);
        ImGui::PopID();
    }
}

std::string describeEndpoint(const Dataset& dataset, const solver::CollisionEndpoint& e) {
    const core::Section& sec = dataset.section(e.sectionId);
    const core::Course& course = dataset.course(sec.courseId);
    const core::Batch& batch = dataset.batch(sec.batchId);
    std::string label = course.code.empty() ? course.name : course.code;
    if (batch.semester >= 0) {
        label += " (Sem " + std::to_string(batch.semester) + " - " + batch.label + ")";
    } else {
        label += " (" + batch.label + ")";
    }
    return label;
}

core::BatchId navigableHomeBatch(const Dataset& dataset, core::BatchId batchId) {
    const core::Batch& b = dataset.batch(batchId);
    if (!b.contributingBatchIds.empty()) return b.contributingBatchIds.front();
    return batchId;
}

}  // namespace

void renderGridView(Dataset& dataset, core::BatchId batchId, core::CourseId& selectedCourse,
                     const std::vector<solver::CollisionPair>& collisionPairs) {
    std::set<std::pair<core::SectionId, int>> collisions;
    for (const auto& p : collisionPairs) {
        collisions.insert({p.a.sectionId, p.a.blockIndex});
        collisions.insert({p.b.sectionId, p.b.blockIndex});
    }

    static const Day days[] = {Day::Mon, Day::Tue, Day::Wed, Day::Thu, Day::Fri};

    std::array<std::array<std::vector<CellOccupant>, 8>, 5> cells;

    for (const auto& section : dataset.sections()) {
        auto occ = dataset.occupiedBatches(section.batchId);
        if (std::find(occ.begin(), occ.end(), batchId) == occ.end()) continue;

        for (size_t i = 0; i < section.assignedSlots.size(); ++i) {
            if (!section.assignedSlots[i].has_value()) continue;
            const auto& slot = section.assignedSlots[i].value();
            const auto& block = section.requiredBlocks[i];
            const auto& course = dataset.course(section.courseId);

            int dayIdx = static_cast<int>(slot.day);

            CellOccupant occupant;
            occupant.sectionId = section.id;
            occupant.blockIndex = static_cast<int>(i);
            occupant.courseId = course.id;
            occupant.text = course.code.empty() ? course.name : course.code;
            occupant.isLab = block.isLab;
            occupant.room = slot.room;
            occupant.classroom = slot.classroom;

            // A block spans block.lengthInPeriods contiguous periods
            // starting at slot.period — every one of those periods needs
            // its own occupant entry so the block renders as one
            // continuous run, not just a single cell at the start. (This
            // is the same offset loop renderStaffTimetable already does
            // below; it got dropped here during the drag-and-drop
            // refactor, which is why labs stopped spanning correctly.)
            for (int offset = 0; offset < block.lengthInPeriods; ++offset) {
                int period = slot.period + offset;
                if (period < 0 || period > 7) continue;
                cells[dayIdx][period].push_back(occupant);
            }
        }
    }

    auto acceptDrop = [&](int dayIdx, int period) {
        if (const ImGuiPayload* p = ImGui::AcceptDragDropPayload("CELL_BLOCK")) {
            DragPayload payload;
            std::memcpy(&payload, p->Data, sizeof(payload));
            core::Section& sec = dataset.section(payload.sectionId);
            core::Slot newSlot = sec.assignedSlots[payload.blockIndex].value();
            newSlot.day = days[dayIdx];
            newSlot.period = period;
            sec.assignedSlots[payload.blockIndex] = newSlot;
        }
    };

    ImGui::PushStyleVar(ImGuiStyleVar_CellPadding, ImVec2(8, 6));
    if (ImGui::BeginTable("gridview", 6, ImGuiTableFlags_Borders | ImGuiTableFlags_RowBg)) {
        ImGui::TableSetupColumn("Period", ImGuiTableColumnFlags_WidthFixed, 55);
        for (Day d : days) ImGui::TableSetupColumn(dayLabel(d), ImGuiTableColumnFlags_WidthStretch);
        ImGui::TableHeadersRow();

        for (int period = 0; period < 8; ++period) {
            ImGui::TableNextRow();
            ImGui::TableSetColumnIndex(0);
            ImGui::TextDisabled("%d", period + 1);

            for (int dayIdx = 0; dayIdx < 5; ++dayIdx) {
                ImGui::TableSetColumnIndex(dayIdx + 1);
                auto& occupants = cells[dayIdx][period];

                bool cellHasCollision = false;
                for (const auto& occ : occupants) {
                    if (collisions.count({occ.sectionId, occ.blockIndex})) { cellHasCollision = true; break; }
                }
                if (cellHasCollision) {
                    ImGui::TableSetBgColor(ImGuiTableBgTarget_CellBg, IM_COL32(120, 30, 30, 180));
                }

                ImGui::PushID(dayIdx * 8 + period);

                if (occupants.empty()) {
                    // Empty cell: a small invisible drop target so you can
                    // drag something into it.
                    ImGui::InvisibleButton("##empty", ImVec2(-1, ImGui::GetTextLineHeight()));
                    if (ImGui::BeginDragDropTarget()) {
                        acceptDrop(dayIdx, period);
                        ImGui::EndDragDropTarget();
                    }
                } else {
                    for (size_t oi = 0; oi < occupants.size(); ++oi) {
                        const auto& occCell = occupants[oi];
                        ImGui::PushID(static_cast<int>(oi));

                        bool isSelected = (occCell.courseId == selectedCourse);
                        bool hasCollision = collisions.count({occCell.sectionId, occCell.blockIndex}) > 0;

                        std::string label = occCell.text;
                        if (occCell.isLab) {
                            char letter = occCell.room.has_value() ? labRoomLetter(occCell.room.value()) : '?';
                            label += " [Lab-" + std::string(1, letter) + "]";
                        } else if (occCell.classroom.has_value()) {
                            label += " [C" + std::to_string(occCell.classroom.value() + 1) + "]";
                        }

                        ImVec4 color = hasCollision ? ImVec4(1.0f, 0.35f, 0.35f, 1.0f)
                                      : occCell.isLab ? ImVec4(0.4f, 0.8f, 1.0f, 1.0f)
                                      : ImGui::GetStyleColorVec4(ImGuiCol_Text);

                        // Selectable IS the draggable/droppable item — no
                        // separate overlapping widget, which is what was
                        // breaking the drag before.
                        ImGui::PushStyleColor(ImGuiCol_Text, color);
                        ImGui::PushStyleColor(ImGuiCol_Header, ImVec4(0.85f, 0.65f, 0.15f, 0.55f));
                        ImGui::PushStyleColor(ImGuiCol_HeaderHovered, ImVec4(0.85f, 0.65f, 0.15f, 0.35f));
                        ImGui::PushStyleColor(ImGuiCol_HeaderActive, ImVec4(0.85f, 0.65f, 0.15f, 0.65f));
                        if (ImGui::Selectable(label.c_str(), isSelected)) {
                            selectedCourse = isSelected ? -1 : occCell.courseId;
                        }
                        ImGui::PopStyleColor(4);

                        if (hasCollision && ImGui::IsItemHovered()) {
                            ImGui::BeginTooltip();
                            for (const auto& p : collisionPairs) {
                                solver::CollisionEndpoint other;
                                bool matches = false;
                                if (p.a.sectionId == occCell.sectionId && p.a.blockIndex == occCell.blockIndex) {
                                    other = p.b; matches = true;
                                } else if (p.b.sectionId == occCell.sectionId && p.b.blockIndex == occCell.blockIndex) {
                                    other = p.a; matches = true;
                                }
                                if (matches) {
                                    ImGui::Text("Collides with %s (%s)",
                                                describeEndpoint(dataset, other).c_str(), p.reason.c_str());
                                }
                            }
                            ImGui::EndTooltip();
                        }

                        if (ImGui::BeginDragDropSource()) {
                            DragPayload payload{occCell.sectionId, occCell.blockIndex};
                            ImGui::SetDragDropPayload("CELL_BLOCK", &payload, sizeof(payload));
                            ImGui::Text("%s", occCell.text.c_str());
                            ImGui::EndDragDropSource();
                        }
                        if (ImGui::BeginDragDropTarget()) {
                            acceptDrop(dayIdx, period);
                            ImGui::EndDragDropTarget();
                        }

                        ImGui::PopID();
                    }
                }
                ImGui::PopID();
            }
        }
        ImGui::EndTable();
    }
    ImGui::PopStyleVar();
}

bool renderCollisionSummaryBar(const Dataset& dataset, const std::vector<solver::CollisionPair>& pairs,
                                int& selectedSemester, core::BatchId& selectedBatch, core::CourseId& selectedCourse) {
    bool changed = false;
    ImGui::Text("Collisions: %d", static_cast<int>(pairs.size()));

    if (pairs.empty()) {
        ImGui::SameLine();
        ImGui::TextDisabled("(none)");
        return false;
    }

    ImGui::BeginChild("CollisionBar", ImVec2(0, 0), true);
    for (size_t i = 0; i < pairs.size(); ++i) {
        const auto& p = pairs[i];
        std::string line = describeEndpoint(dataset, p.a) + "  <->  " +
                            describeEndpoint(dataset, p.b) + "   [" + p.reason + "]";
        ImGui::PushID(static_cast<int>(i));
        if (ImGui::Selectable(line.c_str())) {
            core::BatchId home = navigableHomeBatch(dataset, dataset.section(p.a.sectionId).batchId);
            selectedSemester = dataset.batch(home).semester;
            selectedBatch = home;
            selectedCourse = dataset.course(dataset.section(p.a.sectionId).courseId).id;
            changed = true;
        }
        ImGui::PopID();
    }
    ImGui::EndChild();
    return changed;
}

void renderCourseDetailsTable(const Dataset& dataset, core::BatchId batchId,
                               core::CourseId& selectedCourse, core::StaffId& staffToView) {
    ImGui::PushStyleVar(ImGuiStyleVar_CellPadding, ImVec2(8, 6));
    if (ImGui::BeginTable("coursedetails", 6,
                           ImGuiTableFlags_Borders | ImGuiTableFlags_RowBg |
                           ImGuiTableFlags_SizingStretchProp)) {
        ImGui::TableSetupColumn("Course Code");
        ImGui::TableSetupColumn("Course Name");
        ImGui::TableSetupColumn("Type");
        ImGui::TableSetupColumn("Contact Hours");
        ImGui::TableSetupColumn("Faculty");
        ImGui::TableSetupColumn("Lab (A)");
        ImGui::TableHeadersRow();

        int rowId = 0;
        for (const auto& section : dataset.sections()) {
            auto occ = dataset.occupiedBatches(section.batchId);
            if (std::find(occ.begin(), occ.end(), batchId) == occ.end()) continue;

            const auto& course = dataset.course(section.courseId);

            auto renderRow = [&](const char* type, int hours) {
                ImGui::PushID(rowId++);
                ImGui::TableNextRow();
                ImGui::TableSetColumnIndex(0);
                bool isSelected = (course.id == selectedCourse);
                ImGui::SetNextItemAllowOverlap();
                if (selectableCell("##row", isSelected, ImGuiSelectableFlags_SpanAllColumns, ImVec2(0, 0))) {
                    selectedCourse = isSelected ? -1 : course.id;
                }
                ImGui::SameLine(0, 0);
                ImGui::Text("%s", course.code.c_str());
                ImGui::TableSetColumnIndex(1); ImGui::Text("%s", course.name.c_str());
                ImGui::TableSetColumnIndex(2); ImGui::Text("%s", type);
                ImGui::TableSetColumnIndex(3); ImGui::Text("%d", hours);

                bool isPractical = (std::string(type) == "Practical");
                core::StaffId facultyForRow = isPractical ? section.labFacultyId : section.staffId;
                std::string facultyName = (facultyForRow != -1) ? dataset.staff(facultyForRow).name : "-";

                ImGui::TableSetColumnIndex(4);
                staffNameCell(facultyName, facultyForRow, staffToView);
                ImGui::TableSetColumnIndex(5);
                if (section.labAssistantId != -1 && isPractical) {
                    staffNameCell(dataset.staff(section.labAssistantId).name, section.labAssistantId, staffToView);
                } else {
                    ImGui::Text("-");
                }
                ImGui::PopID();
            };

            if (course.theoryHours > 0) renderRow("Theory", course.theoryHours);
            if (course.labHours > 0) renderRow("Practical", course.labHours);
        }
        ImGui::EndTable();
    }
    ImGui::PopStyleVar();
}

void renderStaffTimetable(const Dataset& dataset, core::StaffId staffId) {
    static const Day days[] = {Day::Mon, Day::Tue, Day::Wed, Day::Thu, Day::Fri};

    std::array<std::array<CellOccupant, 8>, 5> cells;
    std::array<std::array<bool, 8>, 5> isAssistantCell{};
    std::array<std::array<bool, 8>, 5> hasEntry{};

    for (const auto& section : dataset.sections()) {
        bool isTheoryFaculty = (section.staffId == staffId);
        bool isLabFaculty = (section.labFacultyId == staffId);
        bool isLabAssistant = (section.labAssistantId == staffId);
        if (!isTheoryFaculty && !isLabFaculty && !isLabAssistant) continue;

        const auto& course = dataset.course(section.courseId);
        const auto& batch = dataset.batch(section.batchId);

        for (size_t i = 0; i < section.assignedSlots.size(); ++i) {
            if (!section.assignedSlots[i].has_value()) continue;
            const auto& block = section.requiredBlocks[i];

            bool countsHere = (!block.isLab && isTheoryFaculty) ||
                              (block.isLab && (isLabFaculty || isLabAssistant));
            if (!countsHere) continue;

            const auto& slot = section.assignedSlots[i].value();
            int dayIdx = static_cast<int>(slot.day);
            std::string label = (course.code.empty() ? course.name : course.code);
            if (batch.semester >= 0) {
                label += " (Sem " + std::to_string(batch.semester) + " - " + batch.label + ")";
            } else {
                label += " (" + batch.label + ")";
            }
            bool asAssistant = block.isLab && isLabAssistant && !isLabFaculty;

            for (int offset = 0; offset < block.lengthInPeriods; ++offset) {
                int period = slot.period + offset;
                if (period < 0 || period > 7) continue;
                cells[dayIdx][period].text = label;
                cells[dayIdx][period].isLab = block.isLab;
                cells[dayIdx][period].room = slot.room;
                cells[dayIdx][period].classroom = slot.classroom;
                isAssistantCell[dayIdx][period] = asAssistant;
                hasEntry[dayIdx][period] = true;
            }
        }
    }

    ImGui::PushStyleVar(ImGuiStyleVar_CellPadding, ImVec2(8, 6));
    if (ImGui::BeginTable("staffgridview", 6, ImGuiTableFlags_Borders | ImGuiTableFlags_RowBg)) {
        ImGui::TableSetupColumn("Period", ImGuiTableColumnFlags_WidthFixed, 55);
        for (Day d : days) ImGui::TableSetupColumn(dayLabel(d), ImGuiTableColumnFlags_WidthStretch);
        ImGui::TableHeadersRow();

        for (int period = 0; period < 8; ++period) {
            ImGui::TableNextRow();
            ImGui::TableSetColumnIndex(0);
            ImGui::TextDisabled("%d", period + 1);

            for (int dayIdx = 0; dayIdx < 5; ++dayIdx) {
                ImGui::TableSetColumnIndex(dayIdx + 1);
                if (!hasEntry[dayIdx][period]) continue;
                const auto& cell = cells[dayIdx][period];

                std::string suffix = isAssistantCell[dayIdx][period] ? " [Asst]" : "";
                if (cell.isLab) {
                    char letter = cell.room.has_value() ? labRoomLetter(cell.room.value()) : '?';
                    std::string full = cell.text + " [Lab-" + std::string(1, letter) + "]" + suffix;
                    ImGui::PushStyleColor(ImGuiCol_Text, ImVec4(0.4f, 0.8f, 1.0f, 1.0f));
                    ImGui::TextWrapped("%s", full.c_str());
                    ImGui::PopStyleColor();
                } else {
                    std::string label = cell.text;
                    if (cell.classroom.has_value()) label += " [C" + std::to_string(cell.classroom.value() + 1) + "]";
                    label += suffix;
                    ImGui::TextWrapped("%s", label.c_str());
                }
            }
        }
        ImGui::EndTable();
    }
    ImGui::PopStyleVar();
}

}  // namespace ui