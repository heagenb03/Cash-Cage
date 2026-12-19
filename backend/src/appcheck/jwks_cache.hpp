#pragma once

#include <cstdint>
#include <functional>
#include <string>
#include <vector>

#include "verify.hpp"

namespace cashcage::appcheck {

// curl limits for one JWKS fetch. stage is only logged.
struct FetchLimits {
    long connectMs;
    long totalMs;
    const char* stage;  // "startup" or "request"
};
inline constexpr FetchLimits kRequestLimits{1000, 2000, "request"};
inline constexpr FetchLimits kStartupLimits{3000, 5000, "startup"};

// Fetches Firebase App Check public keys and caches them for up to 6 h. Fetches during a request
// use kRequestLimits. Refetches once per request on an unknown kid. Every fetch logs one
// "jwks_fetch" timing line. Not thread safe: the Lambda runtime handles one invocation at a time.
class JwksCache {
public:
    // fetch fills the JWKS body within limits and returns true on success; the default is the curl fetch.
    using FetchFn = std::function<bool(std::string& body, const FetchLimits& limits)>;
    explicit JwksCache(FetchFn fetch = nullptr);

    Result verify(const std::string& token, int64_t nowSeconds);

    // Fetches the keys once with kStartupLimits, before the first request (bug-773). A failure
    // counts as an attempt, so the 60 s refetch throttle applies to the first requests.
    bool prefetch(int64_t nowSeconds);

private:
    bool refresh(int64_t nowSeconds, const FetchLimits& limits);

    FetchFn fetch_;
    std::vector<Jwk> keys_;
    int64_t fetchedAt_ = 0;
    int64_t lastAttemptAt_ = 0;
    bool attempted_ = false;
    bool lastFetchOk_ = false;
};

}  // namespace cashcage::appcheck
