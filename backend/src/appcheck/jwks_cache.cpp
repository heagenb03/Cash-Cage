#include "jwks_cache.hpp"

#include <curl/curl.h>

namespace cashcage::appcheck {

namespace {

constexpr const char* kJwksUrl = "https://firebaseappcheck.googleapis.com/v1/jwks";
constexpr int64_t kMaxAgeSeconds = 6 * 60 * 60;
constexpr int64_t kMinRefetchSeconds = 60;
constexpr size_t kMaxBodyBytes = 256 * 1024;

size_t writeBody(char* data, size_t size, size_t count, void* userdata) {
    auto* body = static_cast<std::string*>(userdata);
    size_t bytes = size * count;
    if (body->size() + bytes > kMaxBodyBytes) return 0;
    body->append(data, bytes);
    return bytes;
}

bool fetchJwks(std::string& body) {
    static const CURLcode globalInit = curl_global_init(CURL_GLOBAL_DEFAULT);
    if (globalInit != CURLE_OK) return false;

    CURL* curl = curl_easy_init();
    if (!curl) return false;
    curl_easy_setopt(curl, CURLOPT_URL, kJwksUrl);
    curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT_MS, 1000L);
    curl_easy_setopt(curl, CURLOPT_TIMEOUT_MS, 2000L);
    curl_easy_setopt(curl, CURLOPT_NOSIGNAL, 1L);
    curl_easy_setopt(curl, CURLOPT_FOLLOWLOCATION, 0L);
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, writeBody);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &body);
    CURLcode rc = curl_easy_perform(curl);
    long status = 0;
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &status);
    curl_easy_cleanup(curl);
    return rc == CURLE_OK && status == 200;
}

}  // namespace

JwksCache::JwksCache(FetchFn fetch) : fetch_(fetch ? std::move(fetch) : FetchFn(fetchJwks)) {}

bool JwksCache::refresh(int64_t nowSeconds) {
    attempted_ = true;
    lastAttemptAt_ = nowSeconds;
    std::string body;
    lastFetchOk_ = false;
    if (!fetch_(body)) return false;
    auto keys = parseJwks(body);
    if (keys.empty()) return false;
    keys_ = std::move(keys);
    fetchedAt_ = nowSeconds;
    lastFetchOk_ = true;
    return true;
}

Result JwksCache::verify(const std::string& token, int64_t nowSeconds) {
    if (token.empty()) return {Verdict::Missing, "missing", ""};

    // Every fetch attempt, stale-refresh or unknown-kid, is throttled to one per minute per
    // container, so an unreachable JWKS costs at most one 2 s wait a minute.
    auto mayFetch = [&]() { return !attempted_ || nowSeconds - lastAttemptAt_ >= kMinRefetchSeconds; };

    bool fetched = false;
    if (!keys_.empty() && nowSeconds - fetchedAt_ > kMaxAgeSeconds && mayFetch()) {
        fetched = true;
        refresh(nowSeconds);  // on failure the stale keys stay in use
    }

    Result result = verifyToken(token, keys_, nowSeconds);
    if (result.reason == "unknown_kid") {
        if (!fetched && mayFetch()) fetched = refresh(nowSeconds);
        // The key set could not be read (nothing cached, or the latest attempt failed): never
        // report a kid as unknown on that basis, enforce would refuse a good token.
        if (keys_.empty() || !lastFetchOk_) return {Verdict::Invalid, "jwks_unavailable", ""};
        if (fetched) result = verifyToken(token, keys_, nowSeconds);
    }
    return result;
}

}  // namespace cashcage::appcheck
