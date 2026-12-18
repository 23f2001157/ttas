#include "timetable_json.h"
#include "json_string.h"

#include <chrono>
#include <cstdio>
#include <ctime>
#include <fstream>
#include <iomanip>
#include <sstream>
#include <stdexcept>
#include <unordered_map>
#include <vector>

namespace io {

namespace {

std::string escapeJson(const std::string& s) {
    std::string out;
    for (unsigned char uc : s) {
        if (uc == '"') out += "\\\"";
        else if (uc == '\\') out += "\\\\";
        else if (uc == '\n') out += "\\n";
        else if (uc == '\r') out += "\\r";
        else if (uc == '\t') out += "\\t";
        else if (uc < 0x20) {
            char buf[7];
            std::snprintf(buf, sizeof(buf), "\\u%04x", uc);
            out += buf;
        } else {
            out += static_cast<char>(uc);
        }
    }
    return out;
}

std::string nowIso() {
    auto now = std::chrono::system_clock::now();
    std::time_t t = std::chrono::system_clock::to_time_t(now);
    char buf[32];
    std::strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", std::gmtime(&t));
    return buf;
}

const char* labRoomToString(core::LabRoom r) {
    switch (r) {
        case core::LabRoom::Ground: return "Ground";
        case core::LabRoom::First:  return "First";
        case core::LabRoom::Second: return "Second";
        case core::LabRoom::Third:  return "Third";
    }
    return "Unknown";
}

std::optional<core::LabRoom> stringToLabRoom(const std::string& s) {
    if (s == "Ground") return core::LabRoom::Ground;
    if (s == "First")  return core::LabRoom::First;
    if (s == "Second") return core::LabRoom::Second;
    if (s == "Third")  return core::LabRoom::Third;
    return std::nullopt;
}

const char* courseTypeToString(core::CourseType t) {
    switch (t) {
        case core::CourseType::Theory: return "Theory";
        case core::CourseType::TheoryIntLab: return "TheoryIntLab";
        case core::CourseType::Lab: return "Lab";
    }
    return "Theory";
}

const char* roomRequirementToString(core::RoomRequirement r) {
    switch (r) {
        case core::RoomRequirement::Ground: return "Ground Lab";
        case core::RoomRequirement::First:  return "First Lab";
        case core::RoomRequirement::Second: return "Second Lab";
        case core::RoomRequirement::Third:  return "Third Lab";
        case core::RoomRequirement::Class:  return "Class";
        case core::RoomRequirement::Any:    return "Any Lab";
    }
    return "Any Lab";
}

// Lightweight JSON Parser for reading serialized timetable files
struct JsonValue;
using JsonObject = std::unordered_map<std::string, JsonValue>;

struct JsonValue {
    enum class Kind { Null, Bool, Number, String, Array, Object } kind = Kind::Null;
    double number = 0;
    std::string str;
    std::vector<JsonValue> array;
    JsonObject object;

    bool isNull() const { return kind == Kind::Null; }
    int asInt() const { return static_cast<int>(number); }
    const std::string& asString() const { return str; }
};

class SimpleParser {
public:
    explicit SimpleParser(const std::string& text) : text_(text), pos_(0) {}

    JsonValue parse() {
        skipWhitespace();
        JsonValue val = parseValue();
        skipWhitespace();
        return val;
    }

private:
    void skipWhitespace() {
        while (pos_ < text_.size() && (text_[pos_] == ' ' || text_[pos_] == '\t' ||
                                       text_[pos_] == '\r' || text_[pos_] == '\n')) {
            ++pos_;
        }
    }

    JsonValue parseValue() {
        skipWhitespace();
        if (pos_ >= text_.size()) return JsonValue{};
        char c = text_[pos_];
        if (c == 'n') return parseLiteral("null", JsonValue{});
        if (c == 't') return parseLiteral("true", JsonValue{JsonValue::Kind::Bool, 1.0, "true"});
        if (c == 'f') return parseLiteral("false", JsonValue{JsonValue::Kind::Bool, 0.0, "false"});
        if (c == '"') return parseString();
        if (c == '[') return parseArray();
        if (c == '{') return parseObject();
        if (c == '-' || (c >= '0' && c <= '9')) return parseNumber();
        throw std::runtime_error("Unexpected char in JSON: " + std::string(1, c));
    }

