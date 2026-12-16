#include "verify.hpp"

#include <openssl/bn.h>
#include <openssl/core_names.h>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/param_build.h>

#include <memory>
#include <nlohmann/json.hpp>

namespace cashcage::appcheck {

namespace {

constexpr const char* kIssuer = "https://firebaseappcheck.googleapis.com/174064701058";
constexpr const char* kAudience = "projects/174064701058";
constexpr const char* kSubIos = "1:174064701058:ios:213ef8a19540f24b112e9b";
constexpr const char* kSubAndroid = "1:174064701058:android:90dba995388ff1ab112e9b";

bool base64urlDecode(const std::string& in, std::string& out) {
    out.clear();
    uint32_t acc = 0;
    int bits = 0;
    for (char c : in) {
        int v;
        if (c >= 'A' && c <= 'Z') v = c - 'A';
        else if (c >= 'a' && c <= 'z') v = c - 'a' + 26;
        else if (c >= '0' && c <= '9') v = c - '0' + 52;
        else if (c == '-' || c == '+') v = 62;
        else if (c == '_' || c == '/') v = 63;
        else if (c == '=') continue;
        else return false;
        acc = (acc << 6) | static_cast<uint32_t>(v);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push_back(static_cast<char>((acc >> bits) & 0xFF));
        }
    }
    return true;
}

struct PkeyDeleter { void operator()(EVP_PKEY* p) const { EVP_PKEY_free(p); } };
struct CtxDeleter { void operator()(EVP_PKEY_CTX* p) const { EVP_PKEY_CTX_free(p); } };
struct MdDeleter { void operator()(EVP_MD_CTX* p) const { EVP_MD_CTX_free(p); } };
struct BnDeleter { void operator()(BIGNUM* p) const { BN_free(p); } };
struct BldDeleter { void operator()(OSSL_PARAM_BLD* p) const { OSSL_PARAM_BLD_free(p); } };
struct ParamDeleter { void operator()(OSSL_PARAM* p) const { OSSL_PARAM_free(p); } };

std::unique_ptr<BIGNUM, BnDeleter> bnFromBase64url(const std::string& b64) {
    std::string raw;
    if (!base64urlDecode(b64, raw) || raw.empty()) return nullptr;
    return std::unique_ptr<BIGNUM, BnDeleter>(
        BN_bin2bn(reinterpret_cast<const unsigned char*>(raw.data()),
                  static_cast<int>(raw.size()), nullptr));
}

bool verifyRs256(const Jwk& jwk, const std::string& signedPart, const std::string& signature) {
    auto n = bnFromBase64url(jwk.n);
    auto e = bnFromBase64url(jwk.e);
    if (!n || !e) return false;

    std::unique_ptr<OSSL_PARAM_BLD, BldDeleter> bld(OSSL_PARAM_BLD_new());
    if (!bld) return false;
    if (!OSSL_PARAM_BLD_push_BN(bld.get(), OSSL_PKEY_PARAM_RSA_N, n.get()) ||
        !OSSL_PARAM_BLD_push_BN(bld.get(), OSSL_PKEY_PARAM_RSA_E, e.get())) {
        return false;
    }
    std::unique_ptr<OSSL_PARAM, ParamDeleter> params(OSSL_PARAM_BLD_to_param(bld.get()));
    if (!params) return false;

    std::unique_ptr<EVP_PKEY_CTX, CtxDeleter> kctx(EVP_PKEY_CTX_new_from_name(nullptr, "RSA", nullptr));
    if (!kctx || EVP_PKEY_fromdata_init(kctx.get()) <= 0) return false;
    EVP_PKEY* raw = nullptr;
    if (EVP_PKEY_fromdata(kctx.get(), &raw, EVP_PKEY_PUBLIC_KEY, params.get()) <= 0) return false;
    std::unique_ptr<EVP_PKEY, PkeyDeleter> pkey(raw);

    std::unique_ptr<EVP_MD_CTX, MdDeleter> md(EVP_MD_CTX_new());
    if (!md) return false;
    if (EVP_DigestVerifyInit(md.get(), nullptr, EVP_sha256(), nullptr, pkey.get()) <= 0) return false;
    return EVP_DigestVerify(md.get(),
                            reinterpret_cast<const unsigned char*>(signature.data()), signature.size(),
                            reinterpret_cast<const unsigned char*>(signedPart.data()),
                            signedPart.size()) == 1;
}

Result invalid(const char* reason, const std::string& sub = "") {
    return {Verdict::Invalid, reason, sub};
}

bool audienceContains(const nlohmann::json& aud) {
    if (aud.is_string()) return aud.get<std::string>() == kAudience;
    if (aud.is_array()) {
        for (const auto& a : aud) {
            if (a.is_string() && a.get<std::string>() == kAudience) return true;
        }
    }
    return false;
}

}  // namespace

