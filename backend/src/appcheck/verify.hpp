#pragma once

#include <cstdint>
#include <functional>
#include <string>
#include <vector>

namespace cashcage::appcheck {

enum class Verdict { Valid, Missing, Invalid };

struct Jwk {
    std::string kid, n, e;
};

// reason is one of: ok, missing, malformed, bad_alg, unknown_kid, bad_signature, bad_iss,
// bad_aud, expired, bad_sub, jwks_unavailable, verifier_error.
struct Result {
    Verdict verdict;
    std::string reason;
    std::string sub;
};

enum class Mode { Monitor, Enforce };

std::vector<Jwk> parseJwks(const std::string& json);

Result verifyToken(const std::string& token, const std::vector<Jwk>& keys, int64_t nowSeconds);

// Anything other than exactly "enforce" is Monitor.
Mode modeFromEnv(const char* value);

// Only Enforce refuses, and never for a failure that is ours (keys unreachable, verifier bug).
bool shouldRefuse(Mode mode, const Result& result);

// Runs the verifier; any exception becomes Invalid/verifier_error so a bug never costs a settlement.
Result safeVerify(const std::function<Result()>& verify);

}  // namespace cashcage::appcheck
