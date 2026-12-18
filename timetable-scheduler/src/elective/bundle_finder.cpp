#include "bundle_finder.h"
#include <algorithm>

namespace elective {

std::map<std::string, std::set<std::string>> buildCompatibilityGraph(
    const std::vector<PairOverlap>& pairs)
{
    std::map<std::string, std::set<std::string>> graph;
    for (const auto& p : pairs) {
        if (p.status == CompatStatus::Safe) {
            // Only add non-empty course names
            if (!p.courseA.empty() && !p.courseB.empty()) {
                graph[p.courseA].insert(p.courseB);
                graph[p.courseB].insert(p.courseA);
            }
        } else {
            // Ensure both nodes exist in graph even if not safe
            if (!p.courseA.empty()) graph.emplace(p.courseA, std::set<std::string>{});
            if (!p.courseB.empty()) graph.emplace(p.courseB, std::set<std::string>{});
        }
    }
    return graph;
}

// Internal Bron-Kerbosch with pivoting
static void bronKerbosch(
    std::set<std::string> R,
    std::set<std::string> P,
    std::set<std::string> X,
    const std::map<std::string, std::set<std::string>>& graph,
    std::vector<std::vector<std::string>>& cliques,
    int maxCliques)
{
    if (P.empty() && X.empty()) {
        if (R.size() >= 2) {
            std::vector<std::string> clique(R.begin(), R.end());
            std::sort(clique.begin(), clique.end());
            cliques.push_back(std::move(clique));
        }
        return;
    }
    if (static_cast<int>(cliques.size()) >= maxCliques) {
        return;
    }

    // Choose pivot u in P ∪ X to maximize |P ∩ N(u)|
    std::set<std::string> PuX;
    for (const auto& v : P) PuX.insert(v);
    for (const auto& v : X) PuX.insert(v);

    std::string pivot;
    std::size_t bestScore = 0;
    for (const auto& u : PuX) {
        auto it = graph.find(u);
        const std::set<std::string>& Nu = (it != graph.end()) ? it->second : PuX; // empty fallback
        std::size_t score = 0;
        for (const auto& p : P) {
            if (Nu.count(p)) ++score;
        }
        if (score >= bestScore) {
            bestScore = score;
            pivot = u;
        }
    }

    // Candidates: P - N(pivot), iterate in sorted order
    const std::set<std::string>& Npivot = [&]() -> const std::set<std::string>& {
        static const std::set<std::string> empty;
        auto it = graph.find(pivot);
        return (it != graph.end()) ? it->second : empty;
    }();

    std::vector<std::string> candidates;
    for (const auto& v : P) {
        if (!Npivot.count(v)) candidates.push_back(v);
    }
    // already sorted since P is a set

    for (const auto& v : candidates) {
        if (static_cast<int>(cliques.size()) >= maxCliques) break;

        const std::set<std::string>& Nv = [&]() -> const std::set<std::string>& {
            static const std::set<std::string> empty;
            auto it = graph.find(v);
            return (it != graph.end()) ? it->second : empty;
        }();

        // R ∪ {v}
        std::set<std::string> newR = R;
        newR.insert(v);

        // P ∩ N(v)
        std::set<std::string> newP;
        for (const auto& p : P) {
            if (Nv.count(p)) newP.insert(p);
        }

        // X ∩ N(v)
        std::set<std::string> newX;
        for (const auto& x : X) {
            if (Nv.count(x)) newX.insert(x);
        }

        bronKerbosch(newR, newP, newX, graph, cliques, maxCliques);

        P.erase(v);
        X.insert(v);
    }
}

std::vector<std::vector<std::string>> findCompatibleBundles(
    const std::map<std::string, std::set<std::string>>& graph,
    int maxCliques)
{
    std::set<std::string> P;
    for (const auto& kv : graph) {
        P.insert(kv.first);
    }

    std::vector<std::vector<std::string>> cliques;
    bronKerbosch({}, P, {}, graph, cliques, maxCliques);

    // Sort by size descending, then lexicographically
    std::sort(cliques.begin(), cliques.end(),
        [](const std::vector<std::string>& a, const std::vector<std::string>& b) {
            if (a.size() != b.size()) return a.size() > b.size();
            return a < b;
        });

    return cliques;
}

}  // namespace elective
