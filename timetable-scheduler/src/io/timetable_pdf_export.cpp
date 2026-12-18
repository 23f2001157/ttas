#include "timetable_pdf_export.h"
#include "pdf_writer.h"
#include <algorithm>
#include <array>
#include <map>
#include <set>

namespace io {

namespace {

constexpr double kPageW = 792, kPageH = 612, kMargin = 30;

const char* kPeriodTimes[8] = {
    "08:30-09:20 AM", "09:25-10:15 AM", "10:30-11:20 AM", "11:25-12:15 PM",
    "01:10-02:00 PM",  "02:05-02:55 PM", "03:00-03:50 PM", "03:55-04:45 PM",
};

const char* kDayNames[5] = {"MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"};

char labRoomLetterFor(core::LabRoom room) {
    switch (room) {
        case core::LabRoom::Ground: return 'G';
        case core::LabRoom::First:  return 'F';
        case core::LabRoom::Second: return 'S';
        case core::LabRoom::Third:  return 'T';
    }
    return '?';
}

std::string labRoomNameFor(core::LabRoom room) {
    switch (room) {
        case core::LabRoom::Ground: return "Ground Lab";
        case core::LabRoom::First:  return "First Lab";
        case core::LabRoom::Second: return "Second Lab";
        case core::LabRoom::Third:  return "Third Lab";
    }
    return "Lab";
}

const core::Batch* findBatch(const core::Dataset& dataset, core::BatchId id) {
    for (const auto& b : dataset.batches()) {
        if (b.id == id) return &b;
    }
    return nullptr;
}

std::string formatBatchShortLabel(const core::Dataset& dataset, core::BatchId batchId) {
    const auto* bPtr = findBatch(dataset, batchId);
    if (!bPtr) return "Elec";
    const auto& batch = *bPtr;

    if (batch.semester >= 0 && batch.contributingBatchIds.empty()) {
        return "S" + std::to_string(batch.semester) + "-" + batch.label;
    }
    if (!batch.contributingBatchIds.empty()) {
        std::set<int> semesters;
        std::string batchLetters;
        for (core::BatchId cid : batch.contributingBatchIds) {
            const auto* cb = findBatch(dataset, cid);
            if (!cb) continue;
            if (cb->semester >= 0) semesters.insert(cb->semester);
            if (!cb->label.empty() && batchLetters.find(cb->label) == std::string::npos) {
                batchLetters += cb->label;
            }
        }
        if (semesters.size() == 1) {
            int sem = *semesters.begin();
            if (batchLetters.size() <= 4) {
                return "S" + std::to_string(sem) + "-" + batchLetters;
            }
            return "S" + std::to_string(sem) + "-Elec";
        }
        if (semesters.size() > 1) {
            std::string sList;
            for (int s : semesters) {
                if (!sList.empty()) sList += "/";
                sList += std::to_string(s);
            }
            return "S" + sList + "-Elec";
        }
        return "Elec";
    }
    if (batch.label.size() <= 8) return batch.label;
    return "Elec";
}

std::string formatBatchFullLabel(const core::Dataset& dataset, core::BatchId batchId) {
    const auto* bPtr = findBatch(dataset, batchId);
    if (!bPtr) return "Elective";
    const auto& batch = *bPtr;

    if (batch.semester >= 0 && batch.contributingBatchIds.empty()) {
        return "Semester " + std::to_string(batch.semester) + " - Batch " + batch.label;
    }
    if (!batch.contributingBatchIds.empty()) {
        std::set<int> semesters;
        for (core::BatchId cid : batch.contributingBatchIds) {
            const auto* cb = findBatch(dataset, cid);
            if (cb && cb->semester >= 0) semesters.insert(cb->semester);
        }
        std::vector<std::string> labels;
        for (core::BatchId cid : batch.contributingBatchIds) {
            const auto* cb = findBatch(dataset, cid);
            if (!cb) continue;
            if (semesters.size() == 1) {
                labels.push_back(cb->label);
            } else {
                labels.push_back((cb->semester >= 0 ? "S" + std::to_string(cb->semester) + "-" : "") + cb->label);
            }
        }
        std::string joined;
        for (size_t i = 0; i < labels.size(); ++i) {
            if (i > 0) joined += ", ";
            joined += labels[i];
        }
        if (semesters.size() == 1) {
            return "Sem " + std::to_string(*semesters.begin()) + " (" + joined + ") [Elective]";
        }
        return "Cross-Sem (" + joined + ") [Elective]";
    }
    return batch.label;
}

struct GridGeometry {
    double x0, top, labelColW, lunchColW, periodColW, headerRowH, dayRowH;