    JsonValue parseLiteral(const std::string& lit, JsonValue result) {
        if (text_.compare(pos_, lit.size(), lit) == 0) {
            pos_ += lit.size();
            return result;
        }
        throw std::runtime_error("Expected literal: " + lit);
    }

    JsonValue parseString() {
        JsonValue val;
        val.kind = JsonValue::Kind::String;
        if (!jsonstr::decodeAt(text_, pos_, val.str)) {
            throw std::runtime_error("Unterminated string in JSON");
        }
        return val;
    }

    JsonValue parseNumber() {
        size_t start = pos_;
        if (text_[pos_] == '-') ++pos_;
        while (pos_ < text_.size() && ((text_[pos_] >= '0' && text_[pos_] <= '9') || text_[pos_] == '.')) {
            ++pos_;
        }
        if (pos_ < text_.size() && (text_[pos_] == 'e' || text_[pos_] == 'E')) {
            ++pos_;
            if (pos_ < text_.size() && (text_[pos_] == '+' || text_[pos_] == '-')) ++pos_;
            while (pos_ < text_.size() && text_[pos_] >= '0' && text_[pos_] <= '9') ++pos_;
        }
        double val = std::stod(text_.substr(start, pos_ - start));
        JsonValue jv;
        jv.kind = JsonValue::Kind::Number;
        jv.number = val;
        return jv;
    }

    JsonValue parseArray() {
        ++pos_; // skip '['
        JsonValue val;
        val.kind = JsonValue::Kind::Array;
        skipWhitespace();
        if (pos_ < text_.size() && text_[pos_] == ']') {
            ++pos_;
            return val;
        }
        while (pos_ < text_.size()) {
            val.array.push_back(parseValue());
            skipWhitespace();
            if (pos_ < text_.size() && text_[pos_] == ',') {
                ++pos_;
                skipWhitespace();
            } else if (pos_ < text_.size() && text_[pos_] == ']') {
                ++pos_;
                return val;
            } else {
                throw std::runtime_error("Expected ',' or ']' in array");
            }
        }
        throw std::runtime_error("Unterminated array in JSON");
    }

    JsonValue parseObject() {
        ++pos_; // skip '{'
        JsonValue val;
        val.kind = JsonValue::Kind::Object;
        skipWhitespace();
        if (pos_ < text_.size() && text_[pos_] == '}') {
            ++pos_;
            return val;
        }
        while (pos_ < text_.size()) {
            skipWhitespace();
            if (pos_ >= text_.size() || text_[pos_] != '"') {
                throw std::runtime_error("Expected string key in object");
            }
            std::string key = parseString().asString();
            skipWhitespace();
            if (pos_ >= text_.size() || text_[pos_] != ':') {
                throw std::runtime_error("Expected ':' after key");
            }
            ++pos_;
            val.object[key] = parseValue();
            skipWhitespace();
            if (pos_ < text_.size() && text_[pos_] == ',') {
                ++pos_;
                skipWhitespace();
            } else if (pos_ < text_.size() && text_[pos_] == '}') {
                ++pos_;
                return val;
            } else {
                throw std::runtime_error("Expected ',' or '}' in object");
            }
        }
        throw std::runtime_error("Unterminated object in JSON");
    }

