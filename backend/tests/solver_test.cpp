// Plain-main checks for the settlement solver. Build: cmake -DBUILD_SOLVER_TESTS=ON, target solver_tests.
// Needs OR-Tools, so run it in the Docker builder image (see backend/CLAUDE.md).
#include <cmath>
#include <iostream>
#include <map>
#include <optional>
#include <string>
#include <vector>

#include "../src/solvers/milp_solver.hpp"

using namespace cashcage;

namespace {

int failures = 0;

void check(bool ok, const std::string& name) {
    if (!ok) {
        std::cerr << "FAIL: " << name << std::endl;
        ++failures;
    }
}

PlayerBalance bal(const std::string& name, double net) {
    return PlayerBalance{name, name, net < 0 ? -net : 0.0, net > 0 ? net : 0.0, net};
}

std::vector<PlayerBalance> table(const std::vector<std::pair<std::string, double>>& rows) {
    std::vector<PlayerBalance> out;
    for (const auto& r : rows) out.push_back(bal(r.first, r.second));
    return out;
}

bool netsEqual(const std::vector<PlayerBalance>& got, const std::vector<double>& want) {
    if (got.size() != want.size()) return false;
    for (size_t i = 0; i < got.size(); ++i) {
        if (std::abs(got[i].netBalance - want[i]) > 1e-9) {
            std::cerr << "  index " << i << ": got " << got[i].netBalance << ", want " << want[i] << std::endl;
            return false;
        }
    }
    return true;
}

// Every player's received-minus-paid equals `want` (by name, same order as `names`), and the list is non-empty.
bool sumsToBalances(const MILPResult& r, const std::vector<std::string>& names, const std::vector<double>& want) {
    if (r.settlements.empty()) {
        std::cerr << "  no settlements" << std::endl;
        return false;
    }
    std::map<std::string, double> net;
    for (const auto& s : r.settlements) {
        net[s.from] -= s.amount;
        net[s.to] += s.amount;
    }
    for (size_t i = 0; i < names.size(); ++i) {
        if (std::abs(net[names[i]] - want[i]) > 0.001) {
            std::cerr << "  " << names[i] << ": settled " << net[names[i]] << ", want " << want[i] << std::endl;
            return false;
        }
    }
    return true;
}

MILPResult solveExact(const std::vector<PlayerBalance>& balances) {
    return solveMILP(balances, std::nullopt, std::nullopt, 0.0, 2.5);
}

}  // namespace

