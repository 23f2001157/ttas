#pragma once
#include <cstdint>
#include <string>

// Shared, header-only JSON string-literal decoder used by every hand-rolled
// JSON reader in the engine (dataset loader, timetable loader, elective store).
//
// The Python ingest pipeline writes JSON with Python's default
// ensure_ascii=True, so any non-ASCII character (an accented faculty name, an
// en dash in a course title, ...) reaches the engine as a \uXXXX escape
// (surrogate pairs for characters above U+FFFF). The readers must decode these
// to UTF-8, otherwise "José" silently becomes "Josu00e9" and no longer matches
// the same name coming from another file.
namespace jsonstr {

inline void appendUtf8(std::string& out, uint32_t cp) {
    if (cp < 0x80) {
        out += static_cast<char>(cp);
    } else if (cp < 0x800) {
        out += static_cast<char>(0xC0 | (cp >> 6));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    } else if (cp < 0x10000) {
        out += static_cast<char>(0xE0 | (cp >> 12));
        out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    } else {
        out += static_cast<char>(0xF0 | (cp >> 18));
        out += static_cast<char>(0x80 | ((cp >> 12) & 0x3F));
        out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
    }
}

// Reads exactly four hex digits at text[pos..pos+4). Returns false if absent.
inline bool readHex4(const std::string& text, size_t pos, uint32_t& value) {
    if (pos + 4 > text.size()) return false;
    uint32_t v = 0;
    for (size_t i = 0; i < 4; ++i) {
        char c = text[pos + i];
        v <<= 4;
        if (c >= '0' && c <= '9') v |= static_cast<uint32_t>(c - '0');
        else if (c >= 'a' && c <= 'f') v |= static_cast<uint32_t>(c - 'a' + 10);
        else if (c >= 'A' && c <= 'F') v |= static_cast<uint32_t>(c - 'A' + 10);
        else return false;
    }
    value = v;
    return true;
}

// Decodes the string literal whose opening quote is at text[pos]. On success
// returns true, stores the decoded UTF-8 text in `out` and leaves `pos` just
// past the closing quote. Returns false (pos unspecified) if the literal is
// unterminated.
inline bool decodeAt(const std::string& text, size_t& pos, std::string& out) {
    out.clear();
    if (pos >= text.size() || text[pos] != '"') return false;
    ++pos;
    while (pos < text.size()) {
        char c = text[pos++];
        if (c == '"') return true;
        if (c != '\\') {
            out += c;
            continue;
        }
        if (pos >= text.size()) return false;
        char esc = text[pos++];
        switch (esc) {
            case 'n': out += '\n'; break;
            case 't': out += '\t'; break;
            case 'r': out += '\r'; break;
            case 'b': out += '\b'; break;
            case 'f': out += '\f'; break;
            case 'u': {
                uint32_t cp = 0;
                if (!readHex4(text, pos, cp)) { out += 'u'; break; }  // malformed: keep literally
                pos += 4;
                if (cp >= 0xD800 && cp <= 0xDBFF) {
                    uint32_t low = 0;
                    if (pos + 1 < text.size() && text[pos] == '\\' && text[pos + 1] == 'u' &&
                        readHex4(text, pos + 2, low) && low >= 0xDC00 && low <= 0xDFFF) {
                        pos += 6;
                        cp = 0x10000 + ((cp - 0xD800) << 10) + (low - 0xDC00);
                    } else {
                        cp = 0xFFFD;  // lone high surrogate
                    }
                } else if (cp >= 0xDC00 && cp <= 0xDFFF) {
                    cp = 0xFFFD;  // lone low surrogate
                }
                appendUtf8(out, cp);
                break;
            }
            default: out += esc; break;  // covers \" \\ \/
        }
    }
    return false;
}

}  // namespace jsonstr