    const std::string& text_;
    size_t pos_;
};

}  // namespace

std::string serializeTimetable(const core::Dataset& dataset, bool validated) {
    std::ostringstream ss;
    ss << "{\n";
    ss << "  \"version\": 1,\n";
    ss << "  \"generatedAt\": \"" << nowIso() << "\",\n";
    ss << "  \"validated\": " << (validated ? "true" : "false") << ",\n";
    ss << "  \"classroomCount\": " << dataset.classroomCount << ",\n";
    ss << "  \"sections\": [\n";

    bool firstSec = true;
    for (const auto& sec : dataset.sections()) {
        if (!firstSec) ss << ",\n";
        firstSec = false;

        const auto& course = dataset.course(sec.courseId);
        const auto& batch = dataset.batch(sec.batchId);

        ss << "    {\n";
        ss << "      \"id\": \"" << sec.id << "\",\n";
        ss << "      \"sectionId\": " << sec.id << ",\n";
        ss << "      \"courseId\": \"" << sec.courseId << "\",\n";
        ss << "      \"courseCode\": \"" << escapeJson(course.code) << "\",\n";
        ss << "      \"courseName\": \"" << escapeJson(course.name) << "\",\n";
        ss << "      \"courseType\": \"" << courseTypeToString(course.type) << "\",\n";
        ss << "      \"theoryHours\": " << course.theoryHours << ",\n";
        ss << "      \"labHours\": " << course.labHours << ",\n";
        ss << "      \"requiredRoom\": \"" << escapeJson(roomRequirementToString(course.requiredRoom)) << "\",\n";
        ss << "      \"batchId\": \"" << sec.batchId << "\",\n";
        ss << "      \"batchLabel\": \"" << escapeJson(batch.label) << "\",\n";
        ss << "      \"semester\": " << batch.semester << ",\n";
        if (!batch.contributingBatchIds.empty()) {
            ss << "      \"contributingBatchIds\": [";
            for (size_t ci = 0; ci < batch.contributingBatchIds.size(); ++ci) {
                ss << "\"" << batch.contributingBatchIds[ci] << "\"" << (ci + 1 < batch.contributingBatchIds.size() ? ", " : "");
            }
            ss << "],\n";
        }

        // Faculty
        ss << "      \"faculty\": [";
        bool firstFac = true;
        auto addFac = [&](core::StaffId sId, const char* role) {
            if (sId < 0) return;
            if (!firstFac) ss << ", ";
            firstFac = false;
            std::string staffName = "Unknown";
            try {
                staffName = dataset.staff(sId).name;
            } catch (...) {}
            ss << "{\"staffId\": \"" << sId << "\", \"name\": \""
               << escapeJson(staffName) << "\", \"role\": \"" << role << "\"}";
        };
        addFac(sec.staffId, "primary");
        addFac(sec.labFacultyId, "labFaculty");
        addFac(sec.labAssistantId, "labAssistant");
        ss << "],\n";

        // Slots
        ss << "      \"slots\": [";
        bool firstSlot = true;
        for (size_t bIdx = 0; bIdx < sec.requiredBlocks.size(); ++bIdx) {
            if (bIdx >= sec.assignedSlots.size() || !sec.assignedSlots[bIdx].has_value()) {
                continue;
            }

            const auto& slot = *sec.assignedSlots[bIdx];
            const auto& block = sec.requiredBlocks[bIdx];

            for (int pOffset = 0; pOffset < block.lengthInPeriods; ++pOffset) {
                if (!firstSlot) ss << ", ";
                firstSlot = false;

                ss << "{\n";
                ss << "        \"blockIndex\": " << bIdx << ",\n";
                ss << "        \"periodOffset\": " << pOffset << ",\n";
                ss << "        \"day\": " << static_cast<int>(slot.day) << ",\n";
                ss << "        \"period\": " << (slot.period + pOffset) << ",\n";
                ss << "        \"lengthInPeriods\": " << block.lengthInPeriods << ",\n";
                ss << "        \"isLab\": " << (block.isLab ? "true" : "false") << ",\n";

                if (slot.classroom.has_value()) {
                    ss << "        \"classroom\": \"" << *slot.classroom << "\",\n";
                } else {
                    ss << "        \"classroom\": null,\n";
                }

                if (slot.room.has_value()) {
                    ss << "        \"labRoom\": \"" << labRoomToString(*slot.room) << "\"\n";
                } else {
                    ss << "        \"labRoom\": null\n";
                }
                ss << "      }";
            }
        }
        ss << "]\n";
        ss << "    }";
    }
    ss << "\n  ]\n";
    ss << "}\n";
    return ss.str();
}

bool saveTimetableJson(const core::Dataset& dataset, const std::string& outputPath, bool validated) {
    std::ofstream f(outputPath);
    if (!f) return false;
    f << serializeTimetable(dataset, validated);
    return f.good();
}

std::string loadTimetableJson(core::Dataset& dataset, const std::string& jsonPath) {
    std::ifstream f(jsonPath);
    if (!f) return "Could not open file: " + jsonPath;
    std::ostringstream ss;
    ss << f.rdbuf();
    std::string text = ss.str();

    try {
        SimpleParser parser(text);
        JsonValue root = parser.parse();
        if (root.kind != JsonValue::Kind::Object) return "Root must be a JSON object";

        auto itSections = root.object.find("sections");
        if (itSections == root.object.end() || itSections->second.kind != JsonValue::Kind::Array) {
            return "Missing or invalid 'sections' array in timetable JSON";
        }

        // Map section ID to assigned slots
        for (const auto& secVal : itSections->second.array) {
            if (secVal.kind != JsonValue::Kind::Object) continue;
            int secId = -1;
            auto itId = secVal.object.find("sectionId");
            if (itId != secVal.object.end()) secId = itId->second.asInt();
            else {
                auto itStrId = secVal.object.find("id");
                if (itStrId != secVal.object.end()) {
                    try { secId = std::stoi(itStrId->second.asString()); } catch (...) {}
                }
            }
            if (secId < 0) continue;

            // Find section in dataset
            core::Section* pSec = nullptr;
            for (auto& s : dataset.sections()) {
                if (s.id == secId) { pSec = &s; break; }
            }
            if (!pSec) continue;

            auto itSlots = secVal.object.find("slots");
            if (itSlots == secVal.object.end() || itSlots->second.kind != JsonValue::Kind::Array) continue;

            pSec->assignedSlots.assign(pSec->requiredBlocks.size(), std::nullopt);

            for (const auto& slotVal : itSlots->second.array) {
                if (slotVal.kind != JsonValue::Kind::Object) continue;
                int bIdx = 0;
                auto itB = slotVal.object.find("blockIndex");
                if (itB != slotVal.object.end()) bIdx = itB->second.asInt();

                if (bIdx < 0 || static_cast<size_t>(bIdx) >= pSec->assignedSlots.size()) continue;

                int pOffset = 0;
                auto itOff = slotVal.object.find("periodOffset");
                if (itOff != slotVal.object.end()) pOffset = itOff->second.asInt();

                // If offset > 0, we already set the base slot at offset 0
                if (pOffset > 0 && pSec->assignedSlots[bIdx].has_value()) {
                    continue;
                }

                int day = 0;
                int period = 0;
                auto itDay = slotVal.object.find("day");
                if (itDay != slotVal.object.end()) day = itDay->second.asInt();
                auto itP = slotVal.object.find("period");
                if (itP != slotVal.object.end()) period = itP->second.asInt();

                std::optional<int> classroom;
                auto itCr = slotVal.object.find("classroom");
                if (itCr != slotVal.object.end() && !itCr->second.isNull()) {
                    if (itCr->second.kind == JsonValue::Kind::Number) {
                        classroom = itCr->second.asInt();
                    } else if (itCr->second.kind == JsonValue::Kind::String) {
                        try { classroom = std::stoi(itCr->second.asString()); } catch (...) {}
                    }
                }

                std::optional<core::LabRoom> labRoom;
                auto itLr = slotVal.object.find("labRoom");
                if (itLr != slotVal.object.end() && !itLr->second.isNull()) {
                    labRoom = stringToLabRoom(itLr->second.asString());
                }

                core::Slot slot;
                slot.day = static_cast<core::Day>(day);
                slot.period = period - pOffset;
                slot.classroom = classroom;
                slot.room = labRoom;

                pSec->assignedSlots[bIdx] = slot;
            }
        }
        return ""; // Success
    } catch (const std::exception& e) {
        return std::string("JSON parse error: ") + e.what();
    }
}

}  // namespace io
