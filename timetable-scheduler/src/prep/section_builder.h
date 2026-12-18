#pragma once
#include <vector>
#include "../core/course.h"
#include "../core/section.h"

namespace prep {

// Builds RequiredBlocks directly from theoryHours/labHours — both already
// resolved by the ingestion pipeline. No derivation formula here anymore;
// the source sheet gives explicit numbers.
//   theoryHours -> that many length-1 theory blocks
//   labHours > 0 -> one length-labHours lab block
std::vector<core::RequiredBlock> deriveRequiredBlocks(const core::Course& course);

core::Section buildSection(core::SectionId id, const core::Course& course,
                            core::BatchId batchId, core::StaffId staffId,
                            core::StaffId labFacultyId, core::StaffId labAssistantId);

}  // namespace prep