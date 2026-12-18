#include "csp.h"
#include "constraints.h"
#include "../elective/elective_io.h"
#include <limits>
#include <iostream>
#include <random>
#include <algorithm>
#include <chrono>

namespace solver {

using core::Dataset;
using core::Section;
using core::Slot;

namespace {

struct Variable {
    size_t sectionIndex;
    size_t blockIndex;
};

struct SearchState {
    Dataset& dataset;
    const std::vector<elective::SameSlotConstraint>& bundleConstraints;
    std::optional<FailureReport> bestFailure;
    long long nodesVisited = 0;
    long long nodeLimit = 10000;
    std::chrono::steady_clock::time_point deadline;
    bool abortSearch = false;
    std::mt19937 rng;
};

std::vector<Slot> legalDomainFor(const Dataset& dataset, const Section& section, size_t blockIndex,
                                 const std::vector<elective::SameSlotConstraint>& bundleConstraints,
                                 int maxNeeded = -1) {
    auto rawDomain = generateDomain(section.requiredBlocks[blockIndex]);
    std::vector<Slot> legal;
    for (const auto& slot : rawDomain) {
        if (isSlotLegal(dataset, section, blockIndex, slot, bundleConstraints) &&
            elective::isBundleSlotLegal(dataset, section, blockIndex, slot, bundleConstraints)) {
            legal.push_back(slot);
            if (maxNeeded > 0 && static_cast<int>(legal.size()) > maxNeeded) {
                break;
            }
        }
    }
    return legal;
}

void recordFailureIfDeeper(SearchState& state, const Section& section, size_t blockIndex,
                            int totalDomainSize, int legalCount, int depth) {
    if (state.bestFailure.has_value() && state.bestFailure->depthReached >= depth) return;

    const auto& block = section.requiredBlocks[blockIndex];
    FailureReport report;
    report.sectionId = section.id;
    report.courseId = section.courseId;
    report.batchId = section.batchId;
    report.staffId = section.staffId;
    report.blockIndex = blockIndex;
    report.isLab = block.isLab;
    report.lengthInPeriods = block.lengthInPeriods;
    report.totalDomainSize = totalDomainSize;
    report.legalCandidates = legalCount;
    report.depthReached = depth;
    state.bestFailure = report;
}

int getSectionSemester(const Dataset& dataset, const Section& section) {
    for (const auto& b : dataset.batches()) {
        if (b.id == section.batchId) {
            if (b.semester >= 0) return b.semester;
            for (auto cid : b.contributingBatchIds) {
                for (const auto& cb : dataset.batches()) {
                    if (cb.id == cid && cb.semester >= 0) return cb.semester;
                }
            }
            return -1;
        }
    }
    return -1;
}

int countAssignedLabsInSem(const Dataset& dataset, int sem) {
    if (sem < 0) return 0;
    int count = 0;
    for (const auto& sec : dataset.sections()) {
        if (getSectionSemester(dataset, sec) != sem) continue;
        for (size_t i = 0; i < sec.assignedSlots.size(); ++i) {
            if (sec.assignedSlots[i].has_value() && sec.requiredBlocks[i].isLab) {
                count++;
            }
        }
    }
    return count;
}

int scoreLabCandidate(const Dataset& dataset, const Section& section, size_t blockIndex, const Slot& cand) {
    int score = 0;
    int secSem = getSectionSemester(dataset, section);
    const auto& block = section.requiredBlocks[blockIndex];
    int candStart = cand.period;
    int candEnd = cand.period + block.lengthInPeriods;

    int otherSemLabsRunning = 0;

    for (const auto& other : dataset.sections()) {
        if (other.id == section.id) continue;
        int otherSem = getSectionSemester(dataset, other);

        for (size_t i = 0; i < other.assignedSlots.size(); ++i) {
            if (!other.assignedSlots[i].has_value()) continue;
            if (!other.requiredBlocks[i].isLab) continue;

            const auto& oSlot = other.assignedSlots[i].value();
            if (oSlot.day != cand.day) continue;

            const auto& oBlock = other.requiredBlocks[i];
            int oStart = oSlot.period;
            int oEnd = oSlot.period + oBlock.lengthInPeriods;

            // Check if intervals [candStart, candEnd) and [oStart, oEnd) overlap
            if (std::max(candStart, oStart) < std::min(candEnd, oEnd)) {
                if (secSem >= 0 && otherSem == secSem) {
                    if (candStart == oStart && block.lengthInPeriods == oBlock.lengthInPeriods) {
                        score += 300;  // Exact match in start time and length
                    } else {
                        score += 150;  // Partial/straddling overlap
                    }
                } else {
                    otherSemLabsRunning++;
                }
            } else if (secSem >= 0 && otherSem == secSem) {
                // Same half-day bonus (both FN or both AN) on the same day
                if (core::isPreLunch(candStart) == core::isPreLunch(oStart)) {
                    score += 50;
                }
            }
        }
    }

    // Penalize slots that are already crowded with labs from other semesters
    score -= otherSemLabsRunning * 40;

    return score;
}

bool backtrack(SearchState& state, std::vector<Variable>& unassigned, int depth) {
    if (state.abortSearch) return false;
    if (unassigned.empty()) return true;
    
    ++state.nodesVisited;
    if (state.nodesVisited >= state.nodeLimit) {
        state.abortSearch = true;
        return false;
    }
    if ((state.nodesVisited & 31) == 0 && std::chrono::steady_clock::now() >= state.deadline) {
        state.abortSearch = true;
        return false;
    }
    if (state.nodesVisited % 10000 == 0) {
        std::cerr << "... " << state.nodesVisited << " nodes visited, "
                  << unassigned.size() << " blocks still unassigned\n";
    }

    // --- MRV: pick the unassigned variable with the smallest legal domain ---
    size_t bestIdx = 0;
    std::vector<Slot> bestDomain;
    int bestSize = std::numeric_limits<int>::max();

    for (size_t i = 0; i < unassigned.size(); ++i) {
        if (state.abortSearch) return false;
        if ((i & 31) == 0 && std::chrono::steady_clock::now() >= state.deadline) {
            state.abortSearch = true;
            return false;
        }

        const auto& var = unassigned[i];
        Section& sec = state.dataset.sections()[var.sectionIndex];
        auto domain = legalDomainFor(state.dataset, sec, var.blockIndex, state.bundleConstraints, bestSize);
        int dSize = static_cast<int>(domain.size());

        bool isBetter = false;
        if (dSize < bestSize) {
            isBetter = true;
        } else if (dSize == bestSize && dSize > 0 && bestIdx < unassigned.size()) {
            // Tie-break: prefer lab blocks over theory
            bool varIsLab = sec.requiredBlocks[var.blockIndex].isLab;
            Section& currentBestSec = state.dataset.sections()[unassigned[bestIdx].sectionIndex];
            bool bestIsLab = currentBestSec.requiredBlocks[unassigned[bestIdx].blockIndex].isLab;

            if (varIsLab && !bestIsLab) {
                isBetter = true;
            } else if (varIsLab && bestIsLab) {
                int varSem = getSectionSemester(state.dataset, sec);
                int bestSem = getSectionSemester(state.dataset, currentBestSec);
                int varCount = countAssignedLabsInSem(state.dataset, varSem);
                int bestCount = countAssignedLabsInSem(state.dataset, bestSem);
                if (varCount > bestCount) {
                    isBetter = true;
                }
            }
        }

        if (isBetter) {
            bestSize = dSize;
            bestIdx = i;
            bestDomain = std::move(domain);
            if (bestSize == 0) break;  // can't do worse than a dead end
        }
    }

    std::shuffle(bestDomain.begin(), bestDomain.end(), state.rng);

    Variable chosen = unassigned[bestIdx];
    Section& section = state.dataset.sections()[chosen.sectionIndex];

    // Value ordering preference: align same-semester labs at the same time
    if (section.requiredBlocks[chosen.blockIndex].isLab) {
        std::stable_sort(bestDomain.begin(), bestDomain.end(), [&](const Slot& a, const Slot& b) {
            return scoreLabCandidate(state.dataset, section, chosen.blockIndex, a) >
                   scoreLabCandidate(state.dataset, section, chosen.blockIndex, b);
        });
    }

    if (bestDomain.empty()) {
        auto rawDomain = generateDomain(section.requiredBlocks[chosen.blockIndex]);
        recordFailureIfDeeper(state, section, chosen.blockIndex,
                               static_cast<int>(rawDomain.size()), 0, depth);
        return false;
    }

    unassigned[bestIdx] = unassigned.back();
    unassigned.pop_back();

    for (const auto& candidate : bestDomain) {
        if (state.abortSearch) break;
        Slot toCommit = candidate;

        if (section.requiredBlocks[chosen.blockIndex].isLab) {
            auto requirement = state.dataset.course(section.courseId).requiredRoom;
            int studentCount = state.dataset.batch(section.batchId).studentCount;
            if (requirement == core::RoomRequirement::Class) {
                auto classroom = pickFreeClassroom(state.dataset, candidate.day, candidate.period,
                                                    section.requiredBlocks[chosen.blockIndex].lengthInPeriods,
                                                    section.id, studentCount);
                if (!classroom.has_value()) continue;
                toCommit.classroom = classroom;
                toCommit.room = std::nullopt;
            } else {
                auto room = pickFreeLabRoom(state.dataset, candidate.day, candidate.period,
                                             section.requiredBlocks[chosen.blockIndex].lengthInPeriods,
                                             section.id, requirement, studentCount);
                if (!room.has_value()) continue;
                toCommit.room = room;
                toCommit.classroom = std::nullopt;
            }
        } else {
            int studentCount = state.dataset.batch(section.batchId).studentCount;
            auto classroom = pickFreeClassroom(state.dataset, candidate.day, candidate.period,
                                                section.requiredBlocks[chosen.blockIndex].lengthInPeriods,
                                                section.id, studentCount);
            if (!classroom.has_value()) continue;
            toCommit.classroom = classroom;
            toCommit.room = std::nullopt;
        }

        section.assignedSlots[chosen.blockIndex] = toCommit;

        if (backtrack(state, unassigned, depth + 1)) return true;

        section.assignedSlots[chosen.blockIndex] = std::nullopt;
        if (state.abortSearch) break;
    }

    unassigned.push_back(chosen);
    recordFailureIfDeeper(state, section, chosen.blockIndex,
                           static_cast<int>(generateDomain(section.requiredBlocks[chosen.blockIndex]).size()),
                           static_cast<int>(bestDomain.size()), depth);
    return false;
}

}  // namespace

SolveResult solve(Dataset& dataset,
                  const std::vector<elective::SameSlotConstraint>& bundleConstraints) {
    auto globalStart = std::chrono::steady_clock::now();
    auto globalDeadline = globalStart + std::chrono::milliseconds(5000); // 5-second hard budget

    std::vector<Variable> initialUnassigned;
    for (size_t s = 0; s < dataset.sections().size(); ++s) {
        auto& section = dataset.sections()[s];
        section.assignedSlots.assign(section.requiredBlocks.size(), std::nullopt);
        for (size_t b = 0; b < section.requiredBlocks.size(); ++b) {
            initialUnassigned.push_back(Variable{s, b});
        }
    }

    std::random_device rd;
    std::mt19937 masterRng(rd());

    // Iterative randomized restart with increasing node limits.
    // Heavy-tailed branches get aborted early and restarted with fresh value ordering.
    std::vector<long long> restartBudgets = {1500, 3000, 6000, 10000, 15000};
    std::optional<FailureReport> overallBestFailure;

    for (size_t attempt = 0; attempt < restartBudgets.size(); ++attempt) {
        if (std::chrono::steady_clock::now() >= globalDeadline) break;

        // Reset all assignments
        for (auto& sec : dataset.sections()) {
            sec.assignedSlots.assign(sec.requiredBlocks.size(), std::nullopt);
        }

        std::vector<Variable> unassigned = initialUnassigned;
        SearchState state{
            dataset,
            bundleConstraints,
            std::nullopt,
            /*nodesVisited=*/0,
            /*nodeLimit=*/restartBudgets[attempt],
            globalDeadline,
            /*abortSearch=*/false,
            std::mt19937(masterRng())
        };

        bool success = backtrack(state, unassigned, 0);
        if (success) {
            SolveResult result;
            result.success = true;
            result.failure = std::nullopt;
            return result;
        }

        if (state.bestFailure.has_value()) {
            if (!overallBestFailure.has_value() ||
                state.bestFailure->depthReached > overallBestFailure->depthReached) {
                overallBestFailure = state.bestFailure;
            }
        }
    }

    // Reset assignments on failure
    for (auto& sec : dataset.sections()) {
        sec.assignedSlots.assign(sec.requiredBlocks.size(), std::nullopt);
    }

    SolveResult result;
    result.success = false;
    result.failure = overallBestFailure;
    return result;
}

}  // namespace solver