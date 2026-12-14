#pragma once

#include <string>
#include <vector>
#include <optional>
#include <cstddef>

namespace cashcage {

// Largest balances array /settlements/optimal will solve. The app sends at most 50 and the
// Firestore rule caps a game at 100 players; anything bigger is refused before the solver runs
// (2026-11-17 probe scan sent a request that ran to the 30 s timeout).
constexpr std::size_t MAX_SETTLEMENT_BALANCES = 100;

struct PlayerBalance {
    std::string playerId;
    std::string playerName;
    double totalBuyins;
    double totalCashouts;
    double netBalance;
};

struct Settlement {
    std::string from;
    std::string to;
    double amount;
};

struct SettlementRequest {
    std::vector<PlayerBalance> balances;
    std::optional<int> maxTransfersPerPlayer;
    std::optional<double> minTransferAmount;
    std::optional<double> cashRoundingUnit;
    std::optional<double> imbalanceTolerance;
};

struct SettlementResponse {
    std::vector<Settlement> settlements;
    std::string algorithm;
    std::string generatedAt;
    std::string requestId;
    std::vector<std::string> warnings;
};

}