    double colX(int period) const {
        double x = x0 + labelColW;
        int firstHalf = std::min(period, 4);
        x += firstHalf * periodColW;
        if (period >= 4) x += lunchColW + (period - 4) * periodColW;
        return x;
    }
    double lunchX() const { return colX(4) - lunchColW; }
};

void drawHeader(PdfWriter& pdf, const GridGeometry& g) {
    pdf.setFontSize(7);
    pdf.drawRect(g.x0, g.top, g.labelColW, g.headerRowH * 2);
    pdf.drawTextCentered(g.x0 + g.labelColW / 2, g.top + 12, "HOURS");

    for (int p = 0; p < 8; ++p) {
        pdf.drawRect(g.colX(p), g.top, g.periodColW, g.headerRowH);
        pdf.drawTextCentered(g.colX(p) + g.periodColW / 2, g.top + 12, std::to_string(p + 1));
        pdf.drawRect(g.colX(p), g.top + g.headerRowH, g.periodColW, g.headerRowH);
        pdf.setFontSize(5.5);
        pdf.drawTextCentered(g.colX(p) + g.periodColW / 2, g.top + g.headerRowH + 11, kPeriodTimes[p]);
        pdf.setFontSize(7);
    }
    pdf.drawRect(g.lunchX(), g.top, g.lunchColW, g.headerRowH * 2);
    pdf.drawTextCentered(g.lunchX() + g.lunchColW / 2, g.top + 22, "LUNCH");
}

// Draws one day's row of cellText[0..7], merging consecutive identical
// labels WITHIN each lunch-half only — a merge must never cross the
// period-3/period-4 boundary, since that's a real physical gap
// (the lunch column) not just an index gap.
void drawDayRow(PdfWriter& pdf, const GridGeometry& g, double rowTop, const std::string& dayName,
                const std::array<std::string, 8>& cellText) {
    pdf.drawRect(g.x0, rowTop, g.labelColW, g.dayRowH);
    pdf.setFontSize(7);
    pdf.drawTextCentered(g.x0 + g.labelColW / 2, rowTop + g.dayRowH / 2 + 3, dayName);
    pdf.drawRect(g.lunchX(), rowTop, g.lunchColW, g.dayRowH);

    for (int half = 0; half < 2; ++half) {
        int start = half * 4;
        int end = start + 4;  // exclusive
        int p = start;
        while (p < end) {
            int span = 1;
            while (p + span < end && cellText[p + span] == cellText[p]) ++span;
            double cx = g.colX(p);
            double cw = g.periodColW * span;
            pdf.drawRect(cx, rowTop, cw, g.dayRowH);
            if (!cellText[p].empty()) {
                const std::string& txt = cellText[p];
                size_t nl = txt.find('\n');
                if (nl != std::string::npos) {
                    std::string line1 = txt.substr(0, nl);
                    std::string line2 = txt.substr(nl + 1);

                    double f1 = 6.5;
                    if (line1.size() * f1 * 0.5 > cw - 4.0) {
                        f1 = std::max(4.5, (cw - 4.0) / (line1.size() * 0.5));
                    }
                    double f2 = 6.0;
                    if (line2.size() * f2 * 0.5 > cw - 4.0) {
                        f2 = std::max(4.5, (cw - 4.0) / (line2.size() * 0.5));
                    }

                    pdf.setFontSize(f1);
                    pdf.drawTextCentered(cx + cw / 2, rowTop + g.dayRowH / 2 - 3, line1);
                    pdf.setFontSize(f2);
                    pdf.drawTextCentered(cx + cw / 2, rowTop + g.dayRowH / 2 + 8, line2);
                } else {
                    double f = 6.5;
                    if (txt.size() * f * 0.5 > cw - 4.0) {
                        f = std::max(4.5, (cw - 4.0) / (txt.size() * 0.5));
                    }
                    pdf.setFontSize(f);
                    pdf.drawTextCentered(cx + cw / 2, rowTop + g.dayRowH / 2 + 2, txt);
                }
            }
            p += span;
        }
    }
}

void drawCourseList(PdfWriter& pdf, const core::Dataset& dataset, double listTop,
                     const std::vector<const core::Section*>& sections,
                     const std::map<core::SectionId, int>& sectionSuffix) {
    pdf.setBold(true);
    pdf.setFontSize(8);
    double codeX = kMargin, nameX = kMargin + 70, typeX = kMargin + 260, hoursX = kMargin + 320,
           facX = kMargin + 370, labAX = kMargin + 550;
    pdf.drawText(codeX, listTop, "CODE");
    pdf.drawText(nameX, listTop, "COURSE TITLE");
    pdf.drawText(typeX, listTop, "TYPE");
    pdf.drawText(hoursX, listTop, "HRS");
    pdf.drawText(facX, listTop, "FACULTY");
    pdf.drawText(labAX, listTop, "LAB (A)");
    pdf.setBold(false);
    pdf.setFontSize(7.5);

    double rowY = listTop + 14;
    for (const auto* sectionPtr : sections) {
        const auto& section = *sectionPtr;
        const auto& course = dataset.course(section.courseId);

        int suffix = 0;
        auto it = sectionSuffix.find(section.id);
        if (it != sectionSuffix.end()) suffix = it->second;

        std::string displayCode = course.code;
        std::string displayName = course.name;
        if (suffix > 0) {
            if (!displayCode.empty()) displayCode += "-" + std::to_string(suffix);
            displayName += "-" + std::to_string(suffix);
        }

        auto emitRow = [&](const char* type, int hours, core::StaffId facultyId, core::StaffId assistantId) {
            std::string faculty = (facultyId != -1) ? dataset.staff(facultyId).name : "-";
            std::string assistant = (assistantId != -1) ? dataset.staff(assistantId).name : "-";
            pdf.drawText(codeX, rowY, displayCode);
            pdf.drawText(nameX, rowY, displayName);
            pdf.drawText(typeX, rowY, type);
            pdf.drawText(hoursX, rowY, std::to_string(hours));
            pdf.drawText(facX, rowY, faculty);
            pdf.drawText(labAX, rowY, assistant);
            rowY += 12;
        };

        if (course.theoryHours > 0) emitRow("Theory", course.theoryHours, section.staffId, -1);
        if (course.labHours > 0) emitRow("Practical", course.labHours, section.labFacultyId, section.labAssistantId);
    }
}

void drawBatchPage(PdfWriter& pdf, const core::Dataset& dataset, const core::Batch& batch) {
    pdf.newPage();

    pdf.setBold(true);
    pdf.setFontSize(12);
    pdf.drawTextCentered(kPageW / 2, kMargin, "DEPARTMENT OF COMPUTER SCIENCE AND ENGINEERING");
    pdf.setFontSize(9);
    pdf.drawTextCentered(kPageW / 2, kMargin + 16, "COLLEGE OF ENGINEERING, GUINDY - ANNA UNIVERSITY, CHENNAI");
    pdf.drawTextCentered(kPageW / 2, kMargin + 30,
        std::string("SEMESTER ") + std::to_string(batch.semester) + " B.E. (CSE) - BATCH " + batch.label);
    pdf.setBold(false);

    GridGeometry g;
    g.x0 = kMargin;
    g.top = kMargin + 55;
    g.labelColW = 70;
    g.lunchColW = 40;
    double tableW = kPageW - 2 * kMargin;
    g.periodColW = (tableW - g.labelColW - g.lunchColW) / 8.0;
    g.headerRowH = 18;
    g.dayRowH = 32;

    drawHeader(pdf, g);

    // Collect all sections that occupy this batch
    std::vector<const core::Section*> allSections;
    for (const auto& section : dataset.sections()) {
        auto occ = dataset.occupiedBatches(section.batchId);
        if (std::find(occ.begin(), occ.end(), batch.id) != occ.end()) {
            allSections.push_back(&section);
        }
    }

    // Identify courses with multiple offerings/sections in this batch to number them (e.g. DevOps-1, DevOps-2)
    std::map<std::string, int> courseSectionCount;
    for (const auto* sPtr : allSections) {
        const auto& c = dataset.course(sPtr->courseId);
        std::string codeKey = c.code.empty() ? c.name : c.code;
        courseSectionCount[codeKey]++;
    }

    std::map<std::string, int> courseAssignedIndex;
    std::map<core::SectionId, int> sectionSuffix;
    for (const auto* sPtr : allSections) {
        const auto& c = dataset.course(sPtr->courseId);
        std::string codeKey = c.code.empty() ? c.name : c.code;
        if (courseSectionCount[codeKey] > 1) {
            sectionSuffix[sPtr->id] = ++courseAssignedIndex[codeKey];
        }
    }

    double rowTop = g.top + g.headerRowH * 2;

    for (int day = 0; day < 5; ++day) {
        std::array<std::string, 8> cellText;

        for (const auto* sectionPtr : allSections) {
            const auto& section = *sectionPtr;
            for (size_t i = 0; i < section.assignedSlots.size(); ++i) {
                if (!section.assignedSlots[i].has_value()) continue;
                const auto& slot = section.assignedSlots[i].value();
                if (static_cast<int>(slot.day) != day) continue;
                const auto& block = section.requiredBlocks[i];
                const auto& course = dataset.course(section.courseId);
                std::string label = course.code.empty() ? course.name : course.code;
                auto it = sectionSuffix.find(section.id);
                if (it != sectionSuffix.end() && it->second > 0) {
                    label += "-" + std::to_string(it->second);
                }
                if (block.isLab) {
                    char letter = slot.room.has_value() ? labRoomLetterFor(slot.room.value()) : '?';
                    label += " L-" + std::string(1, letter);
                }
                for (int off = 0; off < block.lengthInPeriods; ++off) {
                    int p = slot.period + off;
                    if (p >= 0 && p < 8) {
                        if (!cellText[p].empty()) cellText[p] += " / ";
                        cellText[p] += label;
                    }
                }
            }
        }

        drawDayRow(pdf, g, rowTop, kDayNames[day], cellText);
        rowTop += g.dayRowH;
    }

    drawCourseList(pdf, dataset, rowTop + 25, allSections, sectionSuffix);
}

struct StaffCourseEntry {
    std::string code;
    std::string name;
    std::string type;
    int hours = 0;
    std::string batch;
    std::string role;
    std::string room;
};

void drawStaffCourseList(PdfWriter& pdf, double listTop,
                         const std::vector<StaffCourseEntry>& entries) {
    if (entries.empty()) return;

    pdf.setBold(true);
    pdf.setFontSize(8);
    double codeX = kMargin, nameX = kMargin + 65, typeX = kMargin + 245, hoursX = kMargin + 305,
           batchX = kMargin + 340, roleX = kMargin + 515, roomX = kMargin + 615;
    pdf.drawText(codeX, listTop, "CODE");
    pdf.drawText(nameX, listTop, "COURSE TITLE");
    pdf.drawText(typeX, listTop, "TYPE");
    pdf.drawText(hoursX, listTop, "HRS");
    pdf.drawText(batchX, listTop, "BATCH");
    pdf.drawText(roleX, listTop, "ROLE");
    pdf.drawText(roomX, listTop, "LAB (ROOM)");
    pdf.setBold(false);
    pdf.setFontSize(7.5);

    double rowY = listTop + 14;
    for (const auto& item : entries) {
        pdf.drawText(codeX, rowY, item.code);
        pdf.drawText(nameX, rowY, item.name);
        pdf.drawText(typeX, rowY, item.type);
        pdf.drawText(hoursX, rowY, std::to_string(item.hours));
        pdf.drawText(batchX, rowY, item.batch);
        pdf.drawText(roleX, rowY, item.role);
        pdf.drawText(roomX, rowY, item.room);
        rowY += 12;
    }
}

void drawStaffPage(PdfWriter& pdf, const core::Dataset& dataset, const core::Staff& staff) {
    // 1. Collect all sections relevant to this staff member
    std::vector<const core::Section*> staffSections;
    for (const auto& section : dataset.sections()) {
        bool isTheoryFaculty = (section.staffId == staff.id);
        bool isLabFaculty = (section.labFacultyId == staff.id);
        bool isLabAssistant = (section.labAssistantId == staff.id);
        if (isTheoryFaculty || isLabFaculty || isLabAssistant) {
            staffSections.push_back(&section);
        }
    }

    // Number sections if staff member teaches multiple sections of the same course
    std::map<std::string, int> staffCourseCount;
    for (const auto* sPtr : staffSections) {
        const auto& c = dataset.course(sPtr->courseId);
        std::string codeKey = c.code.empty() ? c.name : c.code;
        staffCourseCount[codeKey]++;
    }

    std::map<std::string, int> staffCourseIndex;
    std::map<core::SectionId, int> sectionSuffix;
    for (const auto* sPtr : staffSections) {
        const auto& c = dataset.course(sPtr->courseId);
        std::string codeKey = c.code.empty() ? c.name : c.code;
        if (staffCourseCount[codeKey] > 1) {
            sectionSuffix[sPtr->id] = ++staffCourseIndex[codeKey];
        }
    }

    struct Entry {
        core::Day day;
        int period;
        int length;
        bool isLab;
        std::string label;
    };
    std::vector<Entry> entries;

    for (const auto* sectionPtr : staffSections) {
        const auto& section = *sectionPtr;
        bool isTheoryFaculty = (section.staffId == staff.id);
        bool isLabFaculty = (section.labFacultyId == staff.id);
        bool isLabAssistant = (section.labAssistantId == staff.id);

        const auto& course = dataset.course(section.courseId);
        int suffix = 0;
        auto itSuf = sectionSuffix.find(section.id);
        if (itSuf != sectionSuffix.end()) suffix = itSuf->second;

        std::string displayCode = course.code.empty() ? course.name : course.code;
        if (suffix > 0) displayCode += "-" + std::to_string(suffix);

        std::string shortBatch = formatBatchShortLabel(dataset, section.batchId);

        for (size_t i = 0; i < section.assignedSlots.size(); ++i) {
            if (!section.assignedSlots[i].has_value()) continue;
            const auto& block = section.requiredBlocks[i];
            bool countsHere = (!block.isLab && isTheoryFaculty) || (block.isLab && (isLabFaculty || isLabAssistant));
            if (!countsHere) continue;

            const auto& slot = section.assignedSlots[i].value();
            std::string line1 = displayCode;
            if (block.isLab) {
                if (isLabAssistant && !isLabFaculty) {
                    line1 += " [Asst]";
                } else if (slot.room.has_value()) {
                    line1 += " L-" + std::string(1, labRoomLetterFor(slot.room.value()));
                } else {
                    line1 += " Lab";
                }
            }
            std::string line2 = "(" + shortBatch + ")";
            std::string cellLabel = line1 + "\n" + line2;

            entries.push_back({slot.day, slot.period, block.lengthInPeriods, block.isLab, cellLabel});
        }
    }

    if (entries.empty()) return;  // this person has nothing scheduled — skip their page

    // 2. Build course list entries for the legend table below
    std::vector<StaffCourseEntry> courseListEntries;
    for (const auto* sectionPtr : staffSections) {
        const auto& section = *sectionPtr;
        bool isTheoryFaculty = (section.staffId == staff.id);
        bool isLabFaculty = (section.labFacultyId == staff.id);
        bool isLabAssistant = (section.labAssistantId == staff.id);

        const auto& course = dataset.course(section.courseId);
        int suffix = 0;
        auto itSuf = sectionSuffix.find(section.id);
        if (itSuf != sectionSuffix.end()) suffix = itSuf->second;

        std::string displayCode = course.code.empty() ? course.name : course.code;
        if (suffix > 0) displayCode += "-" + std::to_string(suffix);
        std::string fullBatch = formatBatchFullLabel(dataset, section.batchId);

        // Theory row
        if (isTheoryFaculty && course.theoryHours > 0) {
            courseListEntries.push_back({
                displayCode,
                course.name,
                "Theory",
                course.theoryHours,
                fullBatch,
                "Theory Faculty",
                "-"
            });
        }

        // Practical row
        if (course.labHours > 0 && (isLabFaculty || isLabAssistant)) {
            std::string labRoom = "-";
            for (size_t i = 0; i < section.assignedSlots.size(); ++i) {
                if (section.assignedSlots[i].has_value() && section.requiredBlocks[i].isLab) {
                    const auto& sl = section.assignedSlots[i].value();
                    if (sl.room.has_value()) {
                        labRoom = labRoomNameFor(sl.room.value()) + " (" + std::string(1, labRoomLetterFor(sl.room.value())) + ")";
                        break;
                    }
                }
            }

            if (isLabFaculty) {
                courseListEntries.push_back({
                    displayCode,
                    course.name,
                    "Practical",
                    course.labHours,
                    fullBatch,
                    "Lab In-Charge",
                    labRoom
                });
            }
            if (isLabAssistant && !isLabFaculty) {
                courseListEntries.push_back({
                    displayCode,
                    course.name,
                    "Practical",
                    course.labHours,
                    fullBatch,
                    "Lab Assistant",
                    labRoom
                });
            }
        }
    }

    pdf.newPage();
    pdf.setBold(true);
    pdf.setFontSize(12);
    pdf.drawTextCentered(kPageW / 2, kMargin, "DEPARTMENT OF COMPUTER SCIENCE AND ENGINEERING");
    pdf.setFontSize(9);
    pdf.drawTextCentered(kPageW / 2, kMargin + 16, "STAFF TIMETABLE");
    pdf.drawTextCentered(kPageW / 2, kMargin + 30, staff.name);
    pdf.setBold(false);

    GridGeometry g;
    g.x0 = kMargin;
    g.top = kMargin + 55;
    g.labelColW = 70;
    g.lunchColW = 40;
    double tableW = kPageW - 2 * kMargin;
    g.periodColW = (tableW - g.labelColW - g.lunchColW) / 8.0;
    g.headerRowH = 18;
    g.dayRowH = 32;

    drawHeader(pdf, g);

    double rowTop = g.top + g.headerRowH * 2;
    for (int day = 0; day < 5; ++day) {
        std::array<std::string, 8> cellText;
        for (const auto& e : entries) {
            if (static_cast<int>(e.day) != day) continue;
            for (int off = 0; off < e.length; ++off) {
                int p = e.period + off;
                if (p >= 0 && p < 8) {
                    if (!cellText[p].empty()) cellText[p] += " / ";
                    cellText[p] += e.label;
                }
            }
        }
        drawDayRow(pdf, g, rowTop, kDayNames[day], cellText);
        rowTop += g.dayRowH;
    }

    drawStaffCourseList(pdf, rowTop + 25, courseListEntries);
}

}  // namespace

bool exportTimetablePdf(const core::Dataset& dataset, const std::string& path) {
    PdfWriter pdf(kPageW, kPageH);

    for (const auto& batch : dataset.batches()) {
        if (batch.semester < 0) continue;
        if (!batch.contributingBatchIds.empty()) continue;
        drawBatchPage(pdf, dataset, batch);
    }

    for (const auto& staff : dataset.staffList()) {
        drawStaffPage(pdf, dataset, staff);
    }

    return pdf.save(path);
}

}  // namespace io