#pragma once
#include <optional>

namespace core {

enum class Day { Mon, Tue, Wed, Thu, Fri };

enum class LabRoom { Ground, First, Second, Third };

struct Slot {
    Day day = Day::Mon;
    int period = 0;
    std::optional<LabRoom> room;
    std::optional<int> classroom;      

    bool operator==(const Slot& other) const {
        return day == other.day && period == other.period &&
               room == other.room && classroom == other.classroom;
    }
};

inline bool isPreLunch(int period) { return period >= 0 && period <= 3; }
inline bool isPostLunch(int period) { return period >= 4 && period <= 7; }

}  // namespace core