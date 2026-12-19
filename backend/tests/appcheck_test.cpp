// Plain-main checks for the App Check verifier. Build: cmake -DBUILD_APPCHECK_TESTS=ON, target appcheck_tests.
#include <openssl/err.h>
#include <openssl/bn.h>
#include <openssl/core_names.h>
#include <openssl/evp.h>
#include <openssl/rsa.h>

#include <iostream>
#include <memory>
#include <nlohmann/json.hpp>
#include <stdexcept>
#include <string>

#include "../src/appcheck/jwks_cache.hpp"
#include "../src/appcheck/verify.hpp"

using namespace cashcage::appcheck;

namespace {

int failures = 0;

void check(bool ok, const std::string& name) {
    if (!ok) {
        std::cerr << "FAIL: " << name << std::endl;
        ++failures;
    }
}

void checkResult(const Result& r, Verdict v, const std::string& reason, const std::string& name) {
    bool ok = r.verdict == v && r.reason == reason;
    if (!ok) std::cerr << "  got reason=" << r.reason << std::endl;
    check(ok, name);
}

const std::string kIos = "1:174064701058:ios:213ef8a19540f24b112e9b";
const std::string kAndroid = "1:174064701058:android:90dba995388ff1ab112e9b";
const std::string kIss = "https://firebaseappcheck.googleapis.com/174064701058";
const int64_t kNow = 1800000000;

std::string b64url(const std::string& raw) {
    static const char* tbl = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    std::string out;
    uint32_t acc = 0;
    int bits = 0;
    for (unsigned char c : raw) {
        acc = (acc << 8) | c;
        bits += 8;
        while (bits >= 6) {
            bits -= 6;
            out.push_back(tbl[(acc >> bits) & 0x3F]);
        }
    }
    if (bits > 0) out.push_back(tbl[(acc << (6 - bits)) & 0x3F]);
    return out;
}

std::string bnB64url(EVP_PKEY* pkey, const char* name) {
    BIGNUM* bn = nullptr;
    EVP_PKEY_get_bn_param(pkey, name, &bn);
    std::string raw(static_cast<size_t>(BN_num_bytes(bn)), '\0');
    BN_bn2bin(bn, reinterpret_cast<unsigned char*>(&raw[0]));
    BN_free(bn);
    return b64url(raw);
}

struct TestKey {
    EVP_PKEY* pkey;
    Jwk jwk;
    TestKey() {
        pkey = EVP_PKEY_Q_keygen(nullptr, nullptr, "RSA", static_cast<size_t>(2048));
        jwk = {"test-kid", bnB64url(pkey, OSSL_PKEY_PARAM_RSA_N), bnB64url(pkey, OSSL_PKEY_PARAM_RSA_E)};
    }
    ~TestKey() { EVP_PKEY_free(pkey); }

    std::string sign(const std::string& data) const {
        EVP_MD_CTX* md = EVP_MD_CTX_new();
        EVP_DigestSignInit(md, nullptr, EVP_sha256(), nullptr, pkey);
        size_t len = 0;
        EVP_DigestSign(md, nullptr, &len, reinterpret_cast<const unsigned char*>(data.data()), data.size());
        std::string sig(len, '\0');
        EVP_DigestSign(md, reinterpret_cast<unsigned char*>(&sig[0]), &len,
                       reinterpret_cast<const unsigned char*>(data.data()), data.size());
        sig.resize(len);
        EVP_MD_CTX_free(md);
        return sig;
    }
};

std::string makeToken(const TestKey& key, nlohmann::json header, nlohmann::json payload) {
    std::string signedPart = b64url(header.dump()) + "." + b64url(payload.dump());
    return signedPart + "." + b64url(key.sign(signedPart));
}

nlohmann::json goodHeader() { return {{"alg", "RS256"}, {"typ", "JWT"}, {"kid", "test-kid"}}; }

nlohmann::json goodPayload() {
    return {{"iss", kIss},
            {"aud", {"projects/174064701058", "projects/cashcage-app"}},
            {"sub", kIos},
            {"exp", kNow + 3600}};
}

}  // namespace

