#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "verify.hpp"

namespace cashcage::appcheck {

// Fetches Firebase App Check public keys (1 s connect / 2 s total curl limits) and caches them
// for up to 6 h. Refetches once per request on an unknown kid. Not thread safe: the Lambda
// runtime handles one invocation at a time.
class JwksCache {
public:
    Result verify(const std::string& token, int64_t nowSeconds);

private:
    bool refresh(int64_t nowSeconds);

    std::vector<Jwk> keys_;
    int64_t fetchedAt_ = 0;
};

}  // namespace cashcage::appcheck