int main() {
    // absorbCentResidual
    check(netsEqual(absorbCentResidual(table({{"A", 10.01}, {"B", -10.00}})), {10.00, -10.00}), "absorb_one_cent");
    check(netsEqual(absorbCentResidual(table({{"A", 10}, {"B", 10}, {"C", 10}, {"D", -30.01}})),
                    {10.01, 10, 10, -30.01}),
          "absorb_residual_first_tie");
    check(netsEqual(absorbCentResidual(table({{"A", 50}, {"B", -20}, {"C", -30}})), {50, -20, -30}),
          "absorb_balanced_unchanged");
    check(netsEqual(absorbCentResidual(table({{"A", -0.50}, {"B", 0.01}})), {-0.50, 0}), "absorb_no_winner");
    check(netsEqual(absorbCentResidual(table({{"A", 5.00}, {"B", -4.99}, {"C", -0.01}})), {4.99, -4.99, 0}),
          "one_cent_player_zeroed");

    // llround rounds half away from zero: 12.5 -> 13 and -12.5 -> -13 (the app port must match).
    check(netsEqual(absorbCentResidual(table({{"A", 0.125}, {"B", -0.125}})), {0.13, -0.13}), "absorb_negative_half");
    // Values too large for integer cents are left alone rather than overflowing llround.
    check(netsEqual(absorbCentResidual(table({{"A", 1e300}, {"B", -1e300}})), {1e300, -1e300}), "absorb_huge_unchanged");

    // solveMILP, Exact mode
    {
        auto r = solveExact(table({{"A", 10.01}, {"B", -10.00}}));
        check(sumsToBalances(r, {"A", "B"}, {10, -10}), "solve_one_cent");
        check(r.warnings.empty(), "solve_one_cent no warnings");
    }
    {
        auto r = solveExact(table({{"A", 10}, {"B", 10}, {"C", 10}, {"D", -30.03}}));
        check(sumsToBalances(r, {"A", "B", "C", "D"}, {10.01, 10, 10, -30.01}), "solve_residual");
        check(r.settlements.size() == 3, "solve_residual 3 settlements");
        check(r.warnings.size() == 1 && r.warnings[0].rfind("Balances adjusted by $0.03", 0) == 0,
              "solve_residual adjusted warning");
    }
    {
        // Spread gives 10.01 x7 and -70.10: 3 cents over, all absorbed by the first winner.
        auto r = solveExact(table({{"A", 10}, {"B", 10}, {"C", 10}, {"D", 10}, {"E", 10}, {"F", 10}, {"G", 10},
                                   {"H", -70.21}}));
        check(sumsToBalances(r, {"A", "B", "C", "D", "E", "F", "G", "H"},
                             {10.04, 10.01, 10.01, 10.01, 10.01, 10.01, 10.01, -70.10}),
              "multi_cent_residual");
    }
    {
        // Needs a 0.01 payment whose solved amount lands just under 0.01 (found by scanning 306 tables; 2 dropped it).
        auto r = solveExact(table({{"A", 1.98}, {"B", 2.63}, {"C", -1.97}, {"D", -2.64}}));
        check(sumsToBalances(r, {"A", "B", "C", "D"}, {1.98, 2.63, -1.97, -2.64}), "one_cent_payment_kept");
        check(r.settlements.size() == 3, "one_cent_payment_kept 3 settlements");
        bool hasCent = false;
        for (const auto& s : r.settlements) hasCent = hasCent || std::abs(s.amount - 0.01) < 1e-9;
        check(hasCent, "one_cent_payment_kept has a 0.01 payment");
    }

    // Rounded mode is untouched
    {
        auto r = solveMILP(table({{"A", 12}, {"B", -12}}), std::nullopt, std::nullopt, 5.0, 2.5);
        check(r.settlements.size() == 1 && r.settlements[0].from == "B" && r.settlements[0].to == "A" &&
                  std::abs(r.settlements[0].amount - 10) < 1e-9,
              "rounded_unchanged");
    }

    // bug-811: an imbalance equal to the tolerance passes even when float sums land a hair above it.
    // Nets are computed as cash-out minus buy-in (0.30 - 2.70 = -2.4000000000000004), as the app sends them.
    {
        auto r = solveMILP(table({{"A", 0.30 - 2.70}, {"B", -0.10}, {"C", 1.00}}),
                           std::nullopt, std::nullopt, 0.0, 1.5);
        check(!r.rejected, "at_tolerance_with_winner not rejected");
        check(!r.settlements.empty(), "at_tolerance_with_winner has settlements");
        bool exceeds = false;
        for (const auto& w : r.warnings) exceeds = exceeds || w.find("exceeds tolerance") != std::string::npos;
        check(!exceeds, "at_tolerance_with_winner no exceeds warning");
    }
    {
        auto r = solveMILP(table({{"A", 0.30 - 2.70}, {"B", -0.10}}), std::nullopt, std::nullopt, 5.0, 2.5);
        check(!r.rejected, "at_tolerance_no_winner not rejected");
        check(r.settlements.empty(), "at_tolerance_no_winner nothing to pay");
    }
    {
        auto r = solveMILP(table({{"A", -2.60}, {"B", 0.0}}), std::nullopt, std::nullopt, 5.0, 2.5);
        check(r.rejected, "over_tolerance rejected");
        check(r.settlements.empty(), "over_tolerance no settlements");
    }

    if (failures == 0) std::cout << "ALL PASS" << std::endl;
    return failures == 0 ? 0 : 1;
}
