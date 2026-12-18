#pragma once
#include <string>
#include <unordered_map>
#include <vector>
#include "batch.h"
#include "course.h"
#include "room.h"
#include "section.h"
#include "staff.h"

namespace core {

// Owns every entity for one solve run (one semester-parity group).
// The JSON loader (io/json_loader) populates this from the normalized
// dataset; prep/ reads from it and adds Sections; solver/ mutates
// Sections' assignedSlots in place.
class Dataset {
public:
    // --- registration (used by the loader / prep passes) ---
    void addCourse(Course course);
    void addStaff(Staff staff);
    void addBatch(Batch batch);
    void addSection(Section section);
    void addRoom(Room room);
    int classroomCount = 0;
    int classroomCapacity = 80;

    // --- lookup ---
    const Course& course(CourseId id) const;
    const Staff& staff(StaffId id) const;
    const Batch& batch(BatchId id) const;

    Section& section(SectionId id);
    const Section& section(SectionId id) const;

    const Room* findRoom(const std::string& id) const;

    // --- classrooms & labs ---
    size_t classroomCountActual() const;
    const Room* classroom(size_t index) const;
    bool isClassroomAvailable(size_t index) const;
    int classroomCapacityAt(size_t index) const;
    std::string classroomName(size_t index) const;

    const Room* findLab(LabRoom r) const;
    bool isLabAvailable(LabRoom r) const;
    int labCapacity(LabRoom r) const;
    std::string labName(LabRoom r) const;

    // --- iteration (solver walks all sections; UI walks all batches, etc.) ---
    const std::vector<Course>& courses() const { return courses_; }
    const std::vector<Staff>& staffList() const { return staff_; }
    const std::vector<Batch>& batches() const { return batches_; }
    const std::vector<Section>& sections() const { return sections_; }
    std::vector<Section>& sections() { return sections_; }
    const std::vector<Room>& rooms() const { return rooms_; }
    std::vector<Room>& rooms() { return rooms_; }

    // Walks a sub-batch's parentId chain to the root home batch.
    // Used by the solver's batch-collision constraint so a sub-batch
    // clash is checked against its parent too.
    BatchId rootBatch(BatchId id) const;
    // For a normal batch, returns {rootBatch(id)}. For a synthetic
    // elective composite batch, returns its contributingBatchIds
    // directly. This is what collision-checking and the UI's per-batch
    // filtering both use instead of raw equality.
    const std::vector<BatchId>& occupiedBatches(BatchId id) const;

private:
    std::vector<Course> courses_;
    std::vector<Staff> staff_;
    std::vector<Batch> batches_;
    std::vector<Section> sections_;
    std::vector<Room> rooms_;

    std::unordered_map<CourseId, size_t> courseIndex_;
    std::unordered_map<StaffId, size_t> staffIndex_;
    std::unordered_map<BatchId, size_t> batchIndex_;
    std::unordered_map<SectionId, size_t> sectionIndex_;
    std::unordered_map<std::string, size_t> roomIndex_;
};

}  // namespace core