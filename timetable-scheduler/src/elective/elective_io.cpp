#include "elective_io.h"
#include <algorithm>
#include <cctype>
#include <fstream>
#include <iostream>
#include <set>
#include <sstream>
#include "../core/section.h"
#include "../io/json_string.h"
#include "../core/slot.h"

namespace elective {

namespace {

std::string toLowerStr(std::string s) {
    for (char& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return s;
}

std::string trimStr(const std::string& s) {
    size_t start = s.find_first_not_of(" \t\r\n");
    if (start == std::string::npos) return "";
    size_t end = s.find_last_not_of(" \t\r\n");
    return s.substr(start, end - start + 1);
}

bool matchesCourseIdentifier(const core::Course& course, const std::string& candidate) {
    std::string target = toLowerStr(trimStr(candidate));
    if (target.empty()) return false;
    std::string cName = toLowerStr(trimStr(course.name));
    std::string cCode = toLowerStr(trimStr(course.code));
    if (cName == target || cCode == target) return true;
    if (!cCode.empty() && !cName.empty() && (cCode + " - " + cName) == target) return true;
    size_t dashPos = target.find(" - ");
    if (dashPos != std::string::npos) {
        std::string prefix = trimStr(target.substr(0, dashPos));
        std::string rest = trimStr(target.substr(dashPos + 3));
        if ((!cCode.empty() && prefix == cCode) && (cName.empty() || rest == cName)) return true;
        if (!cName.empty() && rest == cName && prefix == cCode) return true;
    }
    return false;
}

std::set<int> collectSectionSemesters(const core::Dataset& dataset, const core::Section& sec) {
    std::set<int> sems;
    const auto& batch = dataset.batch(sec.batchId);
    if (batch.semester >= 0) {
        sems.insert(batch.semester);
    }
    for (auto cid : batch.contributingBatchIds) {
        const auto& cb = dataset.batch(cid);
        if (cb.semester >= 0) {
            sems.insert(cb.semester);
        }
    }
    return sems;
}

std::string extractBracketDescriptor(const std::string& raw) {
    size_t bPos = raw.find('[');
    if (bPos == std::string::npos) return "";
    std::string desc = raw.substr(bPos + 1);
    if (!desc.empty() && desc.back() == ']') desc.pop_back();
    return toLowerStr(trimStr(desc));
}

}  // namespace

std::optional<size_t> findCorrespondingBlockIndex(
    const core::Section& src,
    size_t srcBlockIndex,
    const core::Section& dst) {
    if (srcBlockIndex >= src.requiredBlocks.size()) return std::nullopt;
    const auto& target = src.requiredBlocks[srcBlockIndex];
    size_t occurrence = 0;
    for (size_t i = 0; i < srcBlockIndex; ++i) {
        if (src.requiredBlocks[i].isLab == target.isLab &&
            src.requiredBlocks[i].lengthInPeriods == target.lengthInPeriods) {
            ++occurrence;
        }
    }
    size_t dstOcc = 0;
    for (size_t j = 0; j < dst.requiredBlocks.size(); ++j) {
        if (dst.requiredBlocks[j].isLab == target.isLab &&
            dst.requiredBlocks[j].lengthInPeriods == target.lengthInPeriods) {
            if (dstOcc == occurrence) return j;
            ++dstOcc;
        }
    }
    return std::nullopt;
}

std::vector<SameSlotConstraint> buildSameSlotConstraints(
    const std::vector<std::vector<std::string>>& approvedGroups,
    const core::Dataset& dataset) {

    std::vector<SameSlotConstraint> result;

    for (const auto& group : approvedGroups) {
        SameSlotConstraint constraint;

        // Build human-readable description
        for (size_t i = 0; i < group.size(); ++i) {
            if (i > 0) constraint.bundleDescription += " + ";
            constraint.bundleDescription += group[i];
        }

        std::set<int> matchedStaffIds;
        std::set<int> matchedSectionIds;
        std::set<int> matchedCourseIdsWithoutDesc;

        // Find best matching section for each course entry in this group
        for (const auto& rawCourseName : group) {
            if (rawCourseName.find("Course Datasheet") != std::string::npos) continue;

            std::string baseName = rawCourseName;
            std::string descriptor = "";
            size_t bPos = baseName.find('[');
            if (bPos != std::string::npos) {
                descriptor = baseName.substr(bPos + 1);
                if (!descriptor.empty() && descriptor.back() == ']') descriptor.pop_back();
                baseName = trimStr(baseName.substr(0, bPos));
            }

            std::string lowerRaw = toLowerStr(trimStr(rawCourseName));
            std::string lowerDesc = toLowerStr(trimStr(descriptor));

            int bestSecId = -1;
            int bestScore = -1;
            for (const auto& section : dataset.sections()) {
                const auto& course = dataset.course(section.courseId);

                // If this section is already matched in this constraint, skip
                if (matchedSectionIds.count(section.id)) continue;

                std::string secElectiveDesc = !section.electiveSectionName.empty()
                                                  ? extractBracketDescriptor(section.electiveSectionName)
                                                  : "";
                bool courseMatch = matchesCourseIdentifier(course, baseName) ||
                                   matchesCourseIdentifier(course, rawCourseName);
                bool exactSectionMatch =
                    !section.electiveSectionName.empty() &&
                    (toLowerStr(trimStr(section.electiveSectionName)) == lowerRaw ||
                     (courseMatch && !lowerDesc.empty() && secElectiveDesc == lowerDesc));

                if (!exactSectionMatch && !courseMatch) {
                    continue;
                }

                // If course was specified without descriptor and already matched, skip duplicate
                if (descriptor.empty() && matchedCourseIdsWithoutDesc.count(course.id)) continue;

                // If faculty would clash with an already matched section, skip
                if (section.staffId >= 0 && matchedStaffIds.count(section.staffId)) continue;
                if (section.labFacultyId >= 0 && matchedStaffIds.count(section.labFacultyId)) continue;
                if (section.labAssistantId >= 0 && matchedStaffIds.count(section.labAssistantId)) continue;

                int score = 0;
                if (exactSectionMatch) {
                    score = 10;
                } else if (!lowerDesc.empty()) {
                    bool staffMatches = false;
                    if (section.staffId >= 0) {
                        std::string staffName = toLowerStr(dataset.staff(section.staffId).name);
                        if (!staffName.empty() && lowerDesc.find(staffName) != std::string::npos) {
                            staffMatches = true;
                        }
                    }
                    if (section.labFacultyId >= 0) {
                        std::string labFacultyName = toLowerStr(dataset.staff(section.labFacultyId).name);
                        if (!labFacultyName.empty() && lowerDesc.find(labFacultyName) != std::string::npos) {
                            staffMatches = true;
                        }
                    }
                    if (section.labAssistantId >= 0) {
                        std::string labAsstName = toLowerStr(dataset.staff(section.labAssistantId).name);
                        if (!labAsstName.empty() && lowerDesc.find(labAsstName) != std::string::npos) {
                            staffMatches = true;
                        }
                    }

                    std::set<int> secSems = collectSectionSemesters(dataset, section);
                    bool semMatches = false;
                    for (int sVal : secSems) {
                        std::string semStr = std::to_string(sVal);
                        if (lowerDesc.find("sem " + semStr) != std::string::npos ||
                            lowerDesc.find("sem" + semStr) != std::string::npos ||
                            lowerDesc.find("s" + semStr) != std::string::npos) {
                            semMatches = true;
                            break;
                        }
                    }

                    if (staffMatches && semMatches) score = 3;
                    else if (staffMatches) score = 2;
                    else if (semMatches) score = 1;
                    else score = 0;
                } else {
                    score = 1;
                }

                if (score > bestScore) {
                    bestScore = score;
                    bestSecId = section.id;
                    if (score == 10 || score == 3) break;
                }
            }

            if (bestSecId != -1) {
                const auto& sec = dataset.section(bestSecId);
                constraint.sectionIds.push_back(bestSecId);
                matchedSectionIds.insert(bestSecId);
                if (descriptor.empty()) matchedCourseIdsWithoutDesc.insert(sec.courseId);
                if (sec.staffId >= 0) matchedStaffIds.insert(sec.staffId);
                if (sec.labFacultyId >= 0) matchedStaffIds.insert(sec.labFacultyId);
                if (sec.labAssistantId >= 0) matchedStaffIds.insert(sec.labAssistantId);
            }
        }

        // Validate that at least one matching (isLab, lengthInPeriods) block can be synchronized across all sections
        bool durationOk = false;
        if (constraint.sectionIds.size() >= 2) {
            const auto& firstSec = dataset.section(constraint.sectionIds[0]);
            bool allHaveMatch = true;
            for (size_t s = 1; s < constraint.sectionIds.size(); ++s) {
                const auto& otherSec = dataset.section(constraint.sectionIds[s]);
                bool pairMatches = false;
                for (size_t bi = 0; bi < firstSec.requiredBlocks.size(); ++bi) {
                    if (findCorrespondingBlockIndex(firstSec, bi, otherSec).has_value()) {
                        pairMatches = true;
                        break;
                    }
                }
                if (!pairMatches) {
                    allHaveMatch = false;
                    std::cerr << "[elective] bundle '" << constraint.bundleDescription
                              << "': section " << firstSec.id << " and " << otherSec.id
                              << " have no matching blocks. Incompatible durations!\n";
                    break;
                }
            }
            durationOk = allHaveMatch;
        }

        if (constraint.sectionIds.size() < 2) {
            std::cerr << "[elective] bundle '" << constraint.bundleDescription
                      << "' matched " << constraint.sectionIds.size()
                      << " section(s) in the current dataset — "
                      << "needs at least 2 to be a same-slot constraint.\n";
        }

        if (durationOk && constraint.sectionIds.size() >= 2) {
            result.push_back(std::move(constraint));
        }
    }

    return result;
}

bool isBundleSlotLegal(const core::Dataset& dataset,
                        const core::Section& section,
                        size_t blockIndex,
                        const core::Slot& proposed,
                        const std::vector<SameSlotConstraint>& constraints) {

    for (const auto& constraint : constraints) {
        // Does our section appear in this constraint?
        bool inConstraint = false;
        for (int sid : constraint.sectionIds) {
            if (sid == section.id) { inConstraint = true; break; }
        }
        if (!inConstraint) continue;

        // Check against peer sections in this constraint group for the corresponding matching block.
        for (int sid : constraint.sectionIds) {
            if (sid == section.id) continue;

            const auto& other = dataset.section(sid);
            auto peerBlockOpt = findCorrespondingBlockIndex(section, blockIndex, other);
            if (!peerBlockOpt.has_value()) continue;
            size_t peerIdx = *peerBlockOpt;
            if (peerIdx < other.assignedSlots.size() && other.assignedSlots[peerIdx].has_value()) {
                const auto& peerSlot = other.assignedSlots[peerIdx].value();
                if (peerSlot.day != proposed.day || peerSlot.period != proposed.period) {
                    return false;
                }
            }
        }
    }
    return true;
}

std::vector<std::string> verifyBundlesInSolution(
    const core::Dataset& dataset,
    const std::vector<SameSlotConstraint>& constraints) {

    std::vector<std::string> violations;

    for (const auto& constraint : constraints) {
        if (constraint.sectionIds.size() < 2) continue;

        const auto& leader = dataset.section(constraint.sectionIds[0]);
        for (size_t bi = 0; bi < leader.assignedSlots.size(); ++bi) {
            if (!leader.assignedSlots[bi].has_value()) {
                violations.push_back("Bundle '" + constraint.bundleDescription +
                                     "': leader section " + std::to_string(leader.id) +
                                     " has unassigned block " + std::to_string(bi));
                continue;
            }
            const auto& leaderSlot = leader.assignedSlots[bi].value();

            for (size_t s = 1; s < constraint.sectionIds.size(); ++s) {
                const auto& peer = dataset.section(constraint.sectionIds[s]);
                auto peerBlockOpt = findCorrespondingBlockIndex(leader, bi, peer);
                if (!peerBlockOpt.has_value()) continue;
                size_t peerIdx = *peerBlockOpt;
                if (peerIdx >= peer.assignedSlots.size() || !peer.assignedSlots[peerIdx].has_value()) {
                    continue;
                }
                const auto& peerSlot = peer.assignedSlots[peerIdx].value();
                if (peerSlot.day != leaderSlot.day || peerSlot.period != leaderSlot.period) {
                    violations.push_back(
                        "Bundle '" + constraint.bundleDescription +
                        "': section " + std::to_string(peer.id) + " block " + std::to_string(peerIdx) +
                        " is at day " + std::to_string(static_cast<int>(peerSlot.day)) +
                        " period " + std::to_string(peerSlot.period) +
                        " but leader section " + std::to_string(leader.id) +
                        " is at day " + std::to_string(static_cast<int>(leaderSlot.day)) +
                        " period " + std::to_string(leaderSlot.period));
                }
            }
        }
    }
    return violations;
}

void attachEnrollmentsToDataset(core::Dataset& dataset, const std::string& electiveDir) {
    if (electiveDir.empty()) return;
    std::string enrollPath = electiveDir + "/course_enrollments.json";
    std::ifstream f(enrollPath);
    if (!f) return;
    std::string text((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
    if (text.empty()) return;

    struct SectionRoster {
        std::string sectionName;
        std::string courseName;
        std::string faculty;
        std::string batchLabel;
        std::set<int> semesters;
        std::set<std::string> studentIds;
    };
    std::vector<SectionRoster> rosters;

    // Scan for sections in course_enrollments.json
    size_t pos = 0;
    while ((pos = text.find("\"sections\":", pos)) != std::string::npos) {
        size_t openBracket = text.find('[', pos);
        if (openBracket == std::string::npos) break;
        int depth = 1;
        size_t closeBracket = openBracket + 1;
        while (closeBracket < text.size() && depth > 0) {
            if (text[closeBracket] == '[') ++depth;
            else if (text[closeBracket] == ']') --depth;
            ++closeBracket;
        }
        std::string secArrayText = text.substr(openBracket, closeBracket - openBracket);

        int objDepth = 0;
        size_t secStart = std::string::npos;
        for (size_t i = 0; i < secArrayText.size(); ++i) {
            if (secArrayText[i] == '{') {
                if (objDepth == 0) secStart = i;
                ++objDepth;
            } else if (secArrayText[i] == '}') {
                --objDepth;
                if (objDepth == 0 && secStart != std::string::npos) {
                    std::string secObj = secArrayText.substr(secStart, i - secStart + 1);
                    SectionRoster sr;

                    auto getStr = [&](const std::string& key) -> std::string {
                        std::string needle = "\"" + key + "\":";
                        size_t p = secObj.find(needle);
                        if (p == std::string::npos) return "";
                        p += needle.size();
                        while (p < secObj.size() && (secObj[p] == ' ' || secObj[p] == '\t')) ++p;
                        if (p < secObj.size() && secObj[p] == '"') {
                            std::string decoded;
                            if (jsonstr::decodeAt(secObj, p, decoded)) return decoded;
                        }
                        return "";
                    };

                    auto getInt = [&](const std::string& key) -> int {
                        std::string needle = "\"" + key + "\":";
                        size_t p = secObj.find(needle);
                        if (p == std::string::npos) return -1;
                        p += needle.size();
                        while (p < secObj.size() && (secObj[p] == ' ' || secObj[p] == '\t')) ++p;
                        if (p < secObj.size() && std::isdigit(static_cast<unsigned char>(secObj[p]))) {
                            try { return std::stoi(secObj.substr(p)); } catch (...) { return -1; }
                        }
                        return -1;
                    };

                    sr.faculty = getStr("faculty");
                    sr.batchLabel = getStr("batch_label");
                    sr.sectionName = getStr("section_name");
                    int semSingle = getInt("semester");
                    if (semSingle >= 0) sr.semesters.insert(semSingle);

                    size_t spPos = secObj.find("\"semesters_present\":");
                    if (spPos != std::string::npos) {
                        size_t spOpen = secObj.find('[', spPos);
                        size_t spClose = (spOpen != std::string::npos) ? secObj.find(']', spOpen) : std::string::npos;
                        if (spOpen != std::string::npos && spClose != std::string::npos) {
                            std::string spText = secObj.substr(spOpen + 1, spClose - spOpen - 1);
                            std::string numBuf;
                            for (char c : spText) {
                                if (std::isdigit(static_cast<unsigned char>(c))) {
                                    numBuf += c;
                                } else if (!numBuf.empty()) {
                                    try { sr.semesters.insert(std::stoi(numBuf)); } catch (...) {}
                                    numBuf.clear();
                                }
                            }
                            if (!numBuf.empty()) {
                                try { sr.semesters.insert(std::stoi(numBuf)); } catch (...) {}
                            }
                        }
                    }

                    size_t bPos = sr.sectionName.find('[');
                    if (bPos != std::string::npos) {
                        sr.courseName = trimStr(sr.sectionName.substr(0, bPos));
                    } else {
                        sr.courseName = sr.sectionName;
                    }

                    size_t sPos = secObj.find("\"student_ids\":");
                    if (sPos != std::string::npos) {
                        size_t sOpen = secObj.find('[', sPos);
                        size_t sClose = (sOpen != std::string::npos) ? secObj.find(']', sOpen) : std::string::npos;
                        if (sOpen != std::string::npos && sClose != std::string::npos) {
                            std::string sIdsText = secObj.substr(sOpen + 1, sClose - sOpen - 1);
                            size_t sp = 0;
                            while (sp < sIdsText.size()) {
                                if (sIdsText[sp] == '"') {
                                    std::string curSid;
                                    if (!jsonstr::decodeAt(sIdsText, sp, curSid)) break;
                                    if (!curSid.empty()) sr.studentIds.insert(curSid);
                                } else {
                                    ++sp;
                                }
                            }
                        }
                    }

                    if (!sr.studentIds.empty()) {
                        rosters.push_back(std::move(sr));
                    }
                    secStart = std::string::npos;
                }
            }
        }
        pos = closeBracket;
    }

    std::set<size_t> usedRosters;
    for (auto& sec : dataset.sections()) {
        const auto& course = dataset.course(sec.courseId);
        std::string courseNameLow = toLowerStr(course.name);
        std::string courseCodeLow = toLowerStr(course.code);
        std::string staffNameLow = (sec.staffId >= 0) ? toLowerStr(dataset.staff(sec.staffId).name) : "";
        std::set<int> secSems = collectSectionSemesters(dataset, sec);

        // Gather normalized home batch labels linked to this section
        std::set<std::string> secBatchLabels;
        const auto& batch = dataset.batch(sec.batchId);
        if (!batch.label.empty() && batch.contributingBatchIds.empty()) {
            secBatchLabels.insert(toLowerStr(trimStr(batch.label)));
        }
        for (auto cid : batch.contributingBatchIds) {
            const auto& cb = dataset.batch(cid);
            if (!cb.label.empty()) secBatchLabels.insert(toLowerStr(trimStr(cb.label)));
        }

        int bestIdx = -1;
        int bestScore = -100;

        for (size_t ri = 0; ri < rosters.size(); ++ri) {
            const auto& r = rosters[ri];
            std::string rCourseLow = toLowerStr(r.courseName);
            std::string rFacLow = toLowerStr(r.faculty);

            bool exactCourse = matchesCourseIdentifier(course, r.courseName);
            bool partialCourse = !exactCourse && !rCourseLow.empty() && !courseNameLow.empty() &&
                                 (courseNameLow.find(rCourseLow) != std::string::npos ||
                                  rCourseLow.find(courseNameLow) != std::string::npos);
            if (!exactCourse && !partialCourse && courseCodeLow != rCourseLow) continue;

            bool staffExact = !rFacLow.empty() && !staffNameLow.empty() &&
                              (staffNameLow.find(rFacLow) != std::string::npos ||
                               rFacLow.find(staffNameLow) != std::string::npos);
            bool staffCompat = staffExact || rFacLow.empty() || staffNameLow.empty();
            if (!staffCompat) continue;

            int score = exactCourse ? 4 : 2;
            score += staffExact ? 4 : 1;

            if (!secSems.empty() && !r.semesters.empty()) {
                if (secSems == r.semesters) {
                    score += 6;
                } else {
                    bool anySem = false;
                    for (int sv : secSems) {
                        if (r.semesters.count(sv)) { anySem = true; break; }
                    }
                    score += anySem ? 3 : -4;
                }
            }

            if (!r.batchLabel.empty() && !secBatchLabels.empty()) {
                std::string rBatchLow = toLowerStr(r.batchLabel);
                size_t tokenMatches = 0;
                for (const auto& bl : secBatchLabels) {
                    if (!bl.empty() && rBatchLow.find(bl) != std::string::npos) {
                        ++tokenMatches;
                    }
                }
                if (tokenMatches == secBatchLabels.size()) score += 3;
                else if (tokenMatches > 0) score += 1;
            }

            if (!usedRosters.count(ri)) score += 1;

            if (score > bestScore) {
                bestScore = score;
                bestIdx = static_cast<int>(ri);
            }
        }

        if (bestIdx >= 0) {
            const auto& best = rosters[static_cast<size_t>(bestIdx)];
            sec.studentIds = best.studentIds;
            sec.hasAuthoritativeRoster = true;
            sec.electiveSectionName = best.sectionName;
            usedRosters.insert(static_cast<size_t>(bestIdx));
        }
    }
}

}  // namespace elective