std::vector<Jwk> parseJwks(const std::string& json) {
    std::vector<Jwk> keys;
    try {
        auto doc = nlohmann::json::parse(json);
        if (!doc.is_object() || !doc.contains("keys") || !doc["keys"].is_array()) return keys;
        for (const auto& k : doc["keys"]) {
            if (!k.is_object()) continue;
            if (k.value("kty", "") != "RSA") continue;
            if (!k.contains("kid") || !k["kid"].is_string() || !k.contains("n") || !k["n"].is_string() ||
                !k.contains("e") || !k["e"].is_string()) {
                continue;
            }
            keys.push_back({k["kid"].get<std::string>(), k["n"].get<std::string>(), k["e"].get<std::string>()});
        }
    } catch (const std::exception&) {
        keys.clear();
    }
    return keys;
}

Result verifyToken(const std::string& token, const std::vector<Jwk>& keys, int64_t nowSeconds) {
    if (token.empty()) return {Verdict::Missing, "missing", ""};

    size_t d1 = token.find('.');
    size_t d2 = d1 == std::string::npos ? std::string::npos : token.find('.', d1 + 1);
    if (d1 == std::string::npos || d2 == std::string::npos || token.find('.', d2 + 1) != std::string::npos) {
        return invalid("malformed");
    }
    std::string headerB64 = token.substr(0, d1);
    std::string payloadB64 = token.substr(d1 + 1, d2 - d1 - 1);
    std::string sigB64 = token.substr(d2 + 1);

    std::string headerRaw, payloadRaw, signature;
    if (!base64urlDecode(headerB64, headerRaw) || !base64urlDecode(payloadB64, payloadRaw) ||
        !base64urlDecode(sigB64, signature) || signature.empty()) {
        return invalid("malformed");
    }

    nlohmann::json header, payload;
    try {
        header = nlohmann::json::parse(headerRaw);
        payload = nlohmann::json::parse(payloadRaw);
    } catch (const std::exception&) {
        return invalid("malformed");
    }
    if (!header.is_object() || !payload.is_object()) return invalid("malformed");

    if (!header.contains("alg") || !header["alg"].is_string() || header["alg"].get<std::string>() != "RS256") {
        return invalid("bad_alg");
    }
    if (!header.contains("kid") || !header["kid"].is_string()) return invalid("unknown_kid");
    const std::string kid = header["kid"].get<std::string>();

    const Jwk* key = nullptr;
    for (const auto& k : keys) {
        if (k.kid == kid) { key = &k; break; }
    }
    if (!key) return invalid("unknown_kid");

    const bool signatureOk = verifyRs256(*key, token.substr(0, d2), signature);
    ERR_clear_error();  // a failed verify leaves entries on this thread's OpenSSL error queue
    if (!signatureOk) return invalid("bad_signature");

    if (!payload.contains("iss") || !payload["iss"].is_string() || payload["iss"].get<std::string>() != kIssuer) {
        return invalid("bad_iss");
    }
    if (!payload.contains("aud") || !audienceContains(payload["aud"])) return invalid("bad_aud");
    if (!payload.contains("exp") || !payload["exp"].is_number() ||
        static_cast<int64_t>(payload["exp"].get<double>()) <= nowSeconds) {
        return invalid("expired");
    }
    std::string sub = payload.contains("sub") && payload["sub"].is_string() ? payload["sub"].get<std::string>() : "";
    if (sub != kSubIos && sub != kSubAndroid) return invalid("bad_sub", sub);

    return {Verdict::Valid, "ok", sub};
}

Mode modeFromEnv(const char* value) {
    return value != nullptr && std::string(value) == "enforce" ? Mode::Enforce : Mode::Monitor;
}

bool shouldRefuse(Mode mode, const Result& result) {
    if (mode != Mode::Enforce) return false;
    if (result.verdict == Verdict::Valid) return false;
    return result.reason != "jwks_unavailable" && result.reason != "verifier_error";
}

Result safeVerify(const std::function<Result()>& verify) {
    try {
        return verify();
    } catch (...) {
        return {Verdict::Invalid, "verifier_error", ""};
    }
}

}  // namespace cashcage::appcheck
