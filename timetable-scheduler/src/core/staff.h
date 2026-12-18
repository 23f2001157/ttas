#pragma once
#include <string>

namespace core {

using StaffId = int;

struct Staff {
    StaffId id = -1;
    std::string name;
};

}  // namespace core