int main() {
    TestKey key;
    std::vector<Jwk> keys{key.jwk};

    Result ok = verifyToken(makeToken(key, goodHeader(), goodPayload()), keys, kNow);
    checkResult(ok, Verdict::Valid, "ok", "valid ios token");
    check(ok.sub == kIos, "valid token returns the ios sub");

    auto android = goodPayload();
    android["sub"] = kAndroid;
    checkResult(verifyToken(makeToken(key, goodHeader(), android), keys, kNow), Verdict::Valid, "ok", "valid android token");

    checkResult(verifyToken("", keys, kNow), Verdict::Missing, "missing", "empty token");
    checkResult(verifyToken("abc", keys, kNow), Verdict::Invalid, "malformed", "abc");
    checkResult(verifyToken("eyJlcnJvciI6IlVOS05PV05fRVJST1IifQ==", keys, kNow), Verdict::Invalid, "malformed",
                "base64 json dummy");

    auto hs = goodHeader();
    hs["alg"] = "HS256";
    checkResult(verifyToken(makeToken(key, hs, goodPayload()), keys, kNow), Verdict::Invalid, "bad_alg", "HS256");

    auto kid = goodHeader();
    kid["kid"] = "nope";
    checkResult(verifyToken(makeToken(key, kid, goodPayload()), keys, kNow), Verdict::Invalid, "unknown_kid",
                "unknown kid");
    checkResult(verifyToken(makeToken(key, goodHeader(), goodPayload()), {}, kNow), Verdict::Invalid, "unknown_kid",
                "no keys");

    std::string tampered = makeToken(key, goodHeader(), goodPayload());
    tampered[tampered.size() - 3] = tampered[tampered.size() - 3] == 'A' ? 'B' : 'A';
    checkResult(verifyToken(tampered, keys, kNow), Verdict::Invalid, "bad_signature", "flipped signature");
    check(ERR_peek_error() == 0, "failed verify leaves the OpenSSL error queue clean");

    auto badIss = goodPayload();
    badIss["iss"] = "https://example.com/174064701058";
    checkResult(verifyToken(makeToken(key, goodHeader(), badIss), keys, kNow), Verdict::Invalid, "bad_iss", "wrong iss");

    auto badAud = goodPayload();
    badAud["aud"] = {"projects/999"};
    checkResult(verifyToken(makeToken(key, goodHeader(), badAud), keys, kNow), Verdict::Invalid, "bad_aud", "wrong aud");

    auto expired = goodPayload();
    expired["exp"] = kNow - 1;
    checkResult(verifyToken(makeToken(key, goodHeader(), expired), keys, kNow), Verdict::Invalid, "expired", "expired");

    auto badSub = goodPayload();
    badSub["sub"] = "1:174064701058:ios:other";
    checkResult(verifyToken(makeToken(key, goodHeader(), badSub), keys, kNow), Verdict::Invalid, "bad_sub", "wrong sub");

    check(modeFromEnv(nullptr) == Mode::Monitor, "mode null");
    check(modeFromEnv("monitor") == Mode::Monitor, "mode monitor");
    check(modeFromEnv("ENFORCE") == Mode::Monitor, "mode ENFORCE uppercase");
    check(modeFromEnv("enforce") == Mode::Enforce, "mode enforce");

    Result thrown = safeVerify([]() -> Result { throw std::runtime_error("boom"); });
    checkResult(thrown, Verdict::Invalid, "verifier_error", "safeVerify catches");
    check(!shouldRefuse(Mode::Enforce, thrown), "verifier_error never refused");
    checkResult(safeVerify([]() { return Result{Verdict::Missing, "missing", ""}; }), Verdict::Missing, "missing",
                "safeVerify passes through");

    check(!shouldRefuse(Mode::Monitor, {Verdict::Invalid, "bad_signature", ""}), "monitor never refuses");
    check(shouldRefuse(Mode::Enforce, {Verdict::Invalid, "bad_signature", ""}), "enforce refuses bad_signature");
    check(!shouldRefuse(Mode::Enforce, {Verdict::Invalid, "jwks_unavailable", ""}), "enforce allows jwks_unavailable");
    check(!shouldRefuse(Mode::Enforce, {Verdict::Valid, "ok", kIos}), "enforce allows valid");
    check(shouldRefuse(Mode::Enforce, {Verdict::Missing, "missing", ""}), "enforce refuses missing");

    auto parsed = parseJwks(R"({"keys":[{"kty":"RSA","kid":"a","n":"AQAB","e":"AQAB"},{"kty":"EC","kid":"b"}]})");
    check(parsed.size() == 1 && parsed[0].kid == "a", "parseJwks keeps RSA keys");
    check(parseJwks("not json").empty(), "parseJwks bad json");

    // JwksCache with an injected fetch: unknown-kid refetch is throttled to once per 60 s.
    {
        int fetches = 0;
        long lastTotal = 0;
        nlohmann::json jwks = {{"keys", {{{"kty", "RSA"}, {"kid", "test-kid"}, {"n", key.jwk.n}, {"e", key.jwk.e}}}}};
        JwksCache cache([&](std::string& body, const FetchLimits& limits) {
            ++fetches;
            lastTotal = limits.totalMs;
            body = jwks.dump();
            return true;
        });
        std::string validTok = makeToken(key, goodHeader(), goodPayload());
        // empty cache -> unknown_kid -> fetch -> re-verify -> valid
        checkResult(cache.verify(validTok, kNow), Verdict::Valid, "ok", "empty cache fetches then verifies");
        check(fetches == 1, "first verify fetches once");
        check(lastTotal == 2000, "request-time fetch uses request limits");

        auto other = goodHeader();
        other["kid"] = "nope";
        std::string badKid = makeToken(key, other, goodPayload());
        checkResult(cache.verify(badKid, kNow + 10), Verdict::Invalid, "unknown_kid", "unknown kid within window");
        check(fetches == 1, "no refetch within 60 s");
        checkResult(cache.verify(badKid, kNow + 61), Verdict::Invalid, "unknown_kid", "unknown kid after window");
        check(fetches == 2, "refetch after 60 s");
        checkResult(cache.verify(validTok, kNow + 62), Verdict::Valid, "ok", "known kid served from cache");
        check(fetches == 2, "known kid does not fetch");
        checkResult(cache.verify("", kNow), Verdict::Missing, "missing", "cache missing token");
        check(fetches == 2, "missing token does not fetch");

        int failFetches = 0;
        JwksCache down([&](std::string&, const FetchLimits&) { ++failFetches; return false; });
        checkResult(down.verify(validTok, kNow), Verdict::Invalid, "jwks_unavailable", "fetch down");
        checkResult(down.verify(validTok, kNow + 5), Verdict::Invalid, "jwks_unavailable", "fetch down throttled");
        check(failFetches == 1, "failed fetch also throttled");

        // Stale keys + new kid + failing fetch: jwks_unavailable (never unknown_kid), and the
        // staleness refetch shares the 60 s throttle.
        int staleFetches = 0;
        bool staleOk = true;
        JwksCache stale([&](std::string& body, const FetchLimits&) {
            ++staleFetches;
            if (!staleOk) return false;
            body = jwks.dump();
            return true;
        });
        checkResult(stale.verify(validTok, kNow), Verdict::Valid, "ok", "stale cache primed");
        check(staleFetches == 1, "stale cache primed with one fetch");
        staleOk = false;
        const int64_t later = kNow + 7 * 3600;
        checkResult(stale.verify(badKid, later), Verdict::Invalid, "jwks_unavailable",
                    "stale keys + new kid + failed refetch");
        check(staleFetches == 2, "stale refetch attempted once");
        checkResult(stale.verify(badKid, later + 5), Verdict::Invalid, "jwks_unavailable",
                    "still unavailable while throttled");
        check(staleFetches == 2, "stale refetch throttled after a failure");
        staleOk = true;
        checkResult(stale.verify(badKid, later + 61), Verdict::Invalid, "unknown_kid",
                    "unknown kid after a successful refetch stays unknown_kid");
        check(staleFetches == 3, "refetch after the window");
    }

    // Startup prefetch (bug-773): fills the keys with the startup limits so the first request
    // of a fresh container does not fetch.
    {
        nlohmann::json jwks = {{"keys", {{{"kty", "RSA"}, {"kid", "test-kid"}, {"n", key.jwk.n}, {"e", key.jwk.e}}}}};
        std::string validTok = makeToken(key, goodHeader(), goodPayload());
        auto other = goodHeader();
        other["kid"] = "nope";
        std::string badKid = makeToken(key, other, goodPayload());

        int fetches = 0;
        long lastTotal = 0;
        bool up = true;
        std::string served = jwks.dump();
        auto fetch = [&](std::string& body, const FetchLimits& limits) {
            ++fetches;
            lastTotal = limits.totalMs;
            if (!up) return false;
            body = served;
            return true;
        };

        JwksCache ok(fetch);
        check(ok.prefetch(kNow), "prefetch fills keys");
        check(lastTotal == 5000, "prefetch uses startup limits");
        checkResult(ok.verify(validTok, kNow + 1), Verdict::Valid, "ok", "verify after prefetch");
        check(fetches == 1, "verify after prefetch does not fetch");
        // Keys older than 6 h refetch during a request, with the request limits (validTok would be expired).
        checkResult(ok.verify(badKid, kNow + 7 * 3600), Verdict::Invalid, "unknown_kid", "stale keys after prefetch");
        check(fetches == 2 && lastTotal == 2000, "stale refetch uses request limits");

        fetches = 0;
        up = false;
        JwksCache down(fetch);
        check(!down.prefetch(kNow), "failed prefetch returns false");
        checkResult(down.verify(validTok, kNow + 30), Verdict::Invalid, "jwks_unavailable", "failed prefetch");
        check(fetches == 1, "no refetch inside 60 s after a failed prefetch");
        up = true;
        checkResult(down.verify(validTok, kNow + 61), Verdict::Valid, "ok", "failed prefetch then retry after window");
        check(fetches == 2 && lastTotal == 2000, "retry after a failed prefetch uses request limits");

        served = "not json";
        JwksCache bad(fetch);
        check(!bad.prefetch(kNow), "prefetch bad body returns false");
        checkResult(bad.verify(badKid, kNow + 1), Verdict::Invalid, "jwks_unavailable", "prefetch bad body");
    }

    if (failures == 0) std::cout << "appcheck tests: all passed" << std::endl;
    return failures == 0 ? 0 : 1;
}
