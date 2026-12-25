#include "milp_solver.hpp"
#include <ortools/linear_solver/linear_solver.h>
#include <algorithm>
#include <cstdint>
#include <map>
#include <cmath>
#include <cstdlib>
#include <iostream>
#include <sstream>
#include <iomanip>

namespace cashcage {

/**
 * CPU-second ceiling handed to CBC, in milliseconds.
 *
 * NOT wall-clock. CBC budgets CPU seconds, so the wall-clock cost of this value
 * depends on how much vCPU the Lambda has — which is set by MemorySize in
 * backend/template.yaml, NOT here:
 *
 *   1024MB ~= 0.58 vCPU  ->  5000 CPU-ms costs ~8.6s of wall clock
 *   1769MB  = 1.00 vCPU  ->  5000 CPU-ms costs ~5.0s of wall clock
 *
 * template.yaml is pinned at 1769MB so that 5s means 5s. LOWERING MemorySize
 * SILENTLY LENGTHENS EVERY SOLVE and will re-break 20-player games.
 *
 * The limit is also SOFT: CBC checks it at branch-and-bound nodes, so a solve can
 * overshoot. Measured overshoot at N=24 with a 15000ms limit: 18940ms (~4s).
 * The client's DEFAULT_TIMEOUT_MS must keep real margin over this, never match it.
 *
 * Measured on dev at 1769MB, seeds 1-3, full production request body: N=20 max
 * 5956ms, N=50 max 8393ms (outlier; ~6.0s typical). Raising this to 15000 was
 * tested and reverted — it gained 5 payments across 12 instances for a 15-19s
 * wait. The gap above N=20 is problem hardness, not budget.
 */
constexpr int64_t SOLVER_TIME_LIMIT_MS = 5000;

// Helper function to adjust balances for small imbalances
struct BalanceAdjustmentResult {
    std::vector<PlayerBalance> adjustedBalances;
    std::vector<std::string> warnings;
    bool success;
};

BalanceAdjustmentResult adjustBalancesForSolver(
    const std::vector<PlayerBalance>& balances,
    double tolerance
) {
    const double TOLERANCE = tolerance;
    const double ROUNDING_THRESHOLD = 0.01;

    BalanceAdjustmentResult result;
    result.success = true;

    // Calculate total imbalance
    double totalDebts = 0.0;
    double totalCredits = 0.0;

    for (const auto& balance : balances) {
        if (balance.netBalance < -ROUNDING_THRESHOLD) {
            totalDebts += std::abs(balance.netBalance);
        } else if (balance.netBalance > ROUNDING_THRESHOLD) {
            totalCredits += balance.netBalance;
        }
    }

    // Whole cents, so float noise (0.30 - 2.70 = -2.4000000000000004) cannot push an imbalance
    // equal to the tolerance over it; the app rounds the same way (bug-811).
    double imbalance = std::round((totalDebts - totalCredits) * 100.0) / 100.0;

    // If imbalance is within rounding error, no adjustment needed
    if (std::abs(imbalance) <= ROUNDING_THRESHOLD) {
        result.adjustedBalances = balances;
        return result;
    }

    // If imbalance exceeds tolerance, reject
    if (std::abs(imbalance) > TOLERANCE) {
        result.success = false;
        std::ostringstream oss;
        oss << "Game imbalance ($" << std::fixed << std::setprecision(2)
            << std::abs(imbalance) << ") exceeds tolerance ($" << TOLERANCE << ")";
        result.warnings.push_back(oss.str());
        return result;
    }

    // Distribute imbalance proportionally
    result.adjustedBalances = balances;

    // Calculate sum of absolute balances for proportional distribution
    double sumOfAbsBalances = 0.0;
    for (const auto& balance : balances) {
        if (std::abs(balance.netBalance) > ROUNDING_THRESHOLD) {
            sumOfAbsBalances += std::abs(balance.netBalance);
        }
    }

    if (sumOfAbsBalances > ROUNDING_THRESHOLD) {
        // Apply proportional adjustment
        for (auto& balance : result.adjustedBalances) {
            if (std::abs(balance.netBalance) > ROUNDING_THRESHOLD) {
                double proportion = std::abs(balance.netBalance) / sumOfAbsBalances;
                balance.netBalance += imbalance * proportion;
                // Round to 2 decimal places
                balance.netBalance = std::round(balance.netBalance * 100) / 100.0;
            }
        }

        // Add warning message
        std::ostringstream oss;
        oss << "Balances adjusted by $" << std::fixed << std::setprecision(2)
            << std::abs(imbalance) << " to resolve imbalance (distributed proportionally)";
        result.warnings.push_back(oss.str());
    }

    return result;
}

// Round balances to dollar increments, with biggest winner absorbing error
std::vector<PlayerBalance> roundBalancesToDollars(
    const std::vector<PlayerBalance>& balances,
    int increment = 5  // Round to $5 by default
) {
    const double ROUNDING_THRESHOLD = 0.01;
    std::vector<PlayerBalance> rounded = balances;

    // Round all balances to nearest increment
    for (auto& balance : rounded) {
        if (std::abs(balance.netBalance) > ROUNDING_THRESHOLD) {
            double roundedValue = std::round(balance.netBalance / increment) * increment;
            balance.netBalance = roundedValue;
        } else {
            balance.netBalance = 0.0;
        }
    }

    // Calculate rounding error
    double totalError = 0.0;
    for (const auto& balance : rounded) {
        totalError += balance.netBalance;
    }

    // If there's a rounding error, adjust the biggest winner
    if (std::abs(totalError) > ROUNDING_THRESHOLD) {
        // Find the player with the largest positive balance (biggest winner)
        size_t biggestWinnerIdx = 0;
        double maxWin = 0.0;

        for (size_t i = 0; i < rounded.size(); ++i) {
            if (rounded[i].netBalance > maxWin) {
                maxWin = rounded[i].netBalance;
                biggestWinnerIdx = i;
            }
        }

        // Adjust biggest winner to absorb the error
        if (maxWin > 0) {
            rounded[biggestWinnerIdx].netBalance -= totalError;
            // Round to nearest increment again
            rounded[biggestWinnerIdx].netBalance =
                std::round(rounded[biggestWinnerIdx].netBalance / increment) * increment;
        }
    }

    return rounded;
}

// Exact-mode counterpart of roundBalancesToDollars at the cent: the spread step rounds each share
// to the cent and can leave the total a few cents off, and a 1-cent mismatch skips the spread
// entirely. Either way the solver's equality rows could not all hold (finding 1.4). Works in
// integer cents so float noise around a single cent cannot skip it.
std::vector<PlayerBalance> absorbCentResidual(const std::vector<PlayerBalance>& balances) {
    std::vector<PlayerBalance> out = balances;
    // A public request can carry any double. Past ~1e13 the cent count no longer fits a long long
    // safely (llround overflow is undefined), and no real table is that large: leave it alone.
    for (const auto& b : out) {
        if (!(std::abs(b.netBalance) <= 1e13)) return out;
    }
    std::vector<long long> cents(out.size());
    long long residual = 0;
    for (size_t i = 0; i < out.size(); ++i) {
        long long c = std::llround(out[i].netBalance * 100);
        // The solver ignores balances within 1 cent of zero, so they must not count toward the residual.
        cents[i] = std::llabs(c) <= 1 ? 0 : c;
        residual += cents[i];
    }
    if (residual != 0) {
        long long maxWin = 0;
        size_t winner = out.size();
        for (size_t i = 0; i < out.size(); ++i) {
            if (cents[i] > maxWin) {
                maxWin = cents[i];
                winner = i;
            }
        }
        if (winner < out.size()) cents[winner] -= residual;
    }
    for (size_t i = 0; i < out.size(); ++i) {
        out[i].netBalance = static_cast<double>(cents[i]) / 100.0;
    }
    return out;
}

MILPResult solveMILP(
    const std::vector<PlayerBalance>& balances,
    std::optional<int> maxTransfersPerPlayer,
    std::optional<double> minTransferAmount,
    std::optional<double> cashRoundingUnit,
    std::optional<double> imbalanceTolerance
) {
    using namespace operations_research;

    MILPResult result;

    // Step 1: Adjust balances for imbalance if needed
    auto adjustmentResult = adjustBalancesForSolver(balances, imbalanceTolerance.value_or(2.50));

    if (!adjustmentResult.success) {
        result.warnings = adjustmentResult.warnings;
        result.rejected = true;
        return result;
    }

    result.warnings = adjustmentResult.warnings;

    // Step 2: Round to the requested cash unit for whole-bill payments.
    // unit <= 0 means "Exact" — skip rounding entirely (cent-precise transfers).
    const double unit = cashRoundingUnit.value_or(5.0);
    std::vector<PlayerBalance> roundedBalances;

    if (unit > 0.0) {
        roundedBalances = roundBalancesToDollars(
            adjustmentResult.adjustedBalances, static_cast<int>(unit));

        bool wasRounded = false;
        for (size_t i = 0; i < adjustmentResult.adjustedBalances.size(); ++i) {
            if (std::abs(adjustmentResult.adjustedBalances[i].netBalance -
                         roundedBalances[i].netBalance) > 0.01) {
                wasRounded = true;
                break;
            }
        }
        if (wasRounded) {
            std::ostringstream oss;
            oss << "Balances rounded to $" << static_cast<int>(unit)
                << " increments for easier cash payments";
            result.warnings.push_back(oss.str());
        }
    } else {
        // Exact: no unit rounding, but the leftover cents go to the biggest winner.
        roundedBalances = absorbCentResidual(adjustmentResult.adjustedBalances);
    }

    const auto& adjustedBalances = roundedBalances;

    // Separate debtors and creditors
    std::vector<int> debtorIdx, creditorIdx;
    for (size_t i = 0; i < adjustedBalances.size(); ++i) {
        if (adjustedBalances[i].netBalance < -0.01) {
            debtorIdx.push_back(i);
        } else if (adjustedBalances[i].netBalance > 0.01) {
            creditorIdx.push_back(i);
        }
    }

    // Handle edge cases
    if (debtorIdx.empty() || creditorIdx.empty()) {
        return result;
    }

    // Create solver
    std::unique_ptr<MPSolver> solver(MPSolver::CreateSolver("CBC"));
    if (!solver) {
        std::cerr << "Failed to create CBC solver" << std::endl;
        return result;
    }

    // Without this, CBC runs to PROVEN optimality: a hard table sailed past the client's
    // abort and its answer — usually already optimal, merely unproven — was thrown away in
    // favour of a strictly worse greedy one, while Lambda kept solving, billed, unheard.
    // The status check after Solve() already accepts FEASIBLE, which is exactly what CBC
    // returns when it stops on this limit holding an incumbent, so the limit is what makes
    // that pre-existing branch reachable at all.
    //
    // See SOLVER_TIME_LIMIT_MS above for why this is a CPU-second budget and why it only
    // means 5 seconds at MemorySize: 1769.
    solver->set_time_limit(SOLVER_TIME_LIMIT_MS);

    // Variables: x[d][c] = amount debtor d pays creditor c
    // Variables: y[d][c] = binary indicator
    std::map<std::pair<int, int>, MPVariable*> x, y;

    // Per-pair big-M. A single transfer can never exceed either endpoint's own
    // balance: every x is non-negative and both the debtor and creditor rows are
    // equalities, so x[d][c] <= debt_d and x[d][c] <= credit_c simultaneously.
    // min(debt_d, credit_c) is therefore valid — it cuts no integer-feasible
    // solution — and vastly tighter than the previous M = sum of ALL debts, under
    // which the LP relaxation could set y = x/M ~ 0 and hand branch-and-bound a
    // near-vacuous lower bound on the objective.
    auto pairCap = [&](int d, int c) {
        return std::min(std::abs(adjustedBalances[d].netBalance),
                        adjustedBalances[c].netBalance);
    };

    // Create variables
    for (int d : debtorIdx) {
        for (int c : creditorIdx) {
            x[{d, c}] = solver->MakeNumVar(
                0, pairCap(d, c),
                "x_" + std::to_string(d) + "_" + std::to_string(c)
            );
            y[{d, c}] = solver->MakeBoolVar(
                "y_" + std::to_string(d) + "_" + std::to_string(c)
            );
        }
    }

    // Constraints: each debtor pays exactly their debt
    for (int d : debtorIdx) {
        double debt = std::abs(adjustedBalances[d].netBalance);
        MPConstraint* ct = solver->MakeRowConstraint(debt, debt);
        for (int c : creditorIdx) {
            ct->SetCoefficient(x[{d, c}], 1);
        }
    }

    // Constraints: each creditor receives exactly their credit
    for (int c : creditorIdx) {
        double credit = adjustedBalances[c].netBalance;
        MPConstraint* ct = solver->MakeRowConstraint(credit, credit);
        for (int d : debtorIdx) {
            ct->SetCoefficient(x[{d, c}], 1);
        }
    }

    // Linking constraints: x[d][c] <= M[d][c] * y[d][c]
    for (int d : debtorIdx) {
        for (int c : creditorIdx) {
            MPConstraint* ct = solver->MakeRowConstraint(
                -solver->infinity(), 0
            );
            ct->SetCoefficient(x[{d, c}], 1);
            ct->SetCoefficient(y[{d, c}], -pairCap(d, c));
        }
    }

    // Optional: min transfer amount constraint
    if (minTransferAmount.has_value() && *minTransferAmount > 0.01) {
        for (int d : debtorIdx) {
            for (int c : creditorIdx) {
                MPConstraint* ct = solver->MakeRowConstraint(
                    0, solver->infinity()
                );
                ct->SetCoefficient(x[{d, c}], 1);
                ct->SetCoefficient(y[{d, c}], -*minTransferAmount);
            }
        }
    }

    // Optional: max transfers per player
    if (maxTransfersPerPlayer.has_value() && *maxTransfersPerPlayer > 0) {
        // Max transfers from each debtor
        for (int d : debtorIdx) {
            MPConstraint* ct = solver->MakeRowConstraint(0, *maxTransfersPerPlayer);
            for (int c : creditorIdx) {
                ct->SetCoefficient(y[{d, c}], 1);
            }
        }
        // Max transfers to each creditor
        for (int c : creditorIdx) {
            MPConstraint* ct = solver->MakeRowConstraint(0, *maxTransfersPerPlayer);
            for (int d : debtorIdx) {
                ct->SetCoefficient(y[{d, c}], 1);
            }
        }
    }

    // Objective: minimize number of transfers
    MPObjective* objective = solver->MutableObjective();
    for (int d : debtorIdx) {
        for (int c : creditorIdx) {
            objective->SetCoefficient(y[{d, c}], 1);
        }
    }
    objective->SetMinimization();

    // Solve
    const MPSolver::ResultStatus result_status = solver->Solve();

    if (result_status != MPSolver::OPTIMAL &&
        result_status != MPSolver::FEASIBLE) {
        std::cerr << "No solution found. Status: " << result_status << std::endl;
        return result;
    }

    // Extract results
    for (int d : debtorIdx) {
        for (int c : creditorIdx) {
            double amount = x[{d, c}]->solution_value();
            // Half a cent, not 0.01: a 1-cent payment can solve to 0.00999... and must be kept.
            if (amount > 0.005) {
                result.settlements.push_back({
                    adjustedBalances[d].playerName,
                    adjustedBalances[c].playerName,
                    std::round(amount * 100) / 100.0
                });
            }
        }
    }

    return result;
}

}
