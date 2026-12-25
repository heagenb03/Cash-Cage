#pragma once

#include <vector>
#include <optional>
#include <string>
#include "../models/types.hpp"

namespace cashcage {

struct MILPResult {
    std::vector<Settlement> settlements;
    std::vector<std::string> warnings;
    /** True when the imbalance step refused the table (over tolerance); the response says so as "rejected". */
    bool rejected = false;
};

/**
 * Exact-mode pre-solve step: balances become whole cents, any balance of 1 cent or less
 * becomes 0, and the first player with the strictly largest positive balance absorbs whatever
 * the total is off by, so the solver's equality constraints can hold. With nobody positive the
 * leftover stays.
 */
std::vector<PlayerBalance> absorbCentResidual(const std::vector<PlayerBalance>& balances);

MILPResult solveMILP(
    const std::vector<PlayerBalance>& balances,
    std::optional<int> maxTransfersPerPlayer = std::nullopt,
    std::optional<double> minTransferAmount = std::nullopt,
    std::optional<double> cashRoundingUnit = std::nullopt,
    std::optional<double> imbalanceTolerance = std::nullopt
);

}
