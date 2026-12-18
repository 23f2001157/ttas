#pragma once
#include <string>

namespace core {

using CourseId = int;

enum class CourseType { Theory, TheoryIntLab, Lab };

// Which lab or classroom a course's lab block must use.
// Ground/First/Second/Third: specific physical lab facility.
// Any: pick whichever free physical lab facility fits.
// Class: allot an ordinary classroom (for labs conducted in class,
// respecting home classroom stability to minimize student movement).
enum class RoomRequirement { Ground, First, Second, Third, Any, Class };

struct Course {
    CourseId id = -1;
    std::string code;
    std::string name;
    CourseType type = CourseType::Theory;
    int theoryHours = 0;
    int labHours = 0;
    RoomRequirement requiredRoom = RoomRequirement::Any;   // lab room requirement (existing)
};

}  // namespace core