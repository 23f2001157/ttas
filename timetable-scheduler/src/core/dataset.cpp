#include "dataset.h"
#include <stdexcept>

namespace core {

void Dataset::addCourse(Course course) {
    courseIndex_[course.id] = courses_.size();
    courses_.push_back(std::move(course));
}

void Dataset::addStaff(Staff staff) {
    staffIndex_[staff.id] = staff_.size();
    staff_.push_back(std::move(staff));
}

void Dataset::addBatch(Batch batch) {
    batchIndex_[batch.id] = batches_.size();
    batches_.push_back(std::move(batch));
    // A new batch can change another batch's parent chain: drop cached roots.
    for (auto& b : batches_) b.rootCached = false;
}

void Dataset::addSection(Section section) {
    sectionIndex_[section.id] = sections_.size();
    sections_.push_back(std::move(section));
}

void Dataset::addRoom(Room room) {
    roomIndex_[room.id] = rooms_.size();
    rooms_.push_back(std::move(room));
    classroomCount = static_cast<int>(classroomCountActual());
}

const Room* Dataset::findRoom(const std::string& id) const {
    auto it = roomIndex_.find(id);
    if (it != roomIndex_.end() && it->second < rooms_.size()) {
        return &rooms_[it->second];
    }
    return nullptr;
}

size_t Dataset::classroomCountActual() const {
    if (rooms_.empty()) {
        return classroomCount > 0 ? static_cast<size_t>(classroomCount) : 0;
    }
    size_t count = 0;
    for (const auto& r : rooms_) {
        if (r.kind == "classroom") count++;
    }
    return count;
}

const Room* Dataset::classroom(size_t index) const {
    if (rooms_.empty()) return nullptr;
    size_t cIdx = 0;
    for (const auto& r : rooms_) {
        if (r.kind == "classroom") {
            if (cIdx == index) return &r;
            cIdx++;
        }
    }
    return nullptr;
}

bool Dataset::isClassroomAvailable(size_t index) const {
    const Room* r = classroom(index);
    if (r) return r->available;
    return true;
}

int Dataset::classroomCapacityAt(size_t index) const {
    const Room* r = classroom(index);
    if (r) return r->capacity > 0 ? r->capacity : 80;
    return classroomCapacity > 0 ? classroomCapacity : 80;
}

std::string Dataset::classroomName(size_t index) const {
    const Room* r = classroom(index);
    if (r) return r->name.empty() ? r->id : r->name;
    return "Classroom " + std::to_string(index);
}

const Room* Dataset::findLab(LabRoom r) const {
    if (rooms_.empty()) return nullptr;
    const char* targetType = "";
    switch (r) {
        case LabRoom::Ground: targetType = "Ground"; break;
        case LabRoom::First:  targetType = "First"; break;
        case LabRoom::Second: targetType = "Second"; break;
        case LabRoom::Third:  targetType = "Third"; break;
    }
    for (const auto& room : rooms_) {
        if (room.kind == "lab") {
            if (room.labType.has_value() && *room.labType == targetType) return &room;
            if (room.id.find(targetType) != std::string::npos) return &room;
        }
    }
    return nullptr;
}

bool Dataset::isLabAvailable(LabRoom r) const {
    const Room* lab = findLab(r);
    if (lab) return lab->available;
    return true;
}

int Dataset::labCapacity(LabRoom r) const {
    const Room* lab = findLab(r);
    if (lab) return lab->capacity;
    return (r == LabRoom::First ? 36 : 100);
}

std::string Dataset::labName(LabRoom r) const {
    const Room* lab = findLab(r);
    if (lab) return lab->name.empty() ? lab->id : lab->name;
    switch (r) {
        case LabRoom::Ground: return "Ground Lab";
        case LabRoom::First:  return "First Lab";
        case LabRoom::Second: return "Second Lab";
        case LabRoom::Third:  return "Third Lab";
    }
    return "Lab";
}

const Course& Dataset::course(CourseId id) const {
    return courses_.at(courseIndex_.at(id));
}

const Staff& Dataset::staff(StaffId id) const {
    return staff_.at(staffIndex_.at(id));
}

const Batch& Dataset::batch(BatchId id) const {
    return batches_.at(batchIndex_.at(id));
}

Section& Dataset::section(SectionId id) {
    return sections_.at(sectionIndex_.at(id));
}

const Section& Dataset::section(SectionId id) const {
    return sections_.at(sectionIndex_.at(id));
}

BatchId Dataset::rootBatch(BatchId id) const {
    const Batch& start = batch(id);
    if (start.rootCached) return start.rootCachedId;
    BatchId current = id;
    size_t steps = 0;
    while (batch(current).parentId.has_value()) {
        if (++steps > batches_.size()) {
            throw std::runtime_error("Batch " + std::to_string(id) + " has a cyclic parentId chain");
        }
        current = batch(current).parentId.value();
    }
    start.rootCached = true;
    start.rootCachedId = current;
    return current;
}

const std::vector<BatchId>& Dataset::occupiedBatches(BatchId id) const {
    const Batch& b = batch(id);
    if (!b.occupiedBatchesCache.empty()) return b.occupiedBatchesCache;
    if (!b.contributingBatchIds.empty()) {
        b.occupiedBatchesCache = b.contributingBatchIds;
    } else {
        b.occupiedBatchesCache = {rootBatch(id)};
    }
    return b.occupiedBatchesCache;
}

}  // namespace core