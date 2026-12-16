#pragma once

#include <cstdint>
#include <functional>
#include <string>
#include <vector>

#include "verify.hpp"

namespace cashcage::appcheck {

// Fetches Firebase App Check public keys (1 s connect / 2 s total curl limits) and caches them
// for up to 6 h. Refetches once per request on an unknown kid. Not thread safe: the Lambda
// runtime handles one invocation at a time.
class JwksCache {
public:
    // fetch fills the JWKS body and returns true on success; the default is the curl fetch.
    using FetchFn = std::function<bool(std::string&)>;
    explicit JwksCache(FetchFn fetch = nullptr);

    Result verify(const std::string& token, int64_t nowSeconds);

private:
    bool refresh(int64_t nowSeconds);

    FetchFn fetch_;
    std::vector<Jwk> keys_;
    int64_t fetchedAt_ = 0;
    int64_t lastAttemptAt_ = 0;
    bool attempted_ = false;
    bool lastFetchOk_ = false;
};

}  // namespace cashcage::appcheck
