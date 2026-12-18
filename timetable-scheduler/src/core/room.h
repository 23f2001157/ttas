#pragma once

#include <optional>
#include <string>

namespace core {

struct Room {
    std::string id;
    std::string name;
    std::string kind;  // "classroom" or "lab"
    std::optional<std::string> labType;  // "Ground", "First", "Second", "Third"
    int capacity = 80;
    bool available = true;
    std::string source = "default";  // "source", "default", "custom"
};

}  // namespace core
