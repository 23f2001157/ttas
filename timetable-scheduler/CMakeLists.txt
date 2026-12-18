cmake_minimum_required(VERSION 3.20)
project(timetable_scheduler CXX C)

if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type" FORCE)
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

include(FetchContent)

# ---- SDL3 ----
FetchContent_Declare(
    SDL3
    GIT_REPOSITORY https://github.com/libsdl-org/SDL.git
    GIT_TAG release-3.2.10
    GIT_SHALLOW TRUE
)
FetchContent_MakeAvailable(SDL3)

# ---- Dear ImGui (no CMakeLists of its own, so we build it as a small static lib) ----
FetchContent_Declare(
    imgui
    GIT_REPOSITORY https://github.com/ocornut/imgui.git
    GIT_TAG docking
    GIT_SHALLOW TRUE
)
FetchContent_MakeAvailable(imgui)

add_library(imgui STATIC
    ${imgui_SOURCE_DIR}/imgui.cpp
    ${imgui_SOURCE_DIR}/imgui_draw.cpp
    ${imgui_SOURCE_DIR}/imgui_tables.cpp
    ${imgui_SOURCE_DIR}/imgui_widgets.cpp
    ${imgui_SOURCE_DIR}/imgui_demo.cpp
    ${imgui_SOURCE_DIR}/backends/imgui_impl_sdl3.cpp
    ${imgui_SOURCE_DIR}/backends/imgui_impl_sdlrenderer3.cpp
)
target_include_directories(imgui PUBLIC
    ${imgui_SOURCE_DIR}
    ${imgui_SOURCE_DIR}/backends
)
target_link_libraries(imgui PUBLIC SDL3::SDL3)

# ---- PDFGen (single-file C library, used by the "Save Timetable" PDF
# export feature — src/io/pdf_export.cpp). Public-domain, no external
# dependencies of its own. Pinned to master since there's no versioned
# release tag; pin to a specific commit if you want fully reproducible
# builds. ----
FetchContent_Declare(
    pdfgen
    GIT_REPOSITORY https://github.com/AndreRenaud/PDFGen.git
    GIT_TAG master
    GIT_SHALLOW TRUE
)
FetchContent_MakeAvailable(pdfgen)

add_library(pdfgen STATIC ${pdfgen_SOURCE_DIR}/pdfgen.c)
target_include_directories(pdfgen PUBLIC ${pdfgen_SOURCE_DIR})

# ---- Elective analyzer C++ library (pure logic, no UI/SDL deps) ----
add_library(elective_core STATIC
    src/elective/overlap_engine.cpp
    src/elective/bundle_finder.cpp
    src/elective/bundle_store.cpp
    src/elective/elective_io.cpp
    src/validator/timetable_validator.cpp
)
target_include_directories(elective_core PUBLIC src)
target_compile_features(elective_core PUBLIC cxx_std_20)

enable_testing()

add_executable(test_constraints
    tests/test_constraints.cpp
    src/core/dataset.cpp
    src/prep/section_builder.cpp
    src/solver/constraints.cpp
)
target_include_directories(test_constraints PRIVATE src)
add_test(NAME test_constraints COMMAND test_constraints)

add_executable(test_hours_derivation
    tests/test_hours_derivation.cpp
    src/prep/section_builder.cpp
)
target_include_directories(test_hours_derivation PRIVATE src)
add_test(NAME test_hours_derivation COMMAND test_hours_derivation)

# ---- Elective analyzer unit tests (no SDL/UI deps) ----
add_executable(test_elective_analyzer
    tests/test_elective_analyzer.cpp
    src/core/dataset.cpp
    src/solver/csp.cpp
    src/solver/constraints.cpp
)
target_link_libraries(test_elective_analyzer PRIVATE elective_core)
target_include_directories(test_elective_analyzer PRIVATE src)
add_test(NAME test_elective_analyzer COMMAND test_elective_analyzer)

# ---- Engine robustness regression tests (loader integrity, JSON decoding,
# validator/solver intra-section overlap, atomic approvals save) ----
add_executable(test_robustness
    tests/test_robustness.cpp
    src/core/dataset.cpp
    src/prep/section_builder.cpp
    src/io/json_loader.cpp
    src/solver/constraints.cpp
)
target_link_libraries(test_robustness PRIVATE elective_core)
target_include_directories(test_robustness PRIVATE src)
add_test(NAME test_robustness COMMAND test_robustness)

# ---- Headless Scheduler CLI (no SDL3/ImGui deps) ----
add_executable(timetable_cli
    src/cli/main_cli.cpp
    src/core/dataset.cpp
    src/prep/section_builder.cpp
    src/io/json_loader.cpp
    src/io/timetable_json.cpp
    src/io/pdf_writer.cpp
    src/io/timetable_pdf_export.cpp
    src/solver/constraints.cpp
    src/solver/csp.cpp
)
target_link_libraries(timetable_cli PRIVATE pdfgen elective_core)
target_include_directories(timetable_cli PRIVATE src)

# ---- app sources (grows as we add subsystems) ----
add_executable(timetable_scheduler
    src/main.cpp
    src/core/dataset.cpp
    src/prep/section_builder.cpp
    src/io/json_loader.cpp
    src/io/timetable_json.cpp
    src/solver/constraints.cpp
    src/solver/csp.cpp
    src/ui/grid_view.cpp
    src/ui/elective_panel.cpp
    src/io/pdf_writer.cpp
    src/io/timetable_pdf_export.cpp
)

target_link_libraries(timetable_scheduler PRIVATE SDL3::SDL3 imgui pdfgen elective_core)
target_include_directories(timetable_scheduler PRIVATE src)