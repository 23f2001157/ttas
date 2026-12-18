#include "pdf_writer.h"
#include <algorithm>
#include <cstdio>
#include <fstream>

namespace io {

PdfWriter::PdfWriter(double w, double h) : pageWidth_(w), pageHeight_(h) {}

void PdfWriter::newPage() { pages_.push_back({}); }
void PdfWriter::setFontSize(double size) { fontSize_ = size; }
void PdfWriter::setBold(bool bold) { fontName_ = bold ? "F2" : "F1"; }

std::string PdfWriter::escape(const std::string& text) const {
    std::string out;
    for (char c : text) {
        if (c == '(' || c == ')' || c == '\\') out += '\\';
        out += c;
    }
    return out;
}

double PdfWriter::textWidthApprox(const std::string& text) const {
    return text.size() * fontSize_ * 0.5;  // rough average glyph width
}

void PdfWriter::drawText(double x, double yTop, const std::string& text) {
    if (pages_.empty()) newPage();
    double pdfY = pageHeight_ - yTop;
    pages_.back().content += "BT /" + fontName_ + " " + std::to_string(fontSize_) + " Tf " +
        std::to_string(x) + " " + std::to_string(pdfY) + " Td (" + escape(text) + ") Tj ET\n";
}

void PdfWriter::drawTextCentered(double xCenter, double yTop, const std::string& text) {
    drawText(xCenter - textWidthApprox(text) / 2.0, yTop, text);
}

void PdfWriter::drawRect(double x, double yTop, double w, double h) {
    if (pages_.empty()) newPage();
    double pdfY = pageHeight_ - yTop - h;
    pages_.back().content += std::to_string(x) + " " + std::to_string(pdfY) + " " +
        std::to_string(w) + " " + std::to_string(h) + " re S\n";
}

void PdfWriter::drawLine(double x1, double y1Top, double x2, double y2Top) {
    if (pages_.empty()) newPage();
    double py1 = pageHeight_ - y1Top;
    double py2 = pageHeight_ - y2Top;
    pages_.back().content += std::to_string(x1) + " " + std::to_string(py1) + " m " +
        std::to_string(x2) + " " + std::to_string(py2) + " l S\n";
}

bool PdfWriter::save(const std::string& path) {
    std::ofstream out(path, std::ios::binary);
    if (!out) return false;

    std::string pdf = "%PDF-1.4\n";
    std::vector<size_t> offsets;

    auto addObj = [&](int num, const std::string& body) {
        if (offsets.size() <= static_cast<size_t>(num)) offsets.resize(num + 1);
        offsets[num] = pdf.size();
        pdf += std::to_string(num) + " 0 obj\n" + body + "\nendobj\n";
    };

    const int catalogObj = 1, pagesObj = 2, fontRegular = 3, fontBold = 4;
    int numPages = static_cast<int>(pages_.size());

    std::string kids;
    for (int i = 0; i < numPages; ++i) kids += std::to_string(5 + 2 * i) + " 0 R ";

    addObj(catalogObj, "<< /Type /Catalog /Pages " + std::to_string(pagesObj) + " 0 R >>");
    addObj(pagesObj, "<< /Type /Pages /Kids [ " + kids + "] /Count " + std::to_string(numPages) + " >>");
    addObj(fontRegular, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
    addObj(fontBold, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");

    for (int i = 0; i < numPages; ++i) {
        int pageObj = 5 + 2 * i;
        int contentObj = 6 + 2 * i;
        std::string pageDict = "<< /Type /Page /Parent " + std::to_string(pagesObj) + " 0 R "
            "/MediaBox [0 0 " + std::to_string(static_cast<int>(pageWidth_)) + " " +
            std::to_string(static_cast<int>(pageHeight_)) + "] "
            "/Resources << /Font << /F1 " + std::to_string(fontRegular) + " 0 R "
            "/F2 " + std::to_string(fontBold) + " 0 R >> >> "
            "/Contents " + std::to_string(contentObj) + " 0 R >>";
        addObj(pageObj, pageDict);

        const std::string& stream = pages_[i].content;
        addObj(contentObj, "<< /Length " + std::to_string(stream.size()) + " >>\nstream\n" + stream + "\nendstream");
    }

    int maxObj = (numPages > 0) ? (5 + 2 * (numPages - 1) + 1) : fontBold;
    size_t xrefStart = pdf.size();

    pdf += "xref\n0 " + std::to_string(maxObj + 1) + "\n0000000000 65535 f \n";
    for (int i = 1; i <= maxObj; ++i) {
        char buf[32];
        std::snprintf(buf, sizeof(buf), "%010zu 00000 n \n", offsets[i]);
        pdf += buf;
    }
    pdf += "trailer\n<< /Size " + std::to_string(maxObj + 1) + " /Root " + std::to_string(catalogObj) + " 0 R >>\n";
    pdf += "startxref\n" + std::to_string(xrefStart) + "\n%%EOF";

    out.write(pdf.data(), static_cast<std::streamsize>(pdf.size()));
    return true;
}

}  // namespace io