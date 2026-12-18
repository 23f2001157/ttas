#pragma once
#include <string>
#include <vector>

namespace io {

// Minimal single-purpose PDF writer: text (built-in Helvetica/Helvetica-
// Bold, no font embedding needed) and stroked rectangles/lines, multiple
// pages. Not a general PDF library — just enough to lay out the
// timetable grid pages.
class PdfWriter {
public:
    PdfWriter(double pageWidthPt, double pageHeightPt);

    void newPage();
    void setFontSize(double size);
    void setBold(bool bold);

    // (x, y) measured from the TOP-LEFT of the page, in points — matches
    // how you'd normally think about laying out a table top-down.
    void drawText(double x, double y, const std::string& text);
    void drawTextCentered(double xCenter, double y, const std::string& text);
    void drawRect(double x, double y, double w, double h);
    void drawLine(double x1, double y1, double x2, double y2);

    bool save(const std::string& path);

private:
    struct PageData { std::string content; };

    double pageWidth_;
    double pageHeight_;
    double fontSize_ = 9.0;
    std::string fontName_ = "F1";
    std::vector<PageData> pages_;

    std::string escape(const std::string& text) const;
    double textWidthApprox(const std::string& text) const;
};

}  // namespace io