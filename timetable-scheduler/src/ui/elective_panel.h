#pragma once
#include <string>
#include "../elective/bundle_store.h"

namespace ui {

// Renders the complete Elective Compatibility Analyzer UI.
// Maintains its own internal state across frames.
// Call once per ImGui frame from the main window.
void renderElectivePanel(elective::BundleStore& store, const std::string& dataDir);

}  // namespace ui
