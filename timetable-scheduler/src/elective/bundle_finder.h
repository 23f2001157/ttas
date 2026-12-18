#pragma once
#include <map>
#include <set>
#include <string>
#include <vector>
#include "enrollment_types.h"

namespace elective {

// Build adjacency: course -> set of Safe-compatible courses.
std::map<std::string, std::set<std::string>> buildCompatibilityGraph(
    const std::vector<PairOverlap>& pairs);

// Bron-Kerbosch maximal clique enumeration.
// Returns all maximal cliques of size >= 2 where every pair is Safe.
// Truncated at maxCliques to prevent runaway on large inputs.
std::vector<std::vector<std::string>> findCompatibleBundles(
    const std::map<std::string, std::set<std::string>>& graph,
    int maxCliques = 500);

}  // namespace elective
