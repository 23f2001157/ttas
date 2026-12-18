#include "section_builder.h"

namespace prep {

using core::Course;
using core::RequiredBlock;
using core::Section;

std::vector<RequiredBlock> deriveRequiredBlocks(const Course& course) {
    std::vector<RequiredBlock> blocks;

    for (int i = 0; i < course.theoryHours; ++i) {
        blocks.push_back(RequiredBlock{/*lengthInPeriods=*/1, /*isLab=*/false});
    }

    if (course.labHours > 0) {
        blocks.push_back(RequiredBlock{/*lengthInPeriods=*/course.labHours, /*isLab=*/true});
    }

    return blocks;
}

Section buildSection(core::SectionId id, const Course& course, core::BatchId batchId,
                      core::StaffId staffId, core::StaffId labFacultyId, core::StaffId labAssistantId) {
    Section section;
    section.id = id;
    section.courseId = course.id;
    section.batchId = batchId;
    section.staffId = staffId;
    section.labFacultyId = labFacultyId;
    section.labAssistantId = labAssistantId;
    section.requiredBlocks = deriveRequiredBlocks(course);
    return section;
}

}  // namespace prep