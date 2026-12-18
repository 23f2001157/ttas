#include "json_loader.h"
#include <cctype>
#include <fstream>
#include <sstream>
#include <stdexcept>
#include <unordered_map>
#include "../prep/section_builder.h"
#include "json_string.h"

// Minimal hand-rolled JSON reader, scoped tightly to the exact flat shape
// normalize.py emits: an object of arrays of flat objects, string/int/
// null values only, no nesting beyond that. Not a general JSON parser —
// if the schema grows real nesting later, swap this for nlohmann::json.
namespace io {
namespace {

struct JsonValue;
using JsonObject = std::unordered_map<std::string, JsonValue>;

struct JsonValue {
    enum class Kind { Null, Bool, Number, String, Array, Object } kind = Kind::Null;
    double number = 0;
    std::string str;
    std::vector<JsonValue> array;
    JsonObject object;

    bool isNull() const { return kind == Kind::Null; }
    bool asBool() const { return number != 0; }
    int asInt() const { return static_cast<int>(number); }
    const std::string& asString() const { return str; }
};

class JsonParser {
public:
    explicit JsonParser(const std::string& text) : text_(text) {}

    JsonValue parse() {
        skipWhitespace();
        JsonValue v = parseValue();
        skipWhitespace();
        if (pos_ != text_.size()) {
            throw std::runtime_error("json_loader: unexpected trailing content at pos " + std::to_string(pos_));
        }
        return v;
    }

private:
    const std::string& text_;
    size_t pos_ = 0;

    char peek() const {
        if (pos_ >= text_.size()) throw std::runtime_error("json_loader: unexpected end of input");
        return text_[pos_];
    }

    void skipWhitespace() {
        while (pos_ < text_.size() && std::isspace(static_cast<unsigned char>(text_[pos_]))) ++pos_;
    }

    void expect(char c) {
        if (peek() != c) {
            throw std::runtime_error(std::string("json_loader: expected '") + c + "' at pos " + std::to_string(pos_));
        }
        ++pos_;
    }

    JsonValue parseValue() {
        skipWhitespace();
        char c = peek();
        if (c == '{') return parseObject();
        if (c == '[') return parseArray();
        if (c == '"') return parseString();
        if (c == 't' || c == 'f') return parseBool();
        if (c == 'n') return parseNull();
        return parseNumber();
    }

    JsonValue parseObject() {
        JsonValue v;
        v.kind = JsonValue::Kind::Object;
        expect('{');
        skipWhitespace();
        if (peek() == '}') { ++pos_; return v; }
        while (true) {
            skipWhitespace();
            JsonValue key = parseString();
            skipWhitespace();
            expect(':');
            JsonValue val = parseValue();
            v.object[key.str] = std::move(val);
            skipWhitespace();
            if (peek() == ',') { ++pos_; continue; }
            expect('}');
            break;
        }
        return v;
    }

    JsonValue parseArray() {
        JsonValue v;
        v.kind = JsonValue::Kind::Array;
        expect('[');
        skipWhitespace();
        if (peek() == ']') { ++pos_; return v; }
        while (true) {
            v.array.push_back(parseValue());
            skipWhitespace();
            if (peek() == ',') { ++pos_; continue; }
            expect(']');
            break;
        }
        return v;
    }

    JsonValue parseString() {
        JsonValue v;
        v.kind = JsonValue::Kind::String;
        if (peek() != '"') {
            throw std::runtime_error("json_loader: expected '\"' at pos " + std::to_string(pos_));
        }
        if (!jsonstr::decodeAt(text_, pos_, v.str)) {
            throw std::runtime_error("json_loader: unterminated string");
        }
        return v;
    }

    JsonValue parseBool() {
        JsonValue v;
        v.kind = JsonValue::Kind::Bool;
        if (text_.compare(pos_, 4, "true") == 0) { v.number = 1; pos_ += 4; }
        else if (text_.compare(pos_, 5, "false") == 0) { v.number = 0; pos_ += 5; }
        else throw std::runtime_error("json_loader: invalid literal at pos " + std::to_string(pos_));
        return v;
    }

    JsonValue parseNull() {
        JsonValue v;
        v.kind = JsonValue::Kind::Null;
        if (text_.compare(pos_, 4, "null") != 0) {
            throw std::runtime_error("json_loader: invalid literal at pos " + std::to_string(pos_));
        }
        pos_ += 4;
        return v;
    }

    JsonValue parseNumber() {
        JsonValue v;
        v.kind = JsonValue::Kind::Number;
        size_t start = pos_;
        if (peek() == '-') ++pos_;
        while (pos_ < text_.size() && (std::isdigit(static_cast<unsigned char>(text_[pos_])) || text_[pos_] == '.')) ++pos_;
        if (pos_ < text_.size() && (text_[pos_] == 'e' || text_[pos_] == 'E')) {
            ++pos_;
            if (pos_ < text_.size() && (text_[pos_] == '+' || text_[pos_] == '-')) ++pos_;
            while (pos_ < text_.size() && std::isdigit(static_cast<unsigned char>(text_[pos_]))) ++pos_;
        }
        try {
            v.number = std::stod(text_.substr(start, pos_ - start));
        } catch (const std::exception&) {
            throw std::runtime_error("json_loader: invalid number at pos " + std::to_string(start));
        }
        return v;
    }
};

std::string readFile(const std::string& path) {
    std::ifstream file(path);
    if (!file) throw std::runtime_error("json_loader: could not open " + path);
    std::ostringstream ss;
    ss << file.rdbuf();
    return ss.str();
}

core::CourseType parseCourseType(const std::string& s) {
    if (s == "Theory") return core::CourseType::Theory;
    if (s == "TheoryIntLab") return core::CourseType::TheoryIntLab;
    if (s == "Lab") return core::CourseType::Lab;
    throw std::runtime_error("json_loader: unknown course type '" + s + "'");
}

core::RoomRequirement parseRoomRequirement(const std::string& s) {
    if (s == "Ground") return core::RoomRequirement::Ground;
    if (s == "First") return core::RoomRequirement::First;
    if (s == "Second") return core::RoomRequirement::Second;
    if (s == "Third") return core::RoomRequirement::Third;
    if (s == "Class" || s == "Classroom") return core::RoomRequirement::Class;
    return core::RoomRequirement::Any;
}

}  // namespace

namespace {
core::Dataset loadDatasetUnchecked(const std::string& jsonPath) {
    std::string text = readFile(jsonPath);
    JsonParser parser(text);
    JsonValue root = parser.parse();

    if (root.kind != JsonValue::Kind::Object) {
        throw std::runtime_error("json_loader: root is not an object");
    }

    core::Dataset dataset;
    if (root.object.count("classroomCount") && !root.object.at("classroomCount").isNull()) {
        dataset.classroomCount = root.object.at("classroomCount").asInt();
    } else {
        dataset.classroomCount = 5;
    }
    if (root.object.count("classroomCapacity") && !root.object.at("classroomCapacity").isNull()) {
        dataset.classroomCapacity = root.object.at("classroomCapacity").asInt();
    } else {
        dataset.classroomCapacity = 80;
    }

    // --- individual rooms ---
    if (root.object.count("rooms") && root.object.at("rooms").kind == JsonValue::Kind::Array) {
        for (const auto& rVal : root.object.at("rooms").array) {
            if (rVal.kind != JsonValue::Kind::Object) continue;
            core::Room r;
            r.id = rVal.object.at("id").asString();
            r.name = rVal.object.count("name") && !rVal.object.at("name").isNull()
                         ? rVal.object.at("name").asString()
                         : r.id;
            r.kind = rVal.object.at("kind").asString();
            if (rVal.object.count("labType") && !rVal.object.at("labType").isNull()) {
                r.labType = rVal.object.at("labType").asString();
            }
            if (rVal.object.count("capacity") && !rVal.object.at("capacity").isNull()) {
                r.capacity = rVal.object.at("capacity").asInt();
            } else {
                r.capacity = (r.kind == "lab" ? 60 : 80);
            }
            if (rVal.object.count("available") && !rVal.object.at("available").isNull()) {
                r.available = rVal.object.at("available").asBool();
            } else {
                r.available = true;
            }
            if (rVal.object.count("source") && !rVal.object.at("source").isNull()) {
                r.source = rVal.object.at("source").asString();
            } else {
                r.source = "default";
            }
            dataset.addRoom(r);
        }
    } else {
        // Synthesize default individual rooms based on classroomCount and 4 labs
        int cCount = dataset.classroomCount > 0 ? dataset.classroomCount : 5;
        int cCap = dataset.classroomCapacity > 0 ? dataset.classroomCapacity : 80;
        for (int c = 0; c < cCount; ++c) {
            core::Room r;
            r.id = "Classroom " + std::to_string(c);
            r.name = "Classroom " + std::to_string(c);
            r.kind = "classroom";
            r.capacity = cCap;
            r.available = true;
            r.source = "default";
            dataset.addRoom(r);
        }
        dataset.addRoom(core::Room{"Ground Lab", "Ground Lab", "lab", "Ground", 100, true, "source"});
        dataset.addRoom(core::Room{"First Lab", "First Lab", "lab", "First", 36, true, "source"});
        dataset.addRoom(core::Room{"Second Lab", "Second Lab", "lab", "Second", 100, true, "source"});
        dataset.addRoom(core::Room{"Third Lab", "Third Lab", "lab", "Third", 100, true, "source"});
    }
    dataset.classroomCount = static_cast<int>(dataset.classroomCountActual());

    // --- courses ---
    // Maps the normalized JSON's integer course id -> the Course object,
    // so offerings (which reference courseId) can look it up when
    // building Sections below.
    std::unordered_map<int, core::Course> coursesById;
    for (const auto& c : root.object.at("courses").array) {
        core::Course course;
        course.id = c.object.at("id").asInt();
        course.code = c.object.at("code").isNull() ? "" : c.object.at("code").asString();
        course.name = c.object.at("name").asString();
        course.type = parseCourseType(c.object.at("type").asString());
        course.theoryHours = c.object.at("theoryHours").asInt();
        course.labHours = c.object.at("labHours").asInt();
        course.requiredRoom = parseRoomRequirement(c.object.at("requiredRoom").asString());
        coursesById[course.id] = course;
        dataset.addCourse(course);
    }

    // --- staff ---
    for (const auto& s : root.object.at("staff").array) {
        core::Staff staffMember;
        staffMember.id = s.object.at("id").asInt();
        staffMember.name = s.object.at("name").asString();
        dataset.addStaff(staffMember);
    }

    // --- batches ---
    for (const auto& b : root.object.at("batches").array) {
        core::Batch batch;
        batch.id = b.object.at("id").asInt();
        batch.label = b.object.at("label").asString();
        const auto& semField = b.object.at("semester");
        batch.semester = semField.isNull() ? -1 : semField.asInt();
        batch.studentCount = b.object.at("studentCount").asInt();
        const auto& parent = b.object.at("parentId");
        if (!parent.isNull()) batch.parentId = parent.asInt();
        for (const auto& cid : b.object.at("contributingBatchIds").array) {
            batch.contributingBatchIds.push_back(cid.asInt());
        }
        dataset.addBatch(batch);
    }

    // --- referential integrity (a dangling id would otherwise abort the
    // process later with an uncaught std::out_of_range, and a parentId cycle
    // would hang Dataset::rootBatch forever) ---
    {
        std::unordered_map<int, const core::Batch*> batchesById;
        for (const auto& b : dataset.batches()) {
            if (!batchesById.emplace(b.id, &b).second) {
                throw std::runtime_error("json_loader: duplicate batch id " + std::to_string(b.id));
            }
        }
        std::unordered_map<int, bool> staffIds;
        for (const auto& st : dataset.staffList()) {
            if (!staffIds.emplace(st.id, true).second) {
                throw std::runtime_error("json_loader: duplicate staff id " + std::to_string(st.id));
            }
        }
        if (coursesById.size() != dataset.courses().size()) {
            throw std::runtime_error("json_loader: duplicate course id");
        }
        for (const auto& b : dataset.batches()) {
            if (b.parentId.has_value() && !batchesById.count(*b.parentId)) {
                throw std::runtime_error("json_loader: batch " + std::to_string(b.id) +
                                         " references unknown parentId " + std::to_string(*b.parentId));
            }
            for (int cid : b.contributingBatchIds) {
                if (!batchesById.count(cid)) {
                    throw std::runtime_error("json_loader: batch " + std::to_string(b.id) +
                                             " references unknown contributing batch " + std::to_string(cid));
                }
            }
            // Walk the parent chain with a step bound: more steps than batches means a cycle.
            size_t steps = 0;
            const core::Batch* cur = &b;
            while (cur->parentId.has_value()) {
                if (++steps > batchesById.size()) {
                    throw std::runtime_error("json_loader: batch " + std::to_string(b.id) +
                                             " has a cyclic parentId chain");
                }
                cur = batchesById.at(*cur->parentId);
            }
        }
        auto requireStaff = [&](const JsonValue& field, const char* what) {
            if (field.isNull()) return;
            if (!staffIds.count(field.asInt())) {
                throw std::runtime_error(std::string("json_loader: offering references unknown ") + what + " " +
                                         std::to_string(field.asInt()));
            }
        };
        for (const auto& o : root.object.at("offerings").array) {
            int courseId = o.object.at("courseId").asInt();
            int batchId = o.object.at("batchId").asInt();
            if (!coursesById.count(courseId)) {
                throw std::runtime_error("json_loader: offering references unknown courseId " + std::to_string(courseId));
            }
            if (!batchesById.count(batchId)) {
                throw std::runtime_error("json_loader: offering references unknown batchId " + std::to_string(batchId));
            }
            requireStaff(o.object.at("staffId"), "staffId");
            requireStaff(o.object.at("labFacultyId"), "labFacultyId");
            requireStaff(o.object.at("labAssistantId"), "labAssistantId");
        }
    }

    // --- offerings -> Sections ---
    int nextSectionId = 1;
    for (const auto& o : root.object.at("offerings").array) {
        int courseId = o.object.at("courseId").asInt();
        int batchId = o.object.at("batchId").asInt();
        const auto& staffField = o.object.at("staffId");
        int staffId = staffField.isNull() ? -1 : staffField.asInt();  // -1 = unassigned staff

        const auto& course = coursesById.at(courseId);
        const auto& labFacultyField = o.object.at("labFacultyId");
        int labFacultyId = labFacultyField.isNull() ? -1 : labFacultyField.asInt();
        const auto& labAsstField = o.object.at("labAssistantId");
        int labAssistantId = labAsstField.isNull() ? -1 : labAsstField.asInt();
        core::Section section = prep::buildSection(nextSectionId++, course, batchId, staffId, labFacultyId, labAssistantId);
        dataset.addSection(section);
    }

    return dataset;
}
}  // namespace

core::Dataset loadDataset(const std::string& jsonPath) {
    try {
        return loadDatasetUnchecked(jsonPath);
    } catch (const std::out_of_range&) {
        // unordered_map::at on a required key that the dataset file lacks.
        throw std::runtime_error("json_loader: dataset is missing a required field or has a malformed record");
    }
}

}  // namespace